import type { BriefingEvidence, NarrativeBlock } from "./briefing.ts";
import type { DiffRow } from "./types.ts";
// @ts-expect-error Bun embeds the shared browser reader.
import reader from "../public/briefing.js" with { type: "text" };

type Citation = { block: Extract<NarrativeBlock, { kind: "source" }>; e: BriefingEvidence };
type OtherBlock = { kind: "block"; block: NarrativeBlock; e?: BriefingEvidence };
type Revisit = { kind: "revisit"; citation: Citation; target: string };
type Passage = OtherBlock | Revisit
  | { kind: "excerpt"; citations: Citation[] }
  | { kind: "comparison"; before: Citation; after: Citation };

/** Keep these two functions self-contained. The browser and Markdown export use the same comparison. */
export function briefingPassages(blocks: NarrativeBlock[], evidence: Map<string, BriefingEvidence>, firstCitations: Map<string, string>): Passage[] {
  const items = blocks.map((block): OtherBlock | Revisit | { kind: "citation"; citation: Citation } => {
    if (block.kind !== "source") return { kind: "block", block };
    const e = evidence.get(block.evidenceId);
    if (!e?.available) return { kind: "block", block, e };
    const citation = { block, e };
    const key = JSON.stringify([e.kind, e.path, e.side, e.blob, e.startLine, e.endLine]);
    const target = firstCitations.get(key);
    if (target) return { kind: "revisit", citation, target };
    firstCitations.set(key, block.id);
    return { kind: "citation", citation };
  });
  const passages: Passage[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind !== "citation") { passages.push(item); continue; }
    const { citation } = item;
    const next = items[i + 1], following = items[i + 2];
    // Also accept older, before-first briefings. In an ambiguous run, give the
    // new-then-old order used by the authoring prompt priority.
    const nextHasCounterpart = following?.kind === "citation" && following.citation.e.kind === citation.e.kind && following.citation.e.side === "old";
    if (next?.kind === "citation" && next.citation.e.kind === citation.e.kind &&
        citation.e.side !== next.citation.e.side && (citation.e.side === "new" || !nextHasCounterpart)) {
      const [before, after] = citation.e.side === "old" ? [citation, next.citation] : [next.citation, citation];
      passages.push({ kind: "comparison", before, after });
      i++;
      continue;
    }
    const previous = passages.at(-1);
    const source = previous?.kind === "excerpt" ? previous.citations[0].e : undefined;
    if (previous?.kind === "excerpt" && source?.kind === citation.e.kind && source.path === citation.e.path && source.side === citation.e.side && source.blob === citation.e.blob) {
      previous.citations.push(citation);
    } else passages.push({ kind: "excerpt", citations: [citation] });
  }
  return passages;
}

/** Align exact lines only within the two verified quotes (at most 30 lines each).
 * Line numbers always refer to the respective captured file, including across files. */
export function compareBriefingExcerpts(before: Pick<BriefingEvidence, "quote" | "startLine">, after: Pick<BriefingEvidence, "quote" | "startLine">): DiffRow[] {
  const oldLines = before.quote.split("\n"), newLines = after.quote.split("\n");
  const matches = Array.from({ length: oldLines.length + 1 }, () => new Uint16Array(newLines.length + 1));
  for (let i = oldLines.length - 1; i >= 0; i--) {
    for (let j = newLines.length - 1; j >= 0; j--) {
      matches[i][j] = oldLines[i] === newLines[j]
        ? 1 + matches[i + 1][j + 1] : Math.max(matches[i + 1][j], matches[i][j + 1]);
    }
  }
  const rows: DiffRow[] = [];
  let i = 0, j = 0;
  while (i < oldLines.length || j < newLines.length) {
    if (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) {
      rows.push({ kind: "context", content: oldLines[i], oldLine: before.startLine + i, newLine: after.startLine + j });
      i++; j++;
    } else if (i < oldLines.length && (j === newLines.length || matches[i + 1][j] >= matches[i][j + 1])) {
      rows.push({ kind: "deletion", content: oldLines[i], oldLine: before.startLine + i, newLine: null });
      i++;
    } else {
      rows.push({ kind: "addition", content: newLines[j], oldLine: null, newLine: after.startLine + j });
      j++;
    }
  }
  return rows;
}

export const briefingReaderScript = `const briefingPassages = ${briefingPassages.toString()};\nconst compareBriefingExcerpts = ${compareBriefingExcerpts.toString()};\n${reader}`;
