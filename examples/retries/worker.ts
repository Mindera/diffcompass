import { setTimeout as wait } from "node:timers/promises";
import { readPolicy } from "./policy";

type Sync = (signal: AbortSignal) => Promise<boolean>;

export async function run(sync: Sync, signal: AbortSignal, limit?: string) {
  const { maxAttempts, delayMs } = readPolicy(limit);

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    signal.throwIfAborted();
    if (await sync(signal)) return "synced";

    if (attempt < maxAttempts) {
      await wait(delayMs(attempt), undefined, { signal });
    }
  }
  return "exhausted";
}
