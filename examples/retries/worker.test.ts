import { expect, test } from "bun:test";
import { run } from "./worker";
import { readPolicy } from "./policy";

test("a missing limit allows five attempts", () => {
  expect(readPolicy().maxAttempts).toBe(5);
});

test("a successful retry ends the loop", async () => {
  let calls = 0;
  const sync = async () => ++calls === 2;
  const signal = new AbortController().signal;
  expect(await run(sync, signal, "3")).toBe("synced");
  expect(calls).toBe(2);
});

test("shutdown interrupts the retry delay", async () => {
  const controller = new AbortController();
  let calls = 0;
  const sync = async () => { calls++; return false; };
  const pending = run(sync, controller.signal, "3");
  await Promise.resolve();
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(calls).toBe(1);
});
