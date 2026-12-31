import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

test.skipIf(process.platform === "win32")("Claude never loads configuration from the reviewed checkout", async () => {
  const directory = await mkdtemp(join(tmpdir(), "diffcompass-claude-config-"));
  const proposal = await realpath(await mkdtemp(join(tmpdir(), "diffcompass-proposal-")));
  const workspace = join(proposal, "workspace");
  try {
    await mkdir(workspace);
    const executable = join(directory, "claude");
    await writeFile(executable, `#!${process.execPath}
import { appendFile } from 'node:fs/promises';
await appendFile(process.env.CAPTURE_PATH, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }) + '\\n');
console.log(JSON.stringify({ result: 'Answer.', session_id: 'fixture' }));
`);
    await chmod(executable, 0o700);
    const runner = join(directory, "runner.ts");
    await writeFile(runner, `
import { TourAgent } from ${JSON.stringify(fileURLToPath(new URL("../src/agent.ts", import.meta.url)))};
const selection = { adapterId: 'claude', modelId: 'default' };
const agent = new TourAgent(${JSON.stringify(directory)}, selection);
await agent.answer('First');
await agent.answer('Resumed');
let fallback;
const bridge = { setFallback: (transport) => { fallback = transport; }, send: (...args) => fallback.send(...args) };
const attached = new TourAgent(${JSON.stringify(directory)}, { adapterId: 'attached', modelId: 'default' }, bridge, undefined, undefined, selection);
await attached.answer('Edit', undefined, undefined, ${JSON.stringify(workspace)});
`);
    const capture = join(directory, "capture.jsonl");
    const child = Bun.spawn([process.execPath, runner], {
      env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, CAPTURE_PATH: capture },
      stdout: "pipe", stderr: "pipe",
    });
    const [stderr, code] = await Promise.all([new Response(child.stderr).text(), child.exited]);
    expect(stderr).toBe("");
    expect(code).toBe(0);
    const turns = (await readFile(capture, "utf8")).trim().split("\n").map((line) => JSON.parse(line) as { args: string[]; cwd: string });
    expect(turns).toHaveLength(3);
    const [first, resumed, writable] = turns;
    expect(first!.args).toContain("--session-id");
    expect(resumed!.args).toContain("--resume");
    expect(writable!.args).toContain("acceptEdits");
    expect(writable!.cwd).toBe(workspace);
    for (const { args } of turns) expect(args[args.indexOf("--setting-sources") + 1]).toBe("user");
  } finally {
    await rm(directory, { recursive: true, force: true });
    await rm(proposal, { recursive: true, force: true });
  }
});
