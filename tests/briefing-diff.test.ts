import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildBriefing, resolveBriefingQuestion, validBriefingDocument } from "../src/briefing.ts";
import { briefingEvidenceText, captureBriefingDiffs, validBriefingDiff } from "../src/briefing-diff.ts";
import { briefingMarkdown, withBriefingExport } from "../src/briefing-export.ts";
import { briefingPassages, citedBriefingDiff, compareBriefingExcerpts } from "../src/briefing-excerpts.ts";
import { loadBriefingFile, loadCapturedSource, readBriefingFile } from "../src/diff-sources.ts";
import { loadComparison } from "../src/git.ts";
import { runProcess } from "../src/process.ts";
import type { GitComparison, TourOutline } from "../src/types.ts";

let root: string, comparison: GitComparison;
const outline: TourOutline = { title: "Change the calculation", summary: "Keep the surrounding behavior.", phases: [], flows: [], callFlows: [], findings: [] };
const question = "**Question**: Which option should we use?";
const sourcesLine = "Sources: <reference> — what it shows";
const options = ["- **A**: Accept", "- **B**: Revise"];
const oldTemplate = [question, ...options].join("\n");
const newTemplate = [question, sourcesLine, ...options].join("\n");
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "briefing-diffs-"));
  const git = (...args: string[]) => runProcess(["git", ...args], root);
  await git("init", "-b", "main"); await git("config", "user.name", "Test"); await git("config", "user.email", "test@example.invalid");
  await writeFile(join(root, "calc.ts"), ["// calculation", "const value = 10;", ...Array.from({ length: 40 }, (_, i) => `// context ${i}`)].join("\n") + "\n");
  await writeFile(join(root, "name.ts"), "// stable renamed source\n".repeat(10));
  await writeFile(join(root, "deleted.ts"), "const removed = true;\n");
  await writeFile(join(root, "unchanged.ts"), "export const shared = true;\n");
  await writeFile(join(root, "routes.ts"), "// other routes\nfinish();\n");
  await writeFile(join(root, "large.ts"), Array.from({ length: 200 }, (_, i) => `oldCall(${i});`).join("\n") + "\n");
  await writeFile(join(root, "signs.ts"), "--count;\n");
  await writeFile(join(root, "newline.ts"), "const eof = true;");
  const templateIntro = "# Questions\n" + "\n".repeat(36);
  await writeFile(join(root, "SKILL.md"), templateIntro + oldTemplate + "\n");
  await git("add", "."); await git("commit", "-m", "base");
  await writeFile(join(root, "calc.ts"), ["// calculation", "const subtotal = 20;", "const value = subtotal * 0.9;", ...Array.from({ length: 40 }, (_, i) => `// context ${i}`)].join("\n") + "\n");
  await rename(join(root, "name.ts"), join(root, "renamed.ts")); await rm(join(root, "deleted.ts"));
  await writeFile(join(root, "added.ts"), "export const added = true;\r\n");
  await writeFile(join(root, "routes.ts"), ["// other routes", "calendar({", "  today,", "  entries,", "  onRetry,", "  onSelect,", "});", "finish();"].join("\n") + "\n");
  await writeFile(join(root, "large.ts"), Array.from({ length: 200 }, (_, i) => `newCall(${i});`).join("\n") + "\n");
  await writeFile(join(root, "signs.ts"), "++count;\n");
  await writeFile(join(root, "newline.ts"), "const eof = true;\n");
  await writeFile(join(root, "SKILL.md"), templateIntro + newTemplate + "\n");
  await git("add", "."); comparison = await loadComparison(root, "HEAD", 0);
});
afterAll(async () => { await rm(root, { recursive: true, force: true }); });

async function documentFor(path: string, side: "old" | "new", startLine: number, endLine = startLine) {
  const source = await loadCapturedSource(comparison, side, path);
  return buildBriefing(comparison, outline, "", {
    title: outline.title, sections: [{ id: "change", title: "Calculate", blocks: [{ id: "snippet", kind: "source", evidenceId: "code" }] }],
    evidence: [{ id: "code", path, side, startLine, endLine, quote: source.text.split(/\r?\n/).slice(startLine - 1, endLine).join("\n") }],
  });
}

test("one after citation of an insertion shows every cited line as added, without neighboring code", async () => {
  const doc = await documentFor("routes.ts", "new", 2, 7);
  const story = briefingMarkdown(doc).split("### Briefing evidence")[0]!;
  expect(story).toContain(["```diff", "+calendar({", "+  today,", "+  entries,", "+  onRetry,", "+  onSelect,", "+});", "```"].join("\n"));
  expect(story).not.toContain("finish();");
});

test("overlapping and disjoint citations preserve Git coordinates and mark omitted lines", async () => {
  const first = (await documentFor("routes.ts", "new", 1, 3)).evidence[0]!;
  const overlap = (await documentFor("routes.ts", "new", 3, 4)).evidence[0]!;
  const last = (await documentFor("routes.ts", "new", 7, 8)).evidence[0]!;
  const rows = citedBriefingDiff([last, first, overlap])!;
  expect(rows.map(r => [r.kind, r.oldLine, r.newLine])).toEqual([
    ["context", 1, 1], ["addition", null, 2], ["addition", null, 3], ["addition", null, 4],
    ["meta", null, null], ["addition", null, 7], ["context", 2, 8],
  ]);
  expect(rows[4]!.content).toBe("L5–6 omitted");
  expect(citedBriefingDiff([{ ...first, quote: "stale" }])).toBeUndefined();
  expect(citedBriefingDiff([{ ...first, blob: "0".repeat(40) }])).toBeUndefined();
});

test("a citation on either side includes the actual replacement with old/new line numbers", async () => {
  for (const side of ["old", "new"] as const) {
    const doc = await documentFor("calc.ts", side, 2);
    expect(validBriefingDocument(doc)).toBe(true);
    const diff = doc.evidence[0]!.diff!;
    expect(diff.available).toBe(true);
    if (!diff.available) throw Error(diff.reason);
    expect(diff.rows).toContainEqual({ kind: "deletion", content: "const value = 10;", oldLine: 2, newLine: null });
    expect(diff.rows).toContainEqual({ kind: "addition", content: "const value = subtotal * 0.9;", oldLine: null, newLine: 3 });
    expect(diff.rows).toContainEqual({ kind: "context", content: "// context 0", oldLine: 3, newLine: 4 });
    const selected = resolveBriefingQuestion(doc, { documentId: doc.id, items: [{ blockId: "snippet" }] });
    expect(selected.items[0]!.text).toBe(`calc.ts:2–2 (${side === "old" ? "Before" : "After"} this change)\n${doc.evidence[0]!.quote}`);
    expect(selected.items[0]!.evidence[0]!.diff).toBeUndefined();
  }
});

test("a comparison aligns only the cited lines and preserves both file offsets", () => {
  const before = { startLine: 196, quote: "keep()\n    old()\n\nend()" };
  const after = { startLine: 63, quote: "keep()\n  new()\n\nend()" };
  expect(compareBriefingExcerpts(before, after)).toEqual([
    { kind: "context", oldLine: 196, newLine: 63, content: "keep()" },
    { kind: "deletion", oldLine: 197, newLine: null, content: "    old()" },
    { kind: "addition", oldLine: null, newLine: 64, content: "  new()" },
    { kind: "context", oldLine: 198, newLine: 65, content: "" },
    { kind: "context", oldLine: 199, newLine: 66, content: "end()" },
  ]);
  expect(compareBriefingExcerpts(before, before).every(r => r.kind === "context")).toBe(true);
});

test("only neighboring, verified citations share a diff, in either authored order", async () => {
  const doc = await documentFor("calc.ts", "new", 2);
  const old = (await documentFor("deleted.ts", "old", 1)).evidence[0]!;
  doc.evidence.push({ ...old, id: "previous" });
  const before = { kind: "source" as const, evidenceId: "previous" };
  const after = { kind: "source" as const, evidenceId: "code" };
  const a = { ...after, id: "current" }, b = { ...before, id: "prior" };
  const prose = { kind: "prose" as const, id: "explanation", text: "Another claim." };
  const evidence = new Map(doc.evidence.map(e => [e.id, e]));
  const passages = (blocks: typeof doc.sections[number]["blocks"]) => briefingPassages(blocks, evidence, new Map()).map(p => p.kind);
  for (const blocks of [[a, b], [b, a]]) expect(passages(blocks)).toEqual(["comparison"]);
  expect(passages([a, prose, b])).toEqual(["excerpt", "block", "excerpt"]);
  expect(passages([a, prose, { ...a, id: "again" }, b])).toEqual(["excerpt", "block", "revisit", "excerpt"]);
  evidence.set("previous", { ...old, available: false });
  expect(passages([a, b])).toEqual(["excerpt", "block"]);
  doc.sections = [
    { id: "implementation", title: "Implementation", blocks: [a, b] },
  ];
  const story = briefingMarkdown(doc).split("### Briefing evidence")[0]!;
  expect(story).toContain("deleted.ts:1–1 (Before this change)");
  expect(story).toContain("calc.ts:2–2 (After this change)");
  expect(story).toContain("```diff\n-const removed = true;\n+const subtotal = 20;\n```");
  expect(story).not.toContain("subtotal * 0.9");
  doc.sections = [{ id: "one", title: "One", blocks: [a] }, { id: "two", title: "Two", blocks: [b] }];
  const separate = briefingMarkdown(doc).split("### Briefing evidence")[0]!;
  expect(separate.match(/```diff/g)).toHaveLength(2);
  expect(separate).toContain("```diff\n+const subtotal = 20;\n```");
  expect(separate).toContain("```diff\n-const removed = true;\n```");
});

test("a saved Markdown before/after pair shows the inserted line in one excerpt diff", async () => {
  const file = { path: "SKILL.md", startLine: 38 };
  const evidence = [
    { ...file, id: "after", side: "new", endLine: 41, quote: newTemplate },
    { ...file, id: "before", side: "old", endLine: 40, quote: oldTemplate },
  ];
  const doc = await buildBriefing(comparison, outline, "", {
    title: "Cite each source", evidence, sections: [{ id: "template", title: "Question template",
      blocks: evidence.map(e => ({ id: `cite-${e.id}`, kind: "source", evidenceId: e.id })) }],
  });
  expect(doc.evidence.map(e => [e.kind, e.available, e.diff?.available])).toEqual([
    ["document", true, true], ["document", true, true],
  ]);
  expect(citedBriefingDiff([doc.evidence[0]!])?.filter(r => r.kind === "addition").map(r => r.content)).toEqual([sourcesLine]);
  // Previously saved documentary citations have the verified quotes but no captured patch.
  for (const e of doc.evidence) delete e.diff;
  const citations = new Map(doc.evidence.map(e => [e.id, e]));
  const blocks = doc.sections[0]!.blocks;
  for (const order of [blocks, [...blocks].reverse()]) {
    expect(briefingPassages(order, citations, new Map())).toMatchObject([
      { kind: "comparison", before: { e: { id: "before" } }, after: { e: { id: "after" } } },
    ]);
  }
  const code = (await documentFor("calc.ts", "old", 2)).evidence[0]!;
  citations.set(code.id, code);
  const implementation = { id: "implementation", kind: "source" as const, evidenceId: code.id };
  expect(briefingPassages([blocks[0]!, implementation], citations, new Map()).map(p => p.kind)).toEqual(["excerpt", "excerpt"]);
  expect(briefingPassages([blocks[1]!, blocks[0]!, implementation], citations, new Map()).map(p => p.kind)).toEqual(["comparison", "excerpt"]);
  const story = briefingMarkdown(doc).split("### Briefing evidence")[0]!;
  expect(story).toContain("SKILL.md:38–40 (Before this change)");
  expect(story).toContain("SKILL.md:38–41 (After this change)");
  expect(story).toContain(["```diff", ` ${question}`, `+${sourcesLine}`, ...options.map(line => ` ${line}`), "```"].join("\n"));
});

test("added/deleted files, CRLF, repeated signs and missing final newlines retain honest diff semantics", async () => {
  for (const [path, side, kind] of [["added.ts", "new", "addition"], ["deleted.ts", "old", "deletion"]] as const) {
    const diff = (await documentFor(path, side, 1)).evidence[0]!.diff!;
    expect(diff.available).toBe(true);
    if (!diff.available) throw Error(diff.reason);
    expect(diff.rows[0]!.kind).toBe(kind);
    expect(diff.blobs[side === "new" ? "old" : "new"]).toBeNull();
    expect(diff.rows[0]!.content).not.toContain("\r");
  }
  expect(briefingEvidenceText((await documentFor("signs.ts", "new", 1)).evidence[0]!)).toContain("+++count;");
  expect(briefingEvidenceText((await documentFor("newline.ts", "new", 1)).evidence[0]!)).toContain("\\ No newline at end of file");
});

test("the full file uses the cited blob for old, changed and supporting source", async () => {
  for (const [path, side] of [["deleted.ts", "old"], ["calc.ts", "new"], ["unchanged.ts", "new"]] as const) {
    const e = (await documentFor(path, side, 1)).evidence[0]!;
    const full = await readBriefingFile(root, e);
    expect(full).toBe((await loadCapturedSource(comparison, side, path)).text);
    expect(await loadBriefingFile(root, e)).toEqual({ text: full });
    const highlighted = await loadBriefingFile(root, e, "diffcompass");
    expect(highlighted.tokens?.map(line => line.map(t => t.content).join("")).join("\n")).toBe(full);
    expect(new Set(highlighted.tokens?.flat().map(t => t.dark)).size).toBeGreaterThan(1);
    await expect(readBriefingFile(root, { ...e, quote: "mismatched citation" })).rejects.toThrow("does not match");
    await expect(readBriefingFile(root, { ...e, available: false })).rejects.toThrow("no verified source");
  }
});

test("unchanged context maps shifted lines outside patch hunks and preserves rename paths", async () => {
  const moved = (await documentFor("calc.ts", "new", 30)).evidence[0]!.diff!;
  expect(moved.available).toBe(true);
  if (!moved.available) throw Error(moved.reason);
  expect(moved.rows.every(r => r.kind === "context")).toBe(true);
  expect(moved.rows.some(r => r.oldLine === 29 && r.newLine === 30)).toBe(true);
  const renamed = (await documentFor("renamed.ts", "new", 4)).evidence[0]!.diff!;
  expect(renamed.available && [renamed.oldPath, renamed.newPath]).toEqual(["name.ts", "renamed.ts"]);
  const unchanged = (await documentFor("unchanged.ts", "new", 1)).evidence[0]!.diff!;
  expect(unchanged.available && unchanged.rows.every(r => r.kind === "context")).toBe(true);
  expect(citedBriefingDiff((await documentFor("calc.ts", "new", 30)).evidence)).toBeUndefined();
});

test("large replacements retain cited lines and mark omissions without inventing pairings", async () => {
  const doc = await documentFor("large.ts", "new", 90, 93), diff = doc.evidence[0]!.diff!;
  expect(validBriefingDocument(doc)).toBe(true);
  if (!diff.available) throw Error(diff.reason);
  expect(diff.rows.length).toBeLessThanOrEqual(160);
  expect(diff.rows.some(r => r.kind === "meta" && r.content.includes("lines omitted"))).toBe(true);
  expect(diff.rows).toContainEqual({ kind: "addition", content: "newCall(89);", oldLine: null, newLine: 90 });
  expect(diff.rows.some(r => r.kind === "deletion")).toBe(true);
  expect(citedBriefingDiff(doc.evidence)?.map(r => [r.kind, r.newLine])).toEqual([90, 91, 92, 93].map(line => ["addition", line]));
});

test("resume fills missing diffs only for the same saved comparison and ignores workspace drift", async () => {
  const doc = await documentFor("calc.ts", "new", 2, 3), expected = structuredClone(doc.evidence[0]!.diff);
  Reflect.deleteProperty(doc.evidence[0]!, "diff");
  await writeFile(join(root, "calc.ts"), "workspace changed after capture\n");
  await captureBriefingDiffs(comparison, doc);
  expect(doc.evidence[0]!.diff).toEqual(expected);
  Reflect.deleteProperty(doc.evidence[0]!, "diff");
  await captureBriefingDiffs({ ...comparison, sourceTree: "a".repeat(40) }, doc);
  expect(doc.evidence[0]!.diff).toBeUndefined();
  expect(briefingMarkdown(doc)).toContain("Diff unavailable");
  expect(briefingMarkdown(doc)).toContain(doc.evidence[0]!.quote);
  const tampered = structuredClone(comparison);
  tampered.files.find(f => f.path === "calc.ts")!.hunks[0]!.rows[0]!.content = "invented counterpart";
  await captureBriefingDiffs(tampered, doc);
  expect(doc.evidence[0]!.diff?.available).toBe(false);
});

test("diffs persist in both export formats and malformed saved rows are rejected", async () => {
  const doc = await documentFor("calc.ts", "new", 2, 3);
  const md = briefingMarkdown(doc), html = withBriefingExport('<body><nav class="tabs"></nav></body>', doc, comparison);
  const story = md.split("### Briefing evidence")[0]!;
  expect(story).toContain("```diff\n-const value = 10;\n+const subtotal = 20;\n+const value = subtotal * 0.9;\n```");
  expect(story).not.toContain("// context");
  expect(md).toContain("```diff\n"); expect(md).toContain("-const value = 10;"); expect(md).toContain("+const subtotal = 20;");
  expect(html).toContain('"kind":"deletion"'); expect(html).toContain("briefing-diff");
  const corrupt = structuredClone(doc), diff = corrupt.evidence[0]!.diff!;
  if (!diff.available) throw Error(diff.reason);
  diff.rows[0]!.oldLine = -1;
  expect(validBriefingDiff(diff)).toBe(false); expect(validBriefingDocument(corrupt)).toBe(false);
});
