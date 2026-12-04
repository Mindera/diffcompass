import { afterEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { runBridgeCommand } from "../src/bridge-command.ts";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

test("bridge watch ignores empty polls and returns the first real event", async () => {
  const directory = await mkdtemp(join(tmpdir(), "diffcompass-bridge-watch-"));
  directories.push(directory);
  const tokenFile = join(directory, "token");
  await writeFile(tokenFile, "secret-token\n", { mode: 0o600 });
  let requests = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      requests += 1;
      expect(request.headers.get("x-diffcompass-token")).toBe("secret-token");
      const url = new URL(request.url);
      expect(url.searchParams.get("after")).toBe("7");
      expect(url.searchParams.get("waitMs")).toBe("1");
      return Response.json(requests === 1 ? { events: [] } : { events: [{ id: "ready" }] });
    },
  });
  const messages: string[] = [];
  const original = console.log;
  console.log = (message?: unknown) => { messages.push(String(message)); };
  try {
    expect(await runBridgeCommand([
      "watch", "--url", server.url.toString(), "--token-file", tokenFile,
      "--after", "7", "--wait-ms", "1",
    ])).toBe(0);
  } finally {
    console.log = original;
    server.stop(true);
  }
  expect(requests).toBe(2);
  expect(JSON.parse(messages.join("\n"))).toEqual({ events: [{ id: "ready" }] });
});

const prompt = {
  sequence: 8, type: "agent.prompt", kind: "tour.explanation", id: "p", leaseId: "lp",
  prompt: "Full private diff\n" + "x".repeat(410_000), createdAt: "2000-01-01",
};
const terminal = {
  sequence: 9, type: "review.closed", id: "t", leaseId: "lt", outcome: "feedback",
  reviewedTree: "snapshot", decision: "request-changes", note: "Keep both comments",
  comments: [{ id: "c1", quoted: "first\nline", replacement: "next" }, { id: "c2", quoted: "second" }],
};
const promptEntry = { sequence: 8, id: "p", leaseId: "lp", type: "agent.prompt", kind: "tour.explanation" };
const terminalEntry = { sequence: 9, id: "t", leaseId: "lt", type: "review.closed" };

async function pollFixture(events: unknown[]) {
  const root = await mkdtemp(join(tmpdir(), "diffcompass-bridge-next-"));
  directories.push(root);
  const tokenFile = join(root, "token");
  const directory = join(root, "events");
  await writeFile(tokenFile, "fixture-token", { mode: 0o600 });
  const requests: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    fetch(request) {
      if (request.headers.get("x-diffcompass-token") !== "fixture-token") return new Response(null, { status: 401 });
      const url = new URL(request.url);
      requests.push(url.pathname + url.search);
      return Response.json({ events });
    },
  });
  async function poll(extra: string[] = ["--save-dir", directory]) {
    const output: string[] = [];
    const log = console.log;
    console.log = line => { output.push(String(line)); };
    try {
      const status = await runBridgeCommand(["next", "--url", server.url.href, "--token-file", tokenFile,
        "--after", "7", "--wait-ms", "1", ...extra]);
      return { status, listing: JSON.parse(output.join("\n")) };
    } finally {
      console.log = log;
    }
  }
  return { directory, tokenFile, requests, poll, close: () => server.stop(true) };
}

test("bridge next saves complete leased events in private files and prints only their metadata", async () => {
  const fixture = await pollFixture([prompt, terminal]);
  const { directory, poll, requests } = fixture;
  try {
    const { status, listing } = await poll(["--save-dir", relative(process.cwd(), directory)]);
    expect(status).toBe(0);
    expect(requests).toEqual(["/api/bridge/events?after=7&waitMs=1"]);
    expect(listing).toEqual({ events: [
      { ...promptEntry, file: join(directory, "event-8.json") },
      { ...terminalEntry, file: join(directory, "event-9.json") },
    ] });
    if (process.platform !== "win32") expect((await stat(directory)).mode & 0o777).toBe(0o700);
    for (const [index, original] of [prompt, terminal].entries()) {
      const file = listing.events[index].file;
      expect(await Bun.file(file).json()).toEqual(original);
      if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
    }
  } finally { fixture.close(); }
});

test("bridge next preserves raw output by default and an empty saved poll succeeds", async () => {
  const raw = await pollFixture([prompt]);
  try { expect(await raw.poll([])).toEqual({ status: 0, listing: { events: [prompt] } }); }
  finally { raw.close(); }
  const empty = await pollFixture([]);
  try { expect(await empty.poll()).toEqual({ status: 0, listing: { events: [] } }); }
  finally { empty.close(); }
});

for (const failing of [prompt, terminal]) {
  test(`bridge next reports a failed ${failing.type} save and delivers the rest of the batch`, async () => {
    const { directory, poll, close } = await pollFixture([prompt, terminal]);
    await mkdir(directory, { mode: 0o700 });
    await mkdir(join(directory, `event-${failing.sequence}.json`));
    try {
      const { listing, status } = await poll();
      expect(status).toBe(1);
      const lostTerminal = failing === terminal;
      const saved = lostTerminal ? prompt : terminal;
      expect(listing.events).toEqual([{
        ...(lostTerminal ? promptEntry : terminalEntry), file: join(directory, `event-${saved.sequence}.json`),
      }]);
      expect(listing.failed).toEqual([{
        ...(lostTerminal ? { ...terminalEntry, event: terminal } : promptEntry), error: expect.any(String),
      }]);
      expect(await Bun.file(listing.events[0].file).json()).toEqual(saved);
      expect((await readdir(directory)).sort()).toEqual(["event-8.json", "event-9.json"]);
    } finally { close(); }
  });
}

test("a bridge event without a valid sequence cannot become a filename or leak its prompt", async () => {
  const { directory, poll, close } = await pollFixture([{ ...prompt, sequence: "../../invalid" }, terminal]);
  try {
    const { status, listing } = await poll();
    expect(status).toBe(1);
    expect(listing.failed).toEqual([{ id: "p", leaseId: "lp", type: "agent.prompt", kind: "tour.explanation", error: expect.any(String) }]);
    expect(await readdir(directory)).toEqual(["event-9.json"]);
  } finally { close(); }
});

test("bridge next rejects an unusable or shared directory before claiming any leases", async () => {
  const { directory, tokenFile, requests, poll, close } = await pollFixture([prompt]);
  try {
    await expect(poll(["--save-dir", join(tokenFile, "events")])).rejects.toThrow();
    if (process.platform !== "win32") {
      await mkdir(directory);
      await chmod(directory, 0o755);
      await expect(poll()).rejects.toThrow("private");
    }
    expect(requests).toEqual([]);
  } finally { close(); }
});

test("all bridge commands other than next reject --save-dir", async () => {
  for (const command of ["watch", "context", "respond", "ack", "renew", "progress", "refresh"]) {
    await expect(runBridgeCommand([command, "--save-dir", "unused"])).rejects.toThrow("--save-dir is only supported by bridge next.");
  }
});
