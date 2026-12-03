import { captureBriefingDiagrams, briefingDiagramHtml } from "../src/briefing-diagrams.ts";
import { createRequestHandler } from "../src/server.ts";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareTestFixture } from "../src/test-fixture.ts";
import { loadComparison } from "../src/git.ts";
import { loadPersistedSession, savePersistedSession } from "../src/store.ts";
import { buildBriefing, briefingFingerprint, briefingIntent, resolveBriefingQuestion, validBriefingDocument, validBriefingProposal } from "../src/briefing.ts";
import { ReviewSession } from "../src/session.ts";
import { briefingMarkdown, withBriefingExport } from "../src/briefing-export.ts";
import { exportReview } from "../src/export.ts";
import type { GitComparison, PersistedReviewSession } from "../src/types.ts";
let root: string, fixture: Awaited<ReturnType<typeof prepareTestFixture>>, persisted: PersistedReviewSession, comparison: GitComparison;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "briefing-test-"));
  fixture = await prepareTestFixture({ root: join(root, "fixture") });
  persisted = await loadPersistedSession(fixture.stateFile);
  comparison = await loadComparison(fixture.repository, persisted.base);
});
afterAll(async () => { await rm(root, { recursive: true, force: true }); });

test("more than forty exact citations survive authoring, saved sessions and export", async () => {
  const lines = (await readFile(join(fixture.repository, "src/cart.ts"), "utf8")).trimEnd().split("\n");
  const evidence = lines.flatMap((_, start) => lines.slice(start, start + 8).flatMap((_, offset) => {
    const quote = lines.slice(start, start + offset + 1).join("\n");
    return quote.trim() ? [{ id: `citation-${start}-${offset}`, path: "src/cart.ts", side: "new" as const, startLine: start + 1, endLine: start + offset + 1, quote }] : [];
  })).slice(0, 60);
  expect(evidence).toHaveLength(60);
  const last = evidence.at(-1)!;
  const proposal = {
    title: "A change with many supporting excerpts",
    sections: [{ id: "story", title: "The decisive calculation", blocks: [{ id: "last-source", kind: "source" as const, evidenceId: last.id }] }],
    evidence,
    diagramSources: evidence.map(anchor => ({ diagramId: "architecture-journey", elementId: "cart", anchors: [anchor] })),
  };
  expect(validBriefingProposal(proposal)).toBe(true);
  const document = await buildBriefing(comparison, persisted.outline!, "", proposal);
  expect(document.mode).toBe("authored");
  for (const anchor of evidence) expect(document.evidence.find(item => item.id === anchor.id)).toMatchObject({ ...anchor, available: true, diff: { available: true } });
  expect(validBriefingDocument(document)).toBe(true);
  const stateFile = join(root, "many-citations.json");
  await savePersistedSession(stateFile, { ...persisted, outline: { ...persisted.outline!, briefing: document } });
  const resumed = (await loadPersistedSession(stateFile)).outline!.briefing!;
  expect(resumed.evidence).toEqual(document.evidence);
  expect(validBriefingDocument(resumed)).toBe(true);
  const markdown = briefingMarkdown(resumed);
  for (const anchor of evidence) expect(markdown).toContain(`<a id="briefing-evidence-${anchor.id}"></a>`);
  expect(markdown).toContain(`](#briefing-evidence-${last.id})`);
  expect(markdown).not.toContain("Source unavailable");
});

test("saved Briefing covers six diagram families and validates component evidence independently from message evidence", () => {
  const doc = persisted.outline!.briefing!;
  expect(validBriefingDocument(doc)).toBe(true);
  expect(new Set(doc.diagrams.map(d => d.family)).size).toBe(6);
  const component = doc.diagrams.find(d => d.id === "architecture-journey")!.elements.find(e => e.id === "receipt")!;
  const source = doc.evidence.find(e => e.id === component.evidenceIds[0])!;
  expect(source.available).toBe(true);
  expect(source.startLine).toBe(3);
  expect(source.endLine).toBe(6);
  expect(source.quote).toContain("export function receipt");
  for (const diagramId of ["architecture-journey", "architecture-behavior"]) {
    const diagram = doc.diagrams.find(d => d.id === diagramId)!;
    const connections = diagram.ir.connections as Array<{ id: string; from: string; to: string }>;
    const call = connections.find(connection => connection.from === "receipt" && connection.to === "cart")!;
    const binding = diagram.elements.find(element => element.id === call.id)!;
    const callSource = doc.evidence.find(e => e.id === binding.evidenceIds[0])!;
    expect(callSource.available).toBe(true);
    expect(callSource.path).toBe("src/receipt.ts");
    expect(callSource.startLine).toBe(4);
    expect(callSource.quote).toBe("  const amount = total(items, discount);");
    const externalCall = connections.find(connection => connection.to === "receipt")!;
    expect(diagram.elements.find(element => element.id === externalCall.id)!.evidenceIds).toHaveLength(0);
  }
  const flow = doc.diagrams.find(d => d.family === "sequence")!;
  expect(flow.elements).toHaveLength(4);
  expect(flow.elements[0]!.evidenceIds).toHaveLength(0);
  expect(flow.elements[2]!.evidenceIds).toHaveLength(2);
  expect(doc.diagrams.find(d => d.family === "domain")!.elements.every(e => e.evidenceIds.every(id => doc.evidence.find(e => e.id === id)?.kind === "document"))).toBe(true);
});

test("unverified excerpts never become quoted code and source capture ignores workspace drift", async () => {
  const outline = structuredClone(persisted.outline!);
  outline.architecture!.elementSources = [{ elementId: "receipt", anchors: [{ path: "src/receipt.ts", side: "new", startLine: 3, endLine: 3, quote: "invented code" }] }];
  const actual = await readFile(join(fixture.repository, "src/receipt.ts"), "utf8");
  try {
    await writeFile(join(fixture.repository, "src/receipt.ts"), "workspace drift");
    const doc = await buildBriefing(comparison, outline);
    const bad = doc.evidence.find(e => !e.available)!;
    expect(bad.quote).not.toContain("invented code");
    expect(bad.reason).toContain("could not be verified");
    expect(doc.evidence.some(e => e.available && e.quote.includes("export function receipt"))).toBe(true);
    expect(doc.evidence.some(e => e.quote.includes("workspace drift"))).toBe(false);
  } finally { await writeFile(join(fixture.repository, "src/receipt.ts"), actual); }
});

test("basic overview follows tour phases with captured code and does not append a diagram gallery", async () => {
  const outline = structuredClone(persisted.outline!);
  delete outline.briefingProposal;
  const doc = await buildBriefing(comparison, outline);
  expect(doc.mode).toBe("overview");
  expect(validBriefingDocument(doc)).toBe(true);
  expect(doc.sections.slice(1).map(s => s.title)).toEqual(outline.phases.map(p => p.title));
  expect(doc.sections.flatMap(s => s.blocks).some(b => b.kind === "diagram")).toBe(false);
  const excerpts = doc.sections.flatMap(s => s.blocks).flatMap(b => b.kind === "source" ? [doc.evidence.find(e => e.id === b.evidenceId)!] : []);
  expect(excerpts).toHaveLength(2);
  expect(excerpts.every(e => e.available && e.endLine - e.startLine < 12)).toBe(true);
  expect(excerpts[0]!.quote).toContain("export function subtotal");
  expect(excerpts[1]!.quote).toContain("export function receipt");
  for (const step of outline.phases[0]!.steps) step.outdated = true;
  const stale = await buildBriefing(comparison, outline);
  expect(stale.outdated).toBe(true);
  expect(stale.sections[1]!.blocks.some(b => b.kind === "source")).toBe(false);
});

test("Markdown keeps implementation excerpts at their authored position in the story", () => {
  const doc = persisted.outline!.briefing!, markdown = briefingMarkdown(doc);
  const firstCode = markdown.indexOf("export function subtotal"), nextSection = markdown.indexOf("### Apply the discount once");
  expect(firstCode).toBeGreaterThan(markdown.indexOf("### From a cart total to a discounted receipt"));
  expect(firstCode).toBeLessThan(nextSection);
  const unavailable = structuredClone(doc);
  unavailable.evidence.find(e => e.id === "subtotal-body")!.available = false;
  const story = briefingMarkdown(unavailable).split("### Briefing evidence")[0]!;
  expect(story).not.toContain("export function subtotal");
  expect(story).toContain("Source unavailable");
});

test("additional diagram evidence uses exact element IDs and keeps domain code separate from glossary evidence", async () => {
  const base = persisted.outline!.briefing!, domain = base.diagrams.find(d => d.family === "domain")!;
  const proposal = { title: base.title, sections: base.sections, evidence: [], diagramSources: [
    { diagramId: domain.id, elementId: domain.elements[0]!.id, anchors: [{ path: "src/receipt.ts", side: "new" as const, startLine: 4, endLine: 4, quote: "  const amount = total(items, discount);" }] },
    { diagramId: domain.id, elementId: "similar-label-is-not-an-id", anchors: [{ path: "src/receipt.ts", side: "new" as const, startLine: 4, endLine: 4, quote: "  const amount = total(items, discount);" }] },
  ] };
  const document = await buildBriefing(comparison, persisted.outline!, "", proposal);
  const concept = document.diagrams.find(d => d.id === domain.id)!.elements[0]!;
  expect(concept.id).toBe(domain.elements[0]!.id);
  expect(concept.evidenceIds.map(id => document.evidence.find(e => e.id === id)!.kind)).toEqual(["document", "code"]);
  expect(document.diagrams.flatMap(d => d.elements).some(e => e.id === "similar-label-is-not-an-id")).toBe(false);
});

test("selection validates exact quotation, stable IDs, count and total context budget", () => {
  const doc = persisted.outline!.briefing!;
  const selected = resolveBriefingQuestion(doc, { documentId: doc.id, items: [{ blockId: "intent-text", quote: "fractional percentage" }, { blockId: "components", elementId: "receipt" }] });
  expect(selected.items[0]!.text).toBe("fractional percentage");
  expect(selected.items[1]!.evidence[0]!.quote).toContain("export function receipt");
  for (const item of [{ blockId: "missing" }, { blockId: "intent-text", quote: "invented rationale" }, { blockId: "components", elementId: "nearby-file" }]) expect(() => resolveBriefingQuestion(doc, { documentId: doc.id, items: [item] })).toThrow();
  expect(() => resolveBriefingQuestion(doc, { documentId: "old-document", items: [{ blockId: "intent-text" }] })).toThrow();
  expect(() => resolveBriefingQuestion(doc, { documentId: doc.id, items: Array(9).fill({ blockId: "intent-text" }) })).toThrow();
  const large = structuredClone(doc);
  large.sections[0]!.blocks = [{ id: "a", kind: "prose", text: "a".repeat(5000) }, { id: "b", kind: "prose", text: "b".repeat(5000) }];
  expect(() => resolveBriefingQuestion(large, { documentId: large.id, items: [{ blockId: "a" }, { blockId: "b" }] })).toThrow("8,000");
});

test("contract rejects oversized or duplicate documents and restores a valid tour without malformed optional Briefing", async () => {
  const doc = structuredClone(persisted.outline!.briefing!);
  doc.sections[0]!.blocks.push(doc.sections[0]!.blocks[0]!);
  expect(validBriefingDocument(doc)).toBe(false);
  expect(validBriefingProposal({ title: "Too large", sections: Array(13).fill({ id: "s", title: "s", blocks: [] }) })).toBe(false);
  const saved = structuredClone(persisted); saved.outline!.briefing = doc;
  const path = join(root, "invalid-briefing.json"); await savePersistedSession(path, saved);
  const resumed = await loadPersistedSession(path);
  expect(resumed.outline!.title).toBe(persisted.outline!.title);
  expect(resumed.outline!.briefing).toBeUndefined();
});

test("freshness responds to source and stated intent, not assessment timestamps or tour progress", () => {
  const intent = briefingIntent({ pullRequest: persisted.pullRequest, reviewerTask: persisted.pullRequest?.reviewerTask });
  const changed = structuredClone(persisted.pullRequest!);
  changed.checks = []; if (changed.reviewerTask) changed.reviewerTask.updatedAt = "tomorrow";
  expect(briefingIntent({ pullRequest: changed, reviewerTask: changed.reviewerTask })).toBe(intent);
  expect(briefingFingerprint({ ...comparison, sourceTree: "a".repeat(40) }, intent)).not.toBe(briefingFingerprint(comparison, intent));
  changed.title = "Different intent";
  expect(briefingIntent({ pullRequest: changed, reviewerTask: changed.reviewerTask })).not.toBe(intent);
});

test("author intent from an intent file is additive and absent intent keeps the existing serialization", () => {
  const pullRequestIntent = briefingIntent({ pullRequest: persisted.pullRequest, reviewerTask: persisted.pullRequest?.reviewerTask });
  expect(briefingIntent({})).toBe("{}");
  expect(briefingIntent({ authorIntent: undefined })).toBe("{}");
  expect(briefingIntent({ pullRequest: persisted.pullRequest, reviewerTask: persisted.pullRequest?.reviewerTask, authorIntent: undefined })).toBe(pullRequestIntent);
  expect(briefingFingerprint(comparison, briefingIntent({ authorIntent: undefined }))).toBe(briefingFingerprint(comparison, "{}"));
  const stated = "Changed tests: checkout.test.ts covers fractional discounts because rounding regressed.";
  expect(JSON.parse(briefingIntent({ authorIntent: stated })).authorIntent).toBe(stated);
  expect(briefingFingerprint(comparison, briefingIntent({ authorIntent: stated }))).not.toBe(briefingFingerprint(comparison, "{}"));
  const authorOnly = briefingIntent({ authorIntent: "x".repeat(30000) });
  expect(authorOnly.length).toBe(24000);
  expect(JSON.parse(authorOnly).authorIntent).toBe("x".repeat(24000 - '{"authorIntent":""}'.length));
});

test("saved intent keeps the original serialization and fingerprint when it fits", () => {
  const acceptanceCriteria = [{ id: "criterion-1", text: "Keep the receipt" }];
  const intent = briefingIntent({
    pullRequest: { title: "Receipt", body: "Print it", linkedIssue: { title: "Copies", acceptanceCriteria } },
    reviewerTask: { body: "Check the receipt", acceptanceCriteria }, authorIntent: 'Keep "paper"\nreceipts',
  });
  expect(intent).toBe(String.raw`{"pullRequest":{"title":"Receipt","body":"Print it","linkedIssue":{"title":"Copies","acceptanceCriteria":[{"id":"criterion-1","text":"Keep the receipt"}]}},"reviewerTask":{"body":"Check the receipt","acceptanceCriteria":[{"id":"criterion-1","text":"Keep the receipt"}]},"authorIntent":"Keep \"paper\"\nreceipts"}`);
  expect(briefingFingerprint({ ...comparison, mergeBase: "a".repeat(40), sourceTree: "b".repeat(40), files: [] }, intent))
    .toBe("f3a23b190d5e252cae615ccf3d2c3524a1dc15bc600f8d2221b7198bbf37d457");
});

test("long reviewer tasks preserve the author statement and PR description", () => {
  const authorIntent = 'Keep "paper"\nreceipts', task = '🌱"\n'.repeat(7500), body = "p".repeat(9000);
  const intent = briefingIntent({ pullRequest: { title: "Receipt", body }, reviewerTask: { body: task }, authorIntent });
  expect(intent.length).toBeLessThanOrEqual(24000);
  const saved = JSON.parse(intent);
  expect(saved.authorIntent).toBe(authorIntent);
  expect(saved.pullRequest.body).toBe(body);
  expect(saved.reviewerTask.body.length).toBeGreaterThan(0);
  expect(saved.reviewerTask.body.length).toBeLessThan(task.length);
  expect(task.startsWith(saved.reviewerTask.body)).toBe(true);
});

test("an overflowing intent keeps whole Unicode characters at the PR body cap", () => {
  const prefix = "p".repeat(9999);
  const pullRequest = { title: "Receipts", body: prefix + "🌱" };
  const saved = JSON.parse(briefingIntent({ pullRequest, reviewerTask: { body: "t".repeat(20000) } }));
  expect(saved.pullRequest.body).toBe(prefix);
  expect(saved.reviewerTask.body.length).toBeGreaterThan(0);
  expect(briefingIntent({ pullRequest })).toBe(JSON.stringify({ pullRequest: { ...pullRequest, body: pullRequest.body.slice(0, 10000) } }));
});

test("intent retains complete acceptance criteria while shortening an oversized list", () => {
  const acceptanceCriteria = Array.from({ length: 20 }, (_, n) => ({ id: String(n), text: "x".repeat(4000) }));
  const intent = briefingIntent({ reviewerTask: { acceptanceCriteria }, authorIntent: "Keep receipts" });
  expect(intent.length).toBeLessThanOrEqual(24000);
  const saved = JSON.parse(intent);
  expect(saved.authorIntent).toBe("Keep receipts");
  expect(saved.reviewerTask.acceptanceCriteria).toEqual(acceptanceCriteria.slice(0, 5));
});

test("unused space after keeping whole criteria restores both bodies and the longest escaped issue prefix", () => {
  const criteria = Array.from({ length: 10 }, (_, i) => ({ id: `criterion-${i}`, text: "x".repeat(3000) }));
  const taskBody = "Check sort order for overdue invoices.";
  const prBody = "P".repeat(2000);
  const issueBody = '🌱"\n'.repeat(1000);
  const authorIntent = "Show overdue invoices first.";
  const intent = briefingIntent({
    pullRequest: { title: "Invoice order", body: prBody, linkedIssue: { title: "Sort invoices", body: issueBody, acceptanceCriteria: criteria } },
    reviewerTask: { body: taskBody }, authorIntent,
  });
  const saved = JSON.parse(intent);
  expect(saved.authorIntent).toBe(authorIntent);
  expect(saved.pullRequest.linkedIssue.acceptanceCriteria).toEqual(criteria.slice(0, 7));
  expect(saved.pullRequest.body).toBe(prBody);
  expect(saved.reviewerTask.body).toBe(taskBody);
  const retained = saved.pullRequest.linkedIssue.body;
  expect(retained.length).toBeGreaterThan(0);
  const points = Array.from(issueBody);
  const count = Array.from(retained).length;
  expect(retained).toBe(points.slice(0, count).join(""));
  expect(intent.length).toBeLessThanOrEqual(24000);
  saved.pullRequest.linkedIssue.body += points[count];
  expect(JSON.stringify(saved).length).toBeGreaterThan(24000);
});

test("a short PR title still fits beside a nearly full author statement", () => {
  const authorIntent = "A".repeat(23944);
  const intent = briefingIntent({
    pullRequest: { title: "R", linkedIssue: { title: "I" } },
    reviewerTask: { body: "T".repeat(500) }, authorIntent,
  });
  expect(JSON.parse(intent)).toEqual({ pullRequest: { title: "R" }, authorIntent });
});

test("overflow restores reviewer criteria before the PR description and reviewer text", () => {
  const large = Array.from({ length: 10 }, (_, i) => ({ id: String(i), text: "x".repeat(3000) }));
  const small = [{ id: "task", text: "t".repeat(500) }];
  const body = "p".repeat(4000);
  const intent = briefingIntent({
    pullRequest: { title: "Review", body, linkedIssue: { title: "Scope", acceptanceCriteria: large } },
    reviewerTask: { acceptanceCriteria: small, body: "Lower priority" }, authorIntent: "Order the list.",
  });
  const saved = JSON.parse(intent);
  expect(saved.pullRequest.linkedIssue.acceptanceCriteria).toEqual(large.slice(0, 7));
  expect(saved.reviewerTask.acceptanceCriteria).toEqual(small);
  expect(saved.pullRequest.body.length).toBeGreaterThan(0);
  expect(saved.pullRequest.body.length).toBeLessThan(body.length);
  expect(body.startsWith(saved.pullRequest.body)).toBe(true);
  expect(saved.reviewerTask.body).toBeUndefined();
  expect(intent.length).toBe(24000);
});

test("offline reader is inserted after bundled scripts containing HTML boundary strings", () => {
  const bundled = '<html><body><nav class="tabs"></nav><script>const template = "</body>";</script></body></html>';
  const exported = withBriefingExport(bundled, persisted.outline!.briefing!, comparison);
  expect(exported).toContain('<script>const template = "</body>";</script>');
  expect(exported.indexOf('id="export-briefing"')).toBeGreaterThan(exported.indexOf('</script>'));
  expect(exported.endsWith('</body></html>')).toBe(true);
});

test("Briefing questions persist frozen evidence and follow-ups keep it after regeneration without inheriting a stop", async () => {
  const saved = structuredClone(persisted);
  saved.bridgeToken = "briefing-test-bridge"; saved.bridgeSequence = 0;
  saved.messages = []; saved.selection = { adapterId: "attached", modelId: "current-session" };
  const stateFile = join(root, "conversation.json"); await savePersistedSession(stateFile, saved);
  const session = await ReviewSession.create(fixture.repository, undefined, { stateFile, resume: true, agentAdapters: [] });
  try {
    const request = { documentId: session.outline!.briefing!.id, items: [{ blockId: "components", elementId: "receipt" }] };
    const asking = session.ask("Why this boundary?", undefined, { stepId: null, briefingContext: request });
    const event = (await session.bridge!.eventsAfter(0, 1000)).find(e => e.type === "agent.prompt");
    if (!event || event.type !== "agent.prompt") throw new Error("Missing question prompt");
    expect(event.prompt).toContain("Frozen Briefing context");
    expect(event.prompt).toContain("selected passages, elements and saved evidence");
    expect(event.prompt).toContain("no current tour stop");
    expect(event.prompt).not.toContain("Current tour step:");
    await session.bridge!.respond(event.id, "The formatter owns presentation."); await session.bridge!.ack(event.id); await asking;
    const original = session.messages[0]!;
    expect(original.stepId).toBeUndefined(); expect(original.briefingContext?.items[0]?.evidence[0]?.quote).toContain("export function receipt");
    session.outline!.briefing = { ...session.outline!.briefing!, id: crypto.randomUUID(), title: "Regenerated" };
    session.currentStepIndex = 1;
    const followup = session.ask("And the arithmetic?", undefined, { threadId: original.id });
    const next = (await session.bridge!.eventsAfter(event.sequence, 1000)).find(e => e.type === "agent.prompt");
    if (!next || next.type !== "agent.prompt") throw new Error("Missing followup prompt");
    expect(next.prompt).toContain(original.briefingContext!.documentId); expect(next.prompt).not.toContain("Current tour step:");
    await session.bridge!.respond(next.id, "Arithmetic remains with the cart."); await session.bridge!.ack(next.id); await followup;
    expect((await loadPersistedSession(stateFile)).messages[0]!.briefingContext).toEqual(original.briefingContext);
    await expect(session.ask("Retarget", undefined, { threadId: original.id, briefingContext: request })).rejects.toThrow("original Briefing context");
    const md = exportReview(session, "markdown").content, html = exportReview(session, "html").content;
    expect(md).toContain("#briefing-evidence-receipt-body"); expect(md).toContain("Stated intent");
    expect(html).toContain('id="export-briefing-tab"'); expect(html).toContain("createBriefingReader"); expect(html).toContain("export function receipt");
  } finally { await session.dispose(); }
});

test("explicit regeneration replaces only the Briefing and keeps tour progress and review decisions", async () => {
  const saved = structuredClone(persisted);
  saved.bridgeToken = "briefing-regenerate-bridge"; saved.bridgeSequence = 0;
  saved.selection = { adapterId: "attached", modelId: "current-session" };
  const stateFile = join(root, "regenerate.json"); await savePersistedSession(stateFile, saved);
  const session = await ReviewSession.create(fixture.repository, undefined, { stateFile, resume: true, agentAdapters: [] });
  try {
    const oldId = session.outline!.briefing!.id, phases = structuredClone(session.outline!.phases), step = session.currentStepIndex;
    const reviewed = [...session.reviewedFiles], comments = structuredClone(session.comments);
    const sequence = session.outline!.briefing!.diagrams.find(diagram => diagram.family === "sequence")!;
    session.outline!.archifyArtifacts = [{ id: sequence.id, type: "sequence", ir: sequence.ir, html: "<html><head></head><body>renderer-only-payload</body></html>" } as import("../src/types.ts").ArchifyArtifact];
    const regeneration = session.regenerateBriefing();
    const event = (await session.bridge!.eventsAfter(0, 3000)).find(e => e.type === "agent.prompt");
    if (!event || event.type !== "agent.prompt") throw new Error("Missing regeneration prompt");
    expect(event.prompt).toContain("Return only the briefingProposal object itself");
    expect(event.prompt).not.toContain("renderer-only-payload");
    expect(event.prompt).toContain("exact element IDs");
    await session.bridge!.respond(event.id, JSON.stringify({ title: "Refined narrative", sections: [{ id: "summary", title: "What changes", blocks: [{ id: "text", kind: "prose", text: "A focused revision of the reading document.", basis: "observed" }] }] }));
    await session.bridge!.ack(event.id); await regeneration;
    expect(session.outline!.briefing!.id).not.toBe(oldId);
    expect(session.outline!.briefing!.title).toBe("Refined narrative");
    expect(session.outline!.phases).toEqual(phases);
    expect(session.currentStepIndex).toBe(step); expect([...session.reviewedFiles]).toEqual(reviewed); expect(session.comments).toEqual(comments);
  } finally { await session.dispose(); }
});

test("regeneration captures reviewed sequence repairs and diffs without rewriting the tour", async () => {
  const saved = structuredClone(persisted);
  saved.bridgeToken = "briefing-audit-bridge"; saved.bridgeSequence = 0;
  saved.selection = { adapterId: "attached", modelId: "current-session" };
  const stateFile = join(root, "audited-regenerate.json"); await savePersistedSession(stateFile, saved);
  const session = await ReviewSession.create(fixture.repository, undefined, { stateFile, resume: true, agentAdapters: [] });
  try {
    const originalFlows = structuredClone(session.outline!.flows);
    const flow = originalFlows[0]!;
    const label = "Format amount to two decimals";
    const repaired = { ...flow,
      mermaid: flow.mermaid.replace("  R-->>UI: formatted total", `  R->>R: ${label}\n  R-->>UI: formatted total`),
      messageSources: [
        ...flow.messageSources!.filter(source => source.message < 4),
        { ...flow.messageSources![2]!, message: 4, label },
        { ...flow.messageSources![2]!, message: 5 },
      ],
    };
    const proposal = { title: "Return a formatted receipt", sections: [{ id: "summary", title: "Calculate, then format", blocks: [
      { id: "intro", kind: "prose", text: "The formatter presents the returned amount with two decimal places.", basis: "observed" },
      { id: "sequence", kind: "diagram", diagramId: `sequence-${flow.id}` },
    ] }] };
    const regeneration = session.regenerateBriefing();
    const event = (await session.bridge!.eventsAfter(0, 3000)).find(e => e.type === "agent.prompt");
    if (!event || event.type !== "agent.prompt") throw new Error("Missing regeneration prompt");
    await session.bridge!.respond(event.id, JSON.stringify(proposal)); await session.bridge!.ack(event.id);
    const review = (await session.bridge!.eventsAfter(event.sequence, 3000)).find(e => e.type === "agent.prompt");
    if (!review || review.type !== "agent.prompt") throw new Error("Missing sequence review");
    expect(review.prompt).toContain("reviewing the causal completeness");
    await session.bridge!.respond(review.id, JSON.stringify({ decisions: [{ flowId: flow.id, disposition: "revised", reason: "receipt.ts:5 formats the amount before returning it.", flow: repaired }], briefingProposal: proposal }));
    await session.bridge!.ack(review.id);
    const linking = (await session.bridge!.eventsAfter(review.sequence, 3000)).find(e => e.type === "agent.prompt");
    if (!linking || linking.type !== "agent.prompt") throw new Error("Missing sequence source linking");
    expect(linking.prompt).toContain("attaching inspected source");
    const ids = JSON.parse(linking.prompt.match(/Requested element IDs: (\[[^\n]*\])/u)![1]!) as string[];
    expect(ids).toHaveLength(1);
    await session.bridge!.respond(linking.id, JSON.stringify({ decisions: ids.map(elementId => ({ elementId, status: "external", reason: "The checkout caller is outside this sample; its request implementation is not captured." })) }));
    await session.bridge!.ack(linking.id); await regeneration;
    const document = session.outline!.briefing!;
    const diagram = document.diagrams.find(d => d.id === `sequence-${flow.id}`)!;
    expect(diagram.ir.messages).toHaveLength(5);
    expect(diagram.elements[0]!.sourceReview?.status).toBe("external");
    const added = diagram.elements.find(element => element.label === label)!;
    const evidence = document.evidence.find(e => e.id === added.evidenceIds[0])!;
    expect(evidence.available).toBe(true);
    expect(evidence.diff?.available).toBe(true);
    expect(evidence.quote).toContain("amount.toFixed(2)");
    expect(session.outline!.flows).toEqual(originalFlows);
    expect((await loadPersistedSession(stateFile)).outline!.briefing!.diagrams.find(d => d.id === diagram.id)!.ir.messages).toHaveLength(5);
  } finally { await session.dispose(); }
});


test("sequence viewers reuse matching Archify artifacts and remain pinned when the tour changes", async () => {
  const document = structuredClone(persisted.outline!.briefing!);
  const diagram = document.diagrams.find(d => d.family === "sequence")!;
  document.diagrams = [diagram];
  const savedHtml = (): string | undefined => diagram.archifyHtml;
  delete diagram.archifyHtml;
  const artifact = { id: diagram.id, type: "sequence", ir: diagram.ir, html: "<html><head></head><body>saved viewer</body></html>" } as import("../src/types.ts").ArchifyArtifact;
  let renders = 0;
  const renderer = { async renderSnapshot() { renders++; return { ...artifact, html: "replacement viewer" }; } };
  await captureBriefingDiagrams(document, [artifact], renderer);
  expect(renders).toBe(0);
  expect(savedHtml()).toBe(artifact.html);
  const changed = { ...artifact, html: "new tour", ir: { ...artifact.ir, title: "Different diagram" } };
  await captureBriefingDiagrams(document, [changed], renderer);
  expect(savedHtml()).toBe(artifact.html);
  delete diagram.archifyHtml;
  await captureBriefingDiagrams(document, [changed], renderer);
  expect(renders).toBe(1);
  expect(savedHtml()).toBe("replacement viewer");
  delete diagram.archifyHtml;
  await captureBriefingDiagrams(document, [changed], { async renderSnapshot() { throw new Error("renderer unavailable"); } });
  expect(savedHtml()).toBeUndefined();
  expect(diagram.elements).toEqual(persisted.outline!.briefing!.diagrams.find(d => d.id === diagram.id)!.elements);
});

test("every Archify family captures its native viewer without mutating source IR", async () => {
  const document = structuredClone(persisted.outline!.briefing!);
  const original = structuredClone(document.diagrams);
  const types: string[] = [];
  for (const diagram of document.diagrams) delete diagram.archifyHtml;
  await captureBriefingDiagrams(document, [], { async renderSnapshot(id, title, type, ir) {
    types.push(type);
    return { id, title, type, ir: { ...ir, layoutMarker: true } as import("../src/types.ts").ArchifyArtifact["ir"], html: `<html><head></head><body>${type}</body></html>`, evidence: [], affectedFiles: [], view: "single", validationReceipt: "fixture", renderedAt: new Date().toISOString() };
  } });
  expect(types.sort()).toEqual(["architecture", "architecture", "architecture", "dataflow", "lifecycle", "sequence"]);
  expect(document.diagrams.find(d => d.family === "call-flow")?.archifyHtml).toBeUndefined();
  for (const diagram of document.diagrams.filter(d => d.family !== "call-flow")) {
    expect(diagram.elements).toEqual(original.find(d => d.id === diagram.id)!.elements);
    expect(briefingDiagramHtml(diagram)).toContain("connect-src 'none'");
    expect(briefingDiagramHtml(diagram)).toContain("diffcompass-briefing-diagram-select");
    expect(briefingDiagramHtml(diagram)).toContain("<style data-diffcompass-briefing-details>.focus-chip{display:none!important}</style>");
  }
  expect(validBriefingDocument(document)).toBe(true);
  document.diagrams[0]!.nodeRoles = { invented: { type: "Made up", evidence: "bad" } } as any;
  expect(validBriefingDocument(document)).toBe(false);
});

test("Briefing diagram routes serve pinned viewers separately from snapshots and reject retired documents", async () => {
  const session = await ReviewSession.create(fixture.repository, undefined, { resume: true, stateFile: fixture.stateFile, agentAdapters: [] });
  try {
    const document = session.outline!.briefing!;
    for (const diagram of document.diagrams.filter(d => d.family !== "call-flow")) {
      diagram.archifyHtml = "<html><head></head><body>saved viewer</body></html>";
      const handler = createRequestHandler(session);
      const url = `http://localhost/briefing-diagram/${document.id}/${diagram.id}`;
      const response = await handler(new Request(url));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-security-policy")).toContain("connect-src 'none'");
      expect(await response.text()).toContain("saved viewer");
      expect(session.snapshot().outline!.briefing!.diagrams.find(d => d.id === diagram.id)!.archifyHtml).toBeUndefined();
      expect((await handler(new Request(url, { method: "HEAD" }))).status).toBe(200);
      const retired = await handler(new Request(url.replace(document.id, "retired")));
      expect(retired.status).toBe(404);
      expect(briefingDiagramHtml(diagram)).toContain(diagram.family === "sequence" ? 'data-sequence-external-inspector' : 'data-diffcompass-briefing-inspector');
    }
  } finally { await session.dispose(); }
});
