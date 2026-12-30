// A disposable, prewritten review. The blank-limit regression is intentional.
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ArchifyRenderer } from "../src/archify.ts";
import { briefingIntent, buildBriefing } from "../src/briefing.ts";
import { loadComparison } from "../src/git.ts";
import { prepareAndOpenReviewPage } from "../src/open-review.ts";
import { runProcess } from "../src/process.ts";
import { startServer } from "../src/server.ts";
import { ReviewSession } from "../src/session.ts";
import { acquireSessionLock } from "../src/session-library.ts";
import { savePersistedSession } from "../src/store.ts";
import { captureTourEvidence, reconcileTourEvidence } from "../src/tour-evidence.ts";
import type { TourOutline, TourStep } from "../src/types.ts";

const root = await realpath(await mkdtemp(join(tmpdir(), "diffcompass-retries-")));
const repo = join(root, "ledger-sync");
const stateFile = join(root, "session.json");
const visualState = join(root, "visual.json");
const media = join(import.meta.dir, "../examples/visual");
const original = `import { setTimeout as wait } from "node:timers/promises";

type Sync = (signal: AbortSignal) => Promise<boolean>;

export async function run(sync: Sync, signal: AbortSignal) {
  while (!(await sync(signal))) {
    await wait(1000);
  }
  return "synced";
}
`;

async function prepare() {
  const git = (...args: string[]) => runProcess(["git", ...args], repo);
  await Bun.write(join(repo, "worker.ts"), original);
  await git("init", "-q", "-b", "main");
  await git("add", "worker.ts");
  await git("-c", "user.name=Demo", "-c", "user.email=demo@example.invalid", "-c", "commit.gpgSign=false", "commit", "-qm", "Retry failed syncs");
  await git("switch", "-c", "cancel-retries");
  const files = ["worker.ts", "policy.ts", "worker.test.ts"];
  const source = new Map<string, string>();
  for (const file of files) {
    const text = await Bun.file(join(import.meta.dir, "../examples/retries", file)).text();
    source.set(file, text);
    await Bun.write(join(repo, file), text);
  }
  await git("add", ...files);
  const comparison = await loadComparison(repo, "main");
  const range = (path: string, startLine: number, endLine: number) => ({ path, startLine, endLine, side: "new" as const });
  const worker = range("worker.ts", 9, 17);
  const delay = range("worker.ts", 13, 15);
  const policy = range("policy.ts", 1, 7);
  const tests = range("worker.test.ts", 17, 26);
  const excerpt = (anchor: typeof worker) => ({
    ...anchor, quote: source.get(anchor.path)!.split("\n").slice(anchor.startLine - 1, anchor.endLine).join("\n"),
  });
  const steps: TourStep[] = [
    {
      id: "budget", title: "Count the first attempt", importance: "key",
      objective: "Check what reaches the loop.", anchor: policy, relatedAnchors: [range("worker.ts", 7, 11)],
      explanation: "The limit counts the first sync. A missing value allows five attempts. What happens when the setting exists but is blank?",
      explanationDetail: "The default only applies to null or undefined. **Number(\"\") returns 0**, so the loop starts at 1 and fails its first check. The worker reports exhaustion without calling sync.",
    },
    {
      id: "cancel", title: "Interrupt a pending retry", importance: "key",
      objective: "Follow the abort signal into the timer.", anchor: delay, relatedAnchors: [range("policy.ts", 3, 4)],
      explanation: "A failed sync waits only if another attempt remains. Passing the signal to the timer lets shutdown interrupt that wait.",
      explanationDetail: "The first delay is 100 ms. It doubles on each retry up to two seconds. Aborting a pending timer rejects the promise before another sync can start.",
    },
    {
      id: "coverage", title: "Check the shutdown test", importance: "normal",
      objective: "Verify that cancellation prevents another sync.", anchor: tests, relatedAnchors: [range("worker.test.ts", 5, 7)],
      explanation: "The test aborts after one failed sync and checks the call count. The default test covers a missing setting, leaving an empty string untested.",
    },
  ];
  const title = "Stop retrying when sync is cancelled";
  const summary = "A failed sync used to retry forever. The worker now limits attempts and lets shutdown interrupt the wait between retries.";
  const outline: TourOutline = {
    title, summary, flows: [], callFlows: [],
    phases: [{ id: "retry", title: "Review the retry policy", summary, steps,
      fileChanges: files.map((path, i) => ({ path, summary: ["Stop on cancellation or exhaustion.", "Compute the retry budget and backoff.", "Exercise retries and shutdown."][i]! })),
    }],
    stateDiagram: {
      kind: "state-machine", title: "Retry lifecycle", summary: "Follow one failed sync into backoff or exhaustion.",
      mermaid: `stateDiagram-v2
  [*] --> Syncing
  Syncing --> Synced : success
  Syncing --> Waiting : retry available
  Waiting --> Syncing : timer fires
  Waiting --> Cancelled : shutdown
  Syncing --> Exhausted : last failure`,
      evidence: ["worker.ts passes the signal to the delay."], affectedFiles: ["worker.ts"],
      materiallyImprovesUnderstanding: "Cancellation can end the wait before a retry begins.",
      elementSources: [{ elementId: "Waiting", anchors: [excerpt(delay)] }, { elementId: "Syncing", anchors: [excerpt(worker)] }],
    },
    findings: [{
      id: "blank-limit", phaseId: "retry", stepId: "budget", path: "policy.ts", side: "new", line: 2,
      lineContent: source.get("policy.ts")!.split("\n")[1]!,
      message: "A blank retry limit skips the first sync. Validate the limit as a positive integer before starting the worker.",
      category: "correctness", severity: "medium", confidence: "high", priority: "P2", status: "open",
      evidence: 'Observation: Number("") returns 0.\nCausal path: The first attempt in worker.ts starts at 1, so the loop never runs.\nImpact: The worker reports exhaustion without calling sync.\nCoverage: The default test only exercises undefined.',
      introduced: true, recallGuard: false, blastRadiusSize: 1, tested: false, pinScope: "line",
    }],
  };
  for (const step of steps) step.evidence = captureTourEvidence(step, comparison);
  reconcileTourEvidence(outline, comparison);
  const prose = (id: string, text: string) => ({ id, kind: "prose", basis: "observed", text });
  const cite = (evidenceId: string) => ({ id: evidenceId + "-source", kind: "source", evidenceId });
  outline.briefing = await buildBriefing(comparison, outline, briefingIntent({}), {
    title, sections: [
      { id: "shutdown", title: "Interrupt the wait", blocks: [
        prose("lead", summary), prose("signal", "The old timer slept for a full second even during shutdown. The new timer listens to the same abort signal as the sync operation."),
        cite("old-delay"), cite("delay"),
      ] },
      { id: "lifecycle", title: "Follow a failed sync", blocks: [
        prose("path", "With attempts remaining, failure starts a timer. Shutdown can now end the wait before the next sync begins."),
        { id: "states", kind: "diagram", diagramId: "lifecycle-state-machine" },
      ] },
      { id: "limits", title: "Count the attempts", blocks: [
        prose("budget-text", "The default budget is five attempts including the first call. The delay starts at 100 ms and doubles up to two seconds. A blank string takes a different path through Number."),
        cite("policy"), cite("loop"),
      ] },
      { id: "tests", title: "Check shutdown coverage", blocks: [
        prose("assertions", "After a failed sync the test aborts the pending delay. It checks both the rejection and the number of calls. A second sync would fail this test."),
        cite("shutdown-test"),
      ] },
    ],
    evidence: [
      { id: "old-delay", path: "worker.ts", side: "old", startLine: 6, endLine: 8, quote: original.split("\n").slice(5, 8).join("\n") },
      { id: "delay", ...excerpt(delay) }, { id: "policy", ...excerpt(policy) },
      { id: "loop", ...excerpt(worker) }, { id: "shutdown-test", ...excerpt(tests) },
    ],
  });
  await savePersistedSession(stateFile, {
    schemaVersion: 4, checkpoints: [], checkpointRefNamespace: "refs/diffcompass/checkpoints/" + crypto.randomUUID(),
    repositoryRoot: comparison.repositoryRoot, base: comparison.base, browserToken: crypto.randomUUID(),
    selection: { adapterId: "attached", modelId: "Prewritten demo" }, bridgeToken: crypto.randomUUID(),
    diffPreferences: { desktop: { layout: "unified", wrap: "wrap" } },
    name: title, outline, currentStepIndex: 0, comments: [], messages: [], revision: 1,
    status: "open", updatedAt: new Date().toISOString(),
  });
}

const sessions: ReviewSession[] = [];
const servers: ReturnType<typeof startServer>[] = [];
const release = await acquireSessionLock(visualState);
try {
  const installed = Bun.which("diffcompass");
  if (!process.env.DIFFCOMPASS_ARCHIFY_DIR && installed) {
    const bundled = ArchifyRenderer.bundledDirectory(installed);
    if (bundled) process.env.DIFFCOMPASS_ARCHIFY_DIR = bundled;
  }
  await prepare();
  const defaults = { attached: true, agentAdapters: [], diffPreferenceDirectory: root };
  const visual = await ReviewSession.create(repo, undefined, {
    ...defaults, launchMode: "visual", stateFile: visualState, visualFile: join(media, "review.json"),
  });
  sessions.push(visual);
  const comparison = startServer(visual, 0, root);
  servers.push(comparison);
  await release.publishUrls({ reviewUrl: `http://127.0.0.1:${comparison.port}/#token=${encodeURIComponent(visual.browserToken)}` });

  const session = await ReviewSession.create(repo, undefined, {
    ...defaults, resume: true, stateFile,
    screenshots: ["before.png", "fresh.png", "motion-result.mp4", "motion-reference.mp4"]
      .map(file => join(media, "Android-Compact-Portrait-160-Light-" + file)),
  });
  sessions.push(session);
  const server = startServer(session, 0, root, true);
  servers.push(server);
  const url = "http://127.0.0.1:" + server.port + "/";
  console.log("Retry demo", url, "· Prewritten review, no live agent.");
  let stop = false;
  process.once("SIGINT", () => stop = true);
  process.once("SIGTERM", () => stop = true);
  if (!process.argv.includes("--no-open")) await prepareAndOpenReviewPage(undefined, url);
  while (!stop && session.status === "open") await Bun.sleep(300);
} finally {
  await Promise.all(servers.map(server => server.stop(true)));
  await Promise.all(sessions.map(session => session.dispose()));
  await release();
  await rm(root, { recursive: true, force: true });
}
