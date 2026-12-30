import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

interface BridgeOptions {
  command?: "context" | "next" | "watch" | "claim" | "release" | "ask" | "update-case" | "respond" | "ack" | "renew" | "progress" | "refresh";
  url?: string;
  tokenFile?: string;
  after: number;
  waitMs: number;
  eventId?: string;
  leaseId?: string;
  file?: string;
  verificationFile?: string;
  saveDir?: string;
}

function parseBridgeOptions(args: string[]): BridgeOptions {
  const command = args.shift();
  if (command && !["context", "next", "watch", "claim", "release", "ask", "update-case", "respond", "ack", "renew", "progress", "refresh"].includes(command)) {
    throw new Error(`Unknown bridge command: ${command}`);
  }
  const options: BridgeOptions = { command: command as BridgeOptions["command"], after: 0, waitMs: 50_000 };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const value = args[index + 1];
    if (arg === "--url" && value) options.url = value;
    else if (arg === "--token-file" && value) options.tokenFile = value;
    else if (arg === "--after" && value) options.after = Number(value);
    else if (arg === "--wait-ms" && value) options.waitMs = Number(value);
    else if (arg === "--event" && value) options.eventId = value;
    else if (arg === "--lease" && value) options.leaseId = value;
    else if (arg === "--file" && value) options.file = value;
    else if (arg === "--verification-file" && value) options.verificationFile = value;
    else if (arg === "--save-dir" && value) options.saveDir = value;
    else throw new Error(`Unknown or incomplete option: ${arg}`);
    index += 1;
  }
  if (options.saveDir && command !== "next") throw new Error("--save-dir is only supported by bridge next.");
  return options;
}

async function bridgeRequest(options: BridgeOptions, path: string, init?: RequestInit): Promise<unknown> {
  if (!options.url || !options.tokenFile) throw new Error("Both --url and --token-file are required.");
  const token = (await Bun.file(options.tokenFile).text()).trim();
  if (!token) throw new Error("The attached-agent token file is empty.");
  const response = await fetch(new URL(path, options.url), {
    ...init,
    headers: { "content-type": "application/json", "x-diffcompass-token": token, ...init?.headers },
  });
  const value = await response.json();
  if (!response.ok) throw new Error((value as { error?: string }).error ?? `Bridge request failed with ${response.status}.`);
  return value;
}

function bridgeEvents(value: unknown): unknown[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The bridge returned an invalid event response.");
  const events = (value as { events?: unknown }).events;
  if (!Array.isArray(events)) throw new Error("The bridge returned an invalid event response.");
  return events;
}

async function prepareEventDirectory(path: string): Promise<string> {
  const directory = resolve(path);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory()) throw new Error("--save-dir must be a directory.");
  if (process.platform !== "win32" && (info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0)) {
    throw new Error("--save-dir must be owned by the current user and private (0700).");
  }
  const probe = join(directory, `.probe-${randomUUID()}`);
  const handle = await open(probe, "wx", 0o600);
  try {
    await handle.close();
  } finally {
    await rm(probe);
  }
  return directory;
}

async function writeEventFile(file: string, event: unknown): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  const handle = await open(temporary, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify(event)).finally(() => handle.close());
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function saveBridgeEvents(directory: string, batch: unknown[]) {
  const events = [];
  const failed = [];
  for (const raw of batch) {
    const event = (raw ?? {}) as Record<string, unknown>;
    const entry = {
      sequence: typeof event.sequence === "number" ? event.sequence : undefined,
      id: typeof event.id === "string" ? event.id : undefined,
      leaseId: typeof event.leaseId === "string" ? event.leaseId : undefined,
      ...(event.awaitingAck ? {awaitingAck:true} : {}),
      type: typeof event.type === "string" ? event.type : undefined,
      ...(event.type === "agent.prompt" && typeof event.kind === "string" ? { kind: event.kind } : {}),
    };
    try {
      if (entry.sequence === undefined || !Number.isSafeInteger(entry.sequence) || entry.sequence < 1) {
        throw new Error("Missing or invalid event sequence.");
      }
      const file = join(directory, `event-${entry.sequence}.json`);
      await writeEventFile(file, raw);
      events.push({ ...entry, file });
    } catch (error) {
      failed.push({
        ...entry,
        error: error instanceof Error ? error.message : "Could not save event.",
        ...(event.type === "review.closed" ? { event: raw } : {}),
      });
    }
  }
  return failed.length ? { events, failed } : { events };
}

export async function runBridgeCommand(args: string[]): Promise<number> {
  const options = parseBridgeOptions([...args]);
  if (!options.command) {
    console.log("Usage: diffcompass bridge context|next|watch|claim|release|ask|update-case|respond|ack|renew|progress|refresh --url URL --token-file PATH [options]");
    return 0;
  }
  let result: unknown;
  let status = 0;
  if (options.command === "context") result = await bridgeRequest(options, "/api/bridge/context");
  else if (options.command === "next") {
    const directory = options.saveDir && await prepareEventDirectory(options.saveDir);
    result = await bridgeRequest(options, `/api/bridge/events?after=${options.after}&waitMs=${options.waitMs}`);
    if (directory) {
      const listing = await saveBridgeEvents(directory, bridgeEvents(result));
      result = listing;
      if (listing.failed?.length) status = 1;
    }
  }
  else if (options.command === "watch") {
    do {
      result = await bridgeRequest(options, `/api/bridge/events?after=${options.after}&waitMs=${options.waitMs}`);
    } while (bridgeEvents(result).length === 0);
  }
  else if (options.command === "claim") {
    if (!options.eventId) throw new Error("claim requires --event ID.");
    result = await bridgeRequest(options, "/api/bridge/claim", {method:"POST",body:JSON.stringify({eventId:options.eventId})});
  } else if (options.command === "update-case") {
    if (!options.file) throw new Error("update-case requires --file PATH.");
    result = await bridgeRequest(options,"/api/bridge/update-case",{method:"POST",body:await Bun.file(options.file).text()});
  } else if (options.command === "respond") {
    if (!options.eventId || !options.leaseId || !options.file) throw new Error("respond requires --event ID, --lease LEASE_ID, and --file PATH.");
    result = await bridgeRequest(options, "/api/bridge/respond", { method: "POST", body: JSON.stringify({ eventId: options.eventId, leaseId: options.leaseId, message: await Bun.file(options.file).text() }) });
  } else if (options.command === "ack" || options.command === "renew" || options.command === "release") {
    if (!options.eventId || !options.leaseId) throw new Error(`${options.command} requires --event ID and --lease LEASE_ID.`);
    result = await bridgeRequest(options, `/api/bridge/${options.command}`, { method: "POST", body: JSON.stringify({ eventId: options.eventId, leaseId: options.leaseId }) });
  } else if (options.command === "progress" || options.command === "ask") {
    if (!options.eventId || !options.leaseId || !options.file) throw new Error(options.command + " requires --event ID, --lease LEASE_ID, and --file PATH.");
    result = await bridgeRequest(options, "/api/bridge/" + options.command, { method: "POST", body: JSON.stringify({ eventId: options.eventId, leaseId: options.leaseId, message: await Bun.file(options.file).text() }) });
  } else {
    if (!options.eventId || !options.leaseId) throw new Error("refresh requires --event ID and --lease LEASE_ID.");
    const verification = options.verificationFile ? await Bun.file(options.verificationFile).text() : undefined;
    result = await bridgeRequest(options, "/api/bridge/refresh", { method: "POST", body: JSON.stringify({ eventId: options.eventId, leaseId: options.leaseId, verification }) });
  }
  console.log(JSON.stringify(result, null, 2));
  return status;
}
