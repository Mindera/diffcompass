import { expect, test } from "bun:test";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { loadVisualReview, validVisualReview, unlinkedDecisionCases } from "../src/visual.ts";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

test("the attached-agent skill defaults to bounded polling and scopes continuous watch to persistent hosts", async () => {
  const skill = await readFile(join(root, "skills/diffcompass/SKILL.md"), "utf8");
  expect(skill).toContain("Poll for work with one bounded");
  expect(skill).toContain("Do not put repeated polls in one long-running Bash loop");
  expect(skill).toContain("invoke `bridge next` again immediately");
  expect(skill).toContain("It blocks until an event exists");
  expect(skill).toContain("bounds one internal HTTP long poll");
  expect(skill).toContain("not the lifetime of the command");
  expect(skill).toContain("Never run it through a shell tool with a command");
});

test("the attached-agent skill documents authoritative event and anchor shapes", async () => {
  const skill = await readFile(join(root, "skills/diffcompass/SKILL.md"), "utf8");
  expect(skill).toContain("With `bridge next --save-dir`, the worker");
  expect(skill).toContain("`bridge watch` prints the full event JSON directly to stdout");
  expect(skill).toContain("event's own JSON and complete prompt in full");
  expect(skill).toContain("{ path, side, startLine, endLine }");
  expect(skill).toContain("not `{ path, side, line }`");
  expect(skill).toContain("macOS does not provide `setsid`");
});

test("the attached-agent skill scopes preview redirects and media evidence", async () => {
  const skill = await readFile(join(root, "skills/diffcompass/SKILL.md"), "utf8");
  expect(skill).toContain("--attached --mode tour --open --preview-redirect --repo ABSOLUTE_REPOSITORY_PATH");
  expect(skill).toContain("Pass `--preview-redirect` by default");
  expect(skill).toContain("unrelated to the attached bridge token");
  expect(skill).toContain("separate `--media` argument");
  expect(skill).toContain("`--attached --open` also implies `--start-tour`");
  expect(skill).toContain("Briefing failure leaves the server running for retry without discarding completed tour work");
});

test("the attached-agent skill offers author intent for ordinary branch tours", async () => {
  const skill = await readFile(join(root, "skills/diffcompass/SKILL.md"), "utf8");
  expect(skill).toContain("[--media ABSOLUTE_MEDIA_PATH ...] [--intent-file ABSOLUTE_INTENT_PATH]");
  expect(skill).toContain("pass it with `--intent-file`");
  expect(skill).toContain("without it, every reason the Briefing gives is inference");
  expect(skill).toContain("never invent one");
});

test("the attached-agent skill isolates tour framing and requires conceptual phase layers", async () => {
  const skill = await readFile(join(root, "skills/diffcompass/SKILL.md"), "utf8");
  expect(skill).toContain("fresh first-time reading of the selected base-to-tip or working-tree comparison");
  expect(skill).toContain("Ignore prior chat, caller implementation history, remembered iterations");
  expect(skill).toContain('use `fork_turns="none"`');
  expect(skill).toContain("provide nothing beyond the items listed above");
  expect(skill).toContain("do not let implementation chat or earlier agent");
  expect(skill).toContain("work become tour evidence");
  expect(skill).toContain("ordered conceptual layers");
  expect(skill).toContain("contract or foundation before implementation before integration or effects");
  expect(skill).toContain("what its layer establishes and how it enables the next layer");
  expect(skill).toContain("currently supported architecture and sequence diagram kinds");
  expect(skill).toContain("do not invent state-machine or ER diagram types");
  expect(skill).toContain("unsupported references to corrections, iterations, follow-ups, or a prior/current state");
});

test("the attached-agent skill resolves feedback without inventing edits or unrelated fixes", async () => {
  const skill = await readFile(join(root, "skills/diffcompass/SKILL.md"), "utf8");
  expect(skill).toContain("comments` together as concerns to resolve");
  expect(skill).toContain("For an investigative question, verify the concern");
  expect(skill).toContain("For a pure clarification, report the answer without inventing an edit");
  expect(skill).toContain("Every repository change after review closure must be directly required");
  expect(skill).toContain("report independently discovered issues separately");
});

test("the coordinator delegates saved prompts and the worker owns its lease", async () => {
  const skill = await readFile(join(root, "skills/diffcompass/SKILL.md"), "utf8");
  const worker = await readFile(join(root, "skills/diffcompass/WORKER.md"), "utf8");
  expect(skill).toContain("--save-dir EVENT_DIRECTORY");
  expect(skill).toContain("prints a compact listing in its place");
  expect(skill).toContain("Send no progress for a failed prompt");
  expect(skill).toContain("failed[].event");
  expect(skill).toContain("bridgeTerminalEvent");
  expect(skill).toContain("[WORKER.md](WORKER.md)");
  expect(worker).toContain("From now on you own the heartbeat");
  expect(worker).toContain("before you read the event file");
  expect(worker).toContain("bridge refresh");
  expect(worker).toContain("--verification-file VERIFICATION_FILE");
});

test("the attached-agent skill offers explicit changes, briefing-only, and tour launches", async () => {
  const skill = await readFile(join(root, "skills/diffcompass/SKILL.md"), "utf8");
  for (const mode of ["changes", "briefing", "tour"]) expect(skill).toContain(`--mode ${mode}`);
  expect(skill).toContain("no tour steps, explanations or findings audit");
  expect(skill).toContain("Changes mode has no initial preparation prompt");
  expect(skill).toContain("Resume retains the saved launch mode");
});

test("the implementing agent guide links from the skill and its example loads as a visual review", async () => {
  const folder = join(root, "skills/diffcompass");
  const skill = await readFile(join(folder, "SKILL.md"), "utf8");
  expect(skill).toContain("](VISUAL.md)");
  const guide = await readFile(join(folder, "VISUAL.md"), "utf8");
  for (const command of ["--mode visual --attached --open", "bridge next", "bridge respond", "bridge ack"]) {
    expect(guide).toContain('bun run "$CLI" ' + command);
  }
  for (const kind of ["visual.capture", "visual.correction", "visual.message", "review.closed"]) expect(guide).toContain(kind);
  const example = guide.match(/```json\n([\s\S]*?)\n```/)?.[1];
  if (!example) throw new Error("Missing Visual Review example");
  const directory = await mkdtemp(join(tmpdir(), "visual-guide-"));
  try {
    const file = join(directory, "review.json");
    await writeFile(file, example);
    for (const [name,version] of [["before","before"],["after","fresh"]]) {
      await copyFile(join(root,"examples/visual/Android-Compact-Portrait-160-Light-" + version + ".png"),
        join(directory, name + ".png"));
    }
    const { review, screenshots } = await loadVisualReview(file, [], join(directory,"session.json"));
    expect(validVisualReview(review, screenshots)).toBe(true);
    const result = review.cases[0].results[0];
    expect(result.checks).toHaveLength(1);
    expect(unlinkedDecisionCases(review)).toEqual([]);
    const [decision] = result.decisions;
    if (typeof decision === "string") throw new Error("Expected a linked button decision");
    const [box] = decision.regions;
    expect([box.x*360, box.y*640, box.width*360, box.height*640].map(Math.round)).toEqual([55,470,250,49]);
    result.decisions = ["A visible choice", { text:"Another choice", regions:[] }];
    expect(unlinkedDecisionCases(review)).toEqual(review.cases);
    result.decisions = [];
    expect(unlinkedDecisionCases(review)).toEqual([]);
  } finally {
    await rm(directory,{ recursive:true, force:true });
  }
});
