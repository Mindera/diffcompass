import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_REVIEW_POLICY, DEFAULT_REVIEW_PREFERENCES, loadRepositoryConfig } from "../src/config.ts";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function repository(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "diffcompass-config-"));
  directories.push(directory);
  return directory;
}

test("missing repository configuration uses conservative defaults", async () => {
  const directory = await repository();
  expect(await loadRepositoryConfig(directory)).toEqual({
    preferences: DEFAULT_REVIEW_PREFERENCES,
    retention: { includeArchived: false },
    reviewPolicy: DEFAULT_REVIEW_POLICY,
    mediaIncludeChangedImages: false,
  });
  expect(DEFAULT_REVIEW_PREFERENCES.diffLayout).toBe("split");
});

test("loads every supported repository default", async () => {
  const directory = await repository();
  await writeFile(join(directory, ".diffcompass.json"), JSON.stringify({
    base: "parent-feature",
    agent: "claude",
    model: "opus",
    reasoning: "high",
    diff: { layout: "split", changedFilesOnly: true, contextLines: 25 },
    review: { requireAllFilesReviewed: true, closeOutcome: "cancelled" },
    media: { includeChangedImages: true },
    retention: { maxAgeDays: 30, maxSessions: 50, includeArchived: true },
    analysis: {
      instructions: ["Treat authentication changes as high risk."],
      findings: { enabled: true, categories: ["correctness", "security"], minimumSeverity: "medium" },
    },
  }));

  expect(await loadRepositoryConfig(directory)).toEqual({
    mediaIncludeChangedImages: true,
    base: "parent-feature",
    agent: "claude",
    model: "opus",
    reasoning: "high",
    preferences: {
      diffLayout: "split",
      changedFilesOnly: true,
      contextLines: 25,
      prefetchSteps: 5,
      requireAllFilesReviewed: true,
      closeOutcome: "cancelled",
      showBriefing: true,
      briefingArchitecture: true,
      briefingSequenceDiagrams: false,
      briefingCallFlows: false,
      briefingNeedsAttention: true,
      briefingReviewEffort: true,
      briefingOrder: ["architecture", "sequence-diagrams", "call-flows", "needs-attention", "review-effort"],
    },
    retention: { maxAgeDays: 30, maxSessions: 50, includeArchived: true },
    reviewPolicy: {
      instructions: ["Treat authentication changes as high risk."],
      findings: { enabled: true, categories: ["correctness", "security"], minimumSeverity: "medium" },
    },
  });
});

test("accepts the v0.7 standalone adapters", async () => {
  for (const agent of ["gemini", "copilot", "custom"] as const) {
    const directory = await repository();
    await writeFile(join(directory, ".diffcompass.json"), JSON.stringify({ agent }));
    expect((await loadRepositoryConfig(directory)).agent).toBe(agent);
  }
});

test("fails closed for unknown, mistyped, oversized, and linked configuration", async () => {
  const directory = await repository();
  const path = join(directory, ".diffcompass.json");
  for (const value of [
    { unexpected: true },
    { media: true },
    { media: { includeChangedImages: "yes" } },
    { media: { includeImages: true } },
    { diff: { contextLines: 2 } },
    { diff: { contextLines: 201 } },
    { diff: { changedFilesOnly: "yes" } },
    { review: { closeOutcome: "feedback" } },
    { agent: "unknown" },
    { retention: { maxSessions: 0 } },
    { analysis: { instructions: "not-an-array" } },
    { analysis: { instructions: ["x", "x"] } },
    { analysis: { findings: { enabled: "yes" } } },
    { analysis: { findings: { minimumSeverity: "info" } } },
    { analysis: { findings: { categories: ["x", "x"] } } },
  ]) {
    await writeFile(path, JSON.stringify(value));
    await expect(loadRepositoryConfig(directory)).rejects.toThrow();
  }
  await writeFile(path, " ".repeat(64 * 1024 + 1));
  await expect(loadRepositoryConfig(directory)).rejects.toThrow("64 KiB");
  await rm(path);
  const target = join(directory, "outside.json");
  await writeFile(target, "{}");
  await symlink(target, path);
  await expect(loadRepositoryConfig(directory)).rejects.toThrow("regular file");
});
