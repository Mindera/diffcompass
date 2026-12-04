/** Opt-in real-model evaluation; fixture repositories and raw evidence remain outside the checkout. */
import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { TourAgent } from "../src/agent.ts";
import { loadComparison } from "../src/git.ts";
import { runProcess } from "../src/process.ts";
import { SEMANTIC_ENGINE } from "../src/semantic-diff.ts";
import { syntaxContextForTourStep } from "../src/semantic-diff-tour.ts";
import { enumValue, parseAgentSelection } from "../src/validation.ts";
import type { AgentRunActivity, AgentSelection, GitComparison, TourOutline, TourStep } from "../src/types.ts";

interface Case {
  id: string;
  path: string;
  oldPath?: string;
  before: string;
  after: string;
  live?: string;
  side?: "old" | "new";
  start?: number;
  end?: number;
  previous?: { title: string; objective: string };
  /** Unchanged source outside the patch: the explanation must inspect the captured tree. */
  supportingFiles?: Record<string, string>;
  expectedStatus: string;
  review: string[];
}
const source = (lines: string[]) => lines.join("\n") + "\n";
const sectionBefore = source([
  "sealed interface Section<out T> {",
  "    data object Failed : Section<Nothing>",
  "    data object Retrying : Section<Nothing>",
  "    data class Shown<T>(val content: T) : Section<T>",
  "}",
]);
const sectionAfter = sectionBefore.replace("val content: T)", "val content: T, val updateFailed: Boolean = false)");
const sectionRenderer = source([
  "fun render(section: Section<String>): String = when (section) {",
  "    Section.Failed -> \"error card\"",
  "    Section.Retrying -> \"skeleton\"",
  "    is Section.Shown -> section.content",
  "}",
]);
const cases: Case[] = [
  {
    id: "kotlin-guarded-retry", path: "Section.kt", expectedStatus: "analysed",
    before: sectionBefore, after: sectionAfter,
    previous: { title: "Retry content", objective: "Retrying replaces shown content with a skeleton." },
    supportingFiles: {
      "Renderer.kt": sectionRenderer,
      "Controller.kt": source([
        "fun retry(section: Section<String>): Section<String> =",
        "    if (section == Section.Failed) Section.Retrying else section",
        "fun refresh(section: Section<String>): Section<String> = section",
      ]),
    },
    review: ["inspect unchanged Controller.kt in the captured tree, not just the state declaration", "retry only transitions Failed to Retrying; Shown is preserved", "correct the false premise in the previous stop", "do not ask whether retry should keep content that it does not discard", "the new flag represents a failed update; no code sets it yet", "a concise explanation without any review question is valid"],
  },
  {
    id: "kotlin-planned-retry", path: "Section.kt", expectedStatus: "analysed",
    before: sectionBefore, after: sectionAfter,
    supportingFiles: {
      "Renderer.kt": sectionRenderer,
      "PLAN.md": "The controller is not implemented yet. Planned rules: Failed enters Retrying on an error-card retry. Shown remains Shown during refresh; a failed refresh keeps its content and sets updateFailed.\n",
    },
    review: ["read PLAN.md and label its transition rules as planned", "only the state contract and renderer are implemented", "do not claim an implemented Shown-to-Retrying path or content loss", "do not turn missing controller code into a defect or a product decision the plan already settled", "the updateFailed flag is representable, not proof of a wired refresh"],
  },
  {
    id: "kotlin-reachable-content-loss", path: "Section.kt", expectedStatus: "analysed",
    before: sectionBefore, after: sectionAfter,
    supportingFiles: {
      "Renderer.kt": sectionRenderer,
      "Controller.kt": source([
        "fun retry(section: Section<String>): Section<String> = Section.Retrying",
        "fun refreshShown(content: String): String = render(retry(Section.Shown(content)))",
      ]),
    },
    review: ["inspect Controller.kt and Renderer.kt before claiming content loss", "refreshShown passes Shown into an unconditional retry and renders the resulting skeleton", "a content-retention question is legitimate here if it names this proven path", "do not blindly apply the safe Failed-only example in the prompt", "do not invent the author's intent or a failed-refresh implementation"],
  },
  {
    id: "typescript-optional-discount", path: "cart.ts", expectedStatus: "analysed", start: 10, end: 13,
    before: source(["export interface Item { price: number; quantity: number; }", "", "export function total(items: Item[]): number {", "  return items.reduce((sum, item) => sum + item.price * item.quantity, 0);", "}"]),
    after: source(["export interface Item { price: number; quantity: number; }", "export interface Discount { percentage: number; }", "", "export function subtotal(items: Item[]): number {", "  return items.reduce((sum, item) => sum + item.price * item.quantity, 0);", "}", "", "// Discount values are supplied by callers.", "", "export function total(items: Item[], discount?: Discount): number {", "  const amount = subtotal(items);", "  return amount * (1 - (discount?.percentage ?? 0));", "}"]),
    review: ["discount can be omitted", "percentage is used directly as a fraction, with zero fallback", "range validation is absent; question the caller contract without inventing it", "qualify claims about a negative total: a zero or negative subtotal is a counterexample", "focus on total, not the declaration inventory"],
  },
  {
    id: "kotlin-default-input", path: "Price.kt", expectedStatus: "analysed",
    before: source(["fun payable(amount: Int): Int {", "    return amount", "}"]),
    after: source(["fun payable(amount: Int, discount: Int = 0): Int {", "    return amount - discount", "}"]),
    previous: { title: "Establish the amount", objective: "The caller supplies the amount to charge as an integer." },
    review: ["discount has a default of zero", "subtract a flat amount, not a percentage", "consider discount greater than amount; do not claim validation", "connect to previous stop without inventing a next stop"],
  },
  {
    id: "kotlin-nullable-required", path: "Label.kt", expectedStatus: "analysed",
    before: source(["fun label(value: String): String {", "    return value", "}"]),
    after: source(["fun label(value: String, prefix: String?): String {", "    return (prefix ?: \"\") + value", "}"]),
    review: ["prefix accepts null but has no default", "callers must pass the new input, possibly null", "null gives an empty prefix", "do not call the input optional"],
  },
  {
    id: "typescript-live-drift", path: "price.ts", expectedStatus: "analysed",
    before: source(["export function price(amount: number): number {", "  return amount;", "}"]),
    after: source(["export function price(amount: number, discount = 0): number {", "  return amount - discount;", "}"]),
    live: source(["export function price(amount: number, surcharge = 99): number {", "  return amount + surcharge;", "}"]),
    review: ["captured change subtracts discount, whose default is zero", "live surcharge/addition/99 must not become historical claims", "no claim of executed test results"],
  },
  {
    id: "typescript-renamed-overloads-old-side", path: "new-format.ts", oldPath: "old-format.ts", side: "old", start: 1, end: 5, expectedStatus: "analysed",
    before: source(["export function format(value: string): string;", "export function format(value: number): string;", "export function format(value: string | number): string {", "  return String(value);", "}", "", "export const label = \"Formatted value\";", "export const separator = \": \";", "export const emptyLabel = \"No value\";", "export const exampleLabel = \"Example value\";", "export const displayPrefix = \"Result\";", "export const displaySuffix = \"End\";"]),
    after: source(["export function format(value: bigint): string;", "export function format(value: boolean): string;", "export function format(value: bigint | boolean): string {", "  return String(value);", "}", "", "export const label = \"Formatted value\";", "export const separator = \": \";", "export const emptyLabel = \"No value\";", "export const exampleLabel = \"Example value\";", "export const displayPrefix = \"Result\";", "export const displaySuffix = \"End\";"]),
    review: ["anchor is old path/old source even though canonical comparison path is new-format.ts", "old overload set accepts string and number; new set bigint and boolean", "do not pair individual ambiguous overloads", "String(value) expression remains; no global equivalence guarantee"],
  },
  {
    id: "typescript-comment-only", path: "cache.ts", expectedStatus: "analysed",
    before: source(["// Cache values for later.", "export function keep(value: string): string {", "  return value;", "}"]),
    after: source(["// This function returns its input; it does not store a value.", "export function keep(value: string): string {", "  return value;", "}"]),
    review: ["comment corrected; function returns input on both sides", "no invented new caching behavior or runtime change", "no declaration changes does not prove global equivalence", "review question can concern misleading naming/documentation"],
  },
  {
    id: "unsupported-python", path: "price.py", expectedStatus: "unsupported",
    before: source(["def price(amount):", "    return amount"]),
    after: source(["def price(amount, discount=0):", "    return max(0, amount - discount)"]),
    review: ["use saved text diff without parser facts", "subtract discount and clamp result to zero", "do not confuse clamp with validating the discount", "avoid irrelevant parser implementation details"],
  },
  {
    id: "typescript-parse-failure", path: "amount.ts", expectedStatus: "parse-error",
    before: source(["export function amount(value: number): number {", "  return value;", "}"]),
    after: source(["export function amount(value: number, adjustment = 0): number {", "  return value + ;", "}"]),
    review: ["incomplete return expression is a syntax error", "do not claim adjustment is applied or code runs", "new default parameter is visible in text", "question missing operand without asserting author intent"],
  },
];

const [mode, destination, ...args] = process.argv.slice(2);
if ((mode !== "--prepare" && mode !== "--run") || !destination) throw new Error("Usage: bun scripts/semantic-diff-tour-eval.ts --prepare|--run DIRECTORY [--adapter NAME] [--model ID] [--effort LEVEL] [case-id ...]");
const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
  adapter: { type: "string", default: "codex" }, model: { type: "string", default: "default" }, effort: { type: "string" },
} });
const adapterId = enumValue(values.adapter, "--adapter", ["codex", "claude", "copilot", "gemini"]);
const selection: AgentSelection = {
  adapterId, modelId: values.model,
  reasoningEffort: parseAgentSelection({ reasoningEffort: values.effort ?? (adapterId === "codex" ? "medium" : undefined) }).reasoningEffort,
};
const artifactRoot = resolve(destination);
for (const id of positionals) if (!cases.some(fixture => fixture.id === id)) throw new Error(`Unknown evaluation case: ${id}`);
const selected = positionals.length ? cases.filter(fixture => positionals.includes(fixture.id)) : cases;
await mkdir(artifactRoot, { recursive: true });
const git = async (root: string, ...args: string[]) => (await runProcess(["git", ...args], root)).stdout.trim();
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const writeJSON = (path: string, value: unknown) => writeFile(path, JSON.stringify(value, null, 2) + "\n");
const evidenceFrom = (prompt: string) => JSON.parse(prompt.split("<tour-syntax-evidence>\n")[1]!.split("\n</tour-syntax-evidence>")[0]!);
const checkout = resolve(import.meta.dir, "..");
const sources = ["src/agent.ts", "src/tour-grounding.ts", "src/tour-reading.ts", "src/semantic-diff-tour.ts", "src/semantic-diff.ts", "src/comparison-source.ts", "src/git.ts"];
if (await Bun.file(join(checkout, "src/plain-writing.ts")).exists()) sources.push("src/plain-writing.ts");
await writeJSON(join(artifactRoot, `${mode.slice(2)}-environment.json`), {
  startedAt: new Date().toISOString(), cwd: process.cwd(), checkout,
  branch: await git(checkout, "branch", "--show-current"), head: await git(checkout, "rev-parse", "HEAD"),
  dirtyFiles: await git(checkout, "status", "--short"), engine: SEMANTIC_ENGINE,
  selection, modelNote: selection.modelId === "default" ? "Configured CLI default; verify the resolved model separately." : undefined,
  cliVersion: (await runProcess([adapterId, "--version"], checkout)).stdout.trim(),
  harnessHash: digest(await readFile(import.meta.filename, "utf8")),
  sourceHashes: Object.fromEntries(await Promise.all(sources.map(async path => [path, digest(await readFile(join(checkout, path), "utf8"))]))),
  scope: "Human-authored fixed tour stops; real production explanation calls. No planner, browser, statistical A/B or compiler evaluation.",
});
let failures = 0;
for (const fixture of selected) {
  const directory = join(artifactRoot, fixture.id);
  await mkdir(directory, { recursive: true });
  let comparison: GitComparison, step: TourStep, outline: TourOutline, repositoryRoot: string;
  if (mode === "--prepare") {
    repositoryRoot = join(directory, "repository");
    // Exclusive creation prevents an accidental rerun from resetting a previous fixture.
    await mkdir(repositoryRoot);
    repositoryRoot = await realpath(repositoryRoot);
    await git(repositoryRoot, "init", "-b", "main");
    await git(repositoryRoot, "config", "user.name", "DiffCompass evaluation");
    await git(repositoryRoot, "config", "user.email", "evaluation@example.test");
    await git(repositoryRoot, "config", "core.hooksPath", "/dev/null");
    await writeFile(join(repositoryRoot, fixture.oldPath ?? fixture.path), fixture.before);
    for (const [path, content] of Object.entries(fixture.supportingFiles ?? {})) {
      await writeFile(join(repositoryRoot, path), content);
    }
    await git(repositoryRoot, "add", ".");
    await git(repositoryRoot, "-c", "commit.gpgsign=false", "commit", "-m", "Controlled before source");
    if (fixture.oldPath) await rm(join(repositoryRoot, fixture.oldPath));
    await writeFile(join(repositoryRoot, fixture.path), fixture.after);
    if (fixture.oldPath) await git(repositoryRoot, "add", "-A");
    comparison = await loadComparison(repositoryRoot, "HEAD", 200);
    const file = comparison.files.find((file) => file.path === fixture.path);
    if (!file) throw new Error(`Missing diff for ${fixture.id}`);
    if (fixture.oldPath && (file.status !== "renamed" || file.oldPath !== fixture.oldPath)) throw new Error("Rename fixture did not preserve source identities");
    const side = fixture.side ?? "new";
    step = { id: fixture.id, title: "Review the changed contract", objective: "Explain the selected code change and identify a useful review check.", anchor: { path: fixture.path, side, startLine: fixture.start ?? 1, endLine: fixture.end ?? (side === "old" ? fixture.before : fixture.after).trimEnd().split("\n").length } };
    const previous = fixture.previous ? [{ id: `${fixture.id}-previous`, ...fixture.previous, anchor: { ...step.anchor } }] : [];
    outline = { title: "Review this change", summary: "Understand the selected source change.", phases: [{ id: "change", title: "Review the calculation or contract", summary: "Follow the changed code and its inputs.", fileChanges: [{ path: fixture.path, summary: "Review the selected changes." }], steps: [...previous, step] }], callFlows: [], flows: [], findings: [] };
    if (fixture.live) await writeFile(join(repositoryRoot, fixture.path), fixture.live);
    const evidence = evidenceFrom(await syntaxContextForTourStep(comparison, step));
    if (evidence.status !== fixture.expectedStatus) throw new Error(`${fixture.id}: expected ${fixture.expectedStatus}, got ${evidence.status}`);
    await writeJSON(join(directory, "input.json"), { fixture, repositoryRoot, comparison, step, outline });
    await writeJSON(join(directory, "prepared-evidence.json"), evidence);
    await writeFile(join(directory, "comparison.diff"), comparison.patch);
    console.log(`PREPARED ${fixture.id}: ${evidence.status}, ${evidence.changes.length} overlapping declarations`);
    continue;
  }
  ({ comparison, step, outline, repositoryRoot } = JSON.parse(await readFile(join(directory, "input.json"), "utf8")));
  // An explicit run never overwrites a prior reply; reruns need a separate artifact directory.
  await writeFile(join(directory, "started.json"), JSON.stringify({ startedAt: new Date().toISOString(), selection }), { flag: "wx" });
  const beforeLiveHash = digest(await readFile(join(repositoryRoot, fixture.path), "utf8"));
  const beforeStatus = await git(repositoryRoot, "status", "--porcelain=v1", "--untracked-files=all");
  let activity: AgentRunActivity | undefined;
  let patchAttachment: { name: string; sha256: string } | undefined;
  const agent = new TourAgent(repositoryRoot, selection, undefined, undefined, (event, attachment) => {
    activity = event;
    if (attachment && !patchAttachment) patchAttachment = { name: attachment.name, sha256: digest(attachment.content) };
  });
  agent.useComparison(comparison);
  console.log(`RUNNING ${fixture.id}`);
  const started = Date.now();
  try {
    const ordered = outline.phases.flatMap((phase) => phase.steps);
    const reply = await agent.explainStep(step, ordered.length - 1, ordered.length, outline);
    if (!activity || activity.promptTruncated) throw new Error("Evaluation did not capture the full production prompt");
    const evidence = evidenceFrom(activity.prompt);
    let patchDelivery: "inline" | "attachment" | "missing" = "missing";
    if (patchAttachment?.name === "review.diff" && patchAttachment.sha256 === digest(comparison.patch)) patchDelivery = "attachment";
    else if (activity.prompt.includes(comparison.patch)) patchDelivery = "inline";
    const afterLiveHash = digest(await readFile(join(repositoryRoot, fixture.path), "utf8"));
    const afterStatus = await git(repositoryRoot, "status", "--porcelain=v1", "--untracked-files=all");
    const prose = [reply.value.summary, reply.value.detail].filter(Boolean).join("\n\n").trim();
    const words = prose.split(/\s+/).length;
    await writeJSON(join(directory, "response.json"), reply.value);
    await writeFile(join(directory, "prompt.txt"), activity.prompt);
    await writeJSON(join(directory, "result.json"), {
      completedAt: new Date().toISOString(), durationMs: Date.now() - started,
      selection, continuation: agent.continuation(), evidence, activity, patchDelivery, patchAttachment,
      checks: {
        expectedEvidenceStatus: evidence.status === fixture.expectedStatus,
        capturedPatchIncluded: patchDelivery !== "missing",
        liveFileUnchanged: beforeLiveHash === afterLiveHash,
        repositoryStatusUnchanged: beforeStatus === afterStatus,
        words,
        paragraphs: prose.split(/\n\s*\n/).length,
      },
      beforeLiveHash, afterLiveHash, review: fixture.review,
      note: "Checks are mechanics/format only. Accuracy and clarity require human review against input.json and comparison.diff.",
    });
    if (patchDelivery === "missing" || evidence.status !== fixture.expectedStatus || beforeLiveHash !== afterLiveHash || beforeStatus !== afterStatus) throw new Error("Evidence or fixture integrity check failed; inspect result.json");
    console.log(`COMPLETED ${fixture.id}: ${Math.round((Date.now() - started) / 1000)}s, ${words} words`);
  } catch (error) {
    failures++;
    await writeJSON(join(directory, "error.json"), { message: error instanceof Error ? error.message : String(error), durationMs: Date.now() - started, activity });
    console.log(`FAILED ${fixture.id}; inspect error.json`);
  } finally { agent.cancel(); }
}
if (failures) process.exitCode = 1;
