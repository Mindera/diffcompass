import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { ReviewError } from "./errors.ts";
import { importReviewScreenshots } from "./screenshots.ts";
import type { ReviewScreenshot } from "./types.ts";
import { enumValue, requiredString } from "./validation.ts";

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ReviewError("Expected a visual review object.");
  return value as Record<string, unknown>;
}

function list(value: unknown, max = 20): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new ReviewError(`Expected a list of up to ${max} entries.`);
  return value;
}

function regions(value: unknown) {
  return list(value ?? [], 12).map(visualRegion);
}

function timing(data: Record<string, unknown>) {
  return data.timeMs === undefined ? {} : { timeMs:boundedInteger(data.timeMs, "Timestamp", 0, Number.MAX_SAFE_INTEGER) };
}

function observation(item: unknown) {
  if (typeof item === "string") return requiredString(item, "observation", 1000);
  const data = object(item);
  return { ...timing(data), text: requiredString(data.text, "observation", 1000), regions: regions(data.regions) };
}

function evidence(data: Record<string, unknown>) {
  return {
    source: requiredString(data.source, "source", 500),
    ...(data.comparisonNote === undefined ? {} : { comparisonNote:requiredString(data.comparisonNote, "comparison note", 250) }),
    decisions: list(data.decisions ?? []).map(observation),
    unverified: list(data.unverified ?? []).map(observation),
    checks: list(data.checks ?? []).map(value => {
      const check = object(value);
      return {
        ...timing(check), regions: regions(check.regions),
        name: requiredString(check.name, "check name", 500),
        status: enumValue(check.status, "check status", ["passed", "failed", "inconclusive", "unverified"]),
        origin: requiredString(check.origin, "check origin", 500),
        evidence: requiredString(check.evidence, "check evidence", 1000),
      };
    }),
  };
}

function visualRegion(value: unknown) {
  const region = object(value);
  const { x, y, width, height } = region;
  if (typeof x !== "number" || typeof y !== "number" || typeof width !== "number" || typeof height !== "number" ||
      ![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 ||
      x + width > 1.000001 || y + height > 1.000001) throw new ReviewError("Mark a region inside the result.");
  return { x, y, width, height };
}

function annotation(input: Record<string, unknown>, result: ReturnType<typeof evidence>, recording = false) {
  const start = timing(input);
  const endTimeMs = input.endTimeMs === undefined ? undefined
    : boundedInteger(input.endTimeMs, "Range end", 1, Number.MAX_SAFE_INTEGER);
  if (endTimeMs !== undefined && (start.timeMs === undefined || endTimeMs <= start.timeMs)) {
    throw new ReviewError("The range must end after its start.");
  }
  const time = { ...start, endTimeMs };
  if (recording !== (time.timeMs !== undefined)) throw new ReviewError("Supply a timestamp only for recording feedback.");
  const note = requiredString(input.note, "note", 4000);
  if (input.target === undefined) {
    if (input.regions === undefined) return { ...time, regions:undefined, region: visualRegion(input.region), note };
    const areas = regions(input.regions);
    if (!areas.length && !recording) throw new ReviewError("Select at least one area.");
    return { ...time, note, region: areas[0], regions: areas };
  }
  const target = object(input.target);
  const field = enumValue(target.field, "field", ["decisions", "unverified", "checks"]);
  const index = target.index;
  if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) throw new ReviewError("Invalid evidence index.");
  const item = result[field][index];
  if (!item || typeof item === "string" || !item.regions?.length) throw new ReviewError("No marked evidence on this capture.");
  const extra = regions(input.extraRegions);
  // Resolve attached boxes against the original capture, even after individual removals.
  const indices = target.indices === undefined ? undefined : list(target.indices, 12).map(i => {
    if (typeof i !== "number" || !Number.isInteger(i) || i < 0 || i >= item.regions.length) {
      throw new ReviewError("Invalid selection index.");
    }
    return i;
  });
  if (indices && (!indices.length || new Set(indices).size !== indices.length)) throw new ReviewError("Invalid selection indices.");
  const linked = indices ? indices.map(i => item.regions[i]) : item.regions;
  const areas = [...linked, ...extra];
  if (areas.length > 12) throw new ReviewError("Select up to 12 areas.");
  if (recording && item.timeMs !== undefined && item.timeMs !== time.timeMs) throw new ReviewError("Use the timestamp of this decision.");
  return { ...time, note, target: { field, index, ...(indices ? { indices } : {}) }, context: "name" in item ? item.name : item.text,
    region: areas[0], regions: areas, ...(extra.length ? { extraRegions: extra } : {}) };
}

export function visualCorrection(input: Record<string, unknown>, result: ReturnType<typeof evidence>, recording = false) {
  const first = annotation(input, result, recording);
  if (input.additional === undefined) return { ...first, additional:undefined };
  if (!recording) throw new ReviewError("Multiple notes require a recording.");
  const additional = list(input.additional, 11).map(value => annotation(object(value), result, true));
  return { ...first, additional };
}

function boundedInteger(value: unknown, name: string, min: number, max: number) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new ReviewError(`${name} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

export function visualProfile(value: unknown) {
  const data = object(value);
  const width = boundedInteger(data.width, "Width", 1, 16384);
  const height = boundedInteger(data.height, "Height", 1, 16384);
  const orientation = width === height ? "Square" : width > height ? "Landscape" : "Portrait";
  return {
    device: requiredString(data.device, "device", 80),
    width, height, orientation,
    textScale: boundedInteger(data.textScale, "Text scale", 25, 500),
    appearance: enumValue(data.appearance, "appearance", ["Light", "Dark"]),
  };
}

type Profile = ReturnType<typeof visualProfile>;

function profileLabel(p: Profile) {
  return `${p.width} × ${p.height} · ${p.orientation} · ${p.textScale}% · ${p.appearance}`;
}

export function captureRequest(input: Record<string, unknown>, review: VisualReview, screenshots: ReviewScreenshot[]) {
  const base = review.cases.find(item => item.id === input.baseId);
  if (!base) throw new ReviewError("Choose a captured case as the starting point.");
  const profile = visualProfile(input.profile);
  const platform = requiredString(input.platform, "platform", 100);
  const steps = requiredString(input.steps, "steps", 1000);
  const configuration = profileLabel(profile);
  const isVideo = (id: string) => {
    const reference = review.cases.find(c => c.id === id)?.reference;
    return screenshots.some(s => s.id === reference && s.mimeType === "video/mp4");
  };
  const duplicate = [...review.cases, ...(review.requests ?? [])].find(item =>
    isVideo("baseId" in item ? item.baseId : item.id) === isVideo(base.id) &&
    item.id !== input.retryId && item.platform.toLowerCase() === platform.toLowerCase() && item.steps === steps &&
    item.configuration === configuration && (!item.profile || item.profile.device === profile.device));
  if (duplicate) throw new ReviewError("This configuration and state are already in the review.");
  return { id: crypto.randomUUID(), baseId:base.id, platform, profile, configuration, steps };
}

export interface CaptureRequest {
  id: string;
  baseId: string;
  platform: string;
  profile: Profile;
  configuration: string;
  steps: string;
  unavailable?: string;
}

export function reservedImages(review: VisualReview) {
  return review.cases.filter(c => c.results.at(-1)?.correction).length +
    2 * (review.requests ?? []).filter(r => !r.unavailable).length;
}

export async function importCaptureReply(message: string, request: CaptureRequest, stateFile: string, existing: ReviewScreenshot[], recording: boolean) {
  let input;
  try { input = object(JSON.parse(message)); }
  catch { throw new ReviewError("Reply with JSON containing a capture pair or an unavailable reason."); }
  if (input.unavailable !== undefined) return { unavailable:requiredString(input.unavailable, "unavailable", 1000) };
  const paths = ["reference", "result"].map(key => requiredString(input[key], key, 4096));
  if (!paths.every(path => isAbsolute(path)) || paths[0] === paths[1]) throw new ReviewError("Provide separate absolute reference and result paths.");
  const referenceSource = requiredString(input.referenceSource, "referenceSource", 500);
  const details = evidence(input);
  const screenshots = (await importReviewScreenshots(paths, stateFile, existing, true, recording)).slice(-2);
  const { id, platform, configuration, profile, steps } = request;
  const item: VisualCase = { id, platform, configuration, profile, steps, referenceSource, reference:screenshots[0].id,
    results:[{ ...details, image:screenshots[1].id }] };
  return { item, screenshots };
}

function configuration(data: Record<string, unknown>) {
  const profile = data.profile === undefined ? undefined : visualProfile(data.profile);
  return {
    id: requiredString(data.id, "case id", 100),
    platform: requiredString(data.platform, "platform", 100),
    ...(profile ? { profile } : {}),
    configuration: profile ? profileLabel(profile) : requiredString(data.configuration, "configuration", 250),
    steps: requiredString(data.steps, "steps", 1000),
    referenceSource: requiredString(data.referenceSource, "referenceSource", 500),
  };
}

export type VisualResult = ReturnType<typeof evidence> & {
  image: string;
  correction?: ReturnType<typeof visualCorrection> & { eventId: string };
};
export type VisualCase = ReturnType<typeof configuration> & { reference: string; results: VisualResult[] };
export interface VisualReview { title: string; cases: VisualCase[]; requests?: CaptureRequest[] }

export function validVisualReview(review: VisualReview | undefined, screenshots: ReviewScreenshot[] = []) {
  try {
    if (!review || !Array.isArray(review.cases) || review.cases.length > 20) return false;
    requiredString(review.title, "title", 500);
    const images = new Set(screenshots.map(s => s.id));
    if (!review.cases.length || new Set(review.cases.map(c => c.id)).size !== review.cases.length) return false;
    const ids = new Set(review.cases.map(item => item.id));
    if (review.requests !== undefined) {
      if (!Array.isArray(review.requests) || review.requests.length + review.cases.length > 20) return false;
      for (const request of review.requests) {
        if (ids.has(request.id) || !review.cases.some(item => item.id === request.baseId)) return false;
        ids.add(requiredString(request.id, "id", 100));
        requiredString(request.platform, "platform", 100);
        requiredString(request.steps, "steps", 1000);
        if (profileLabel(visualProfile(request.profile)) !== request.configuration) return false;
        if (request.unavailable !== undefined) requiredString(request.unavailable, "unavailable", 1000);
      }
    }
    const videos = new Set(screenshots.filter(s => s.mimeType === "video/mp4").map(s => s.id));
    for (const item of review.cases) {
      if (configuration(item).configuration !== item.configuration) return false;
      if (!images.delete(item.reference) || !Array.isArray(item.results) || !item.results.length) return false;
      for (const result of item.results) {
        evidence(result);
        if (videos.has(item.reference) !== videos.has(result.image) || !images.delete(result.image)) return false;
        if (result.correction) {
          const validated = visualCorrection(result.correction, result, videos.has(result.image));
          if (JSON.stringify(validated.regions) !== JSON.stringify(result.correction.regions)) return false;
          if (validated.additional?.some((entry,i) =>
            JSON.stringify(entry.regions) !== JSON.stringify(result.correction?.additional?.[i].regions))) return false;
          requiredString(result.correction.eventId, "event id", 128);
        } else if (result !== item.results.at(-1)) return false;
      }
    }
    return !images.size;
  } catch { return false; }
}

export async function loadVisualReview(file: string | undefined, media: string[], stateFile: string, intent?: string) {
  if (file ? media.length : media.length !== 2) throw new ReviewError("Supply --visual-file PATH or two --media files (reference, result).");
  const input = file ? object(JSON.parse(await readFile(file, "utf8"))) : {
    title: intent?.slice(0, 500) || "Compare captures",
    cases: [{ id: "main", platform: "Unspecified", configuration: "Default", steps: "Not supplied",
      reference: media[0], result: media[1], referenceSource: "Provided reference", source: "Provided result",
      unverified: ["Capture settings and interaction behaviour were not supplied."] }],
  };
  const title = requiredString(input.title, "title", 500);
  const paths: string[] = [];
  const cases = list(input.cases).map(value => {
    const item = object(value);
    for (const key of ["reference", "result"]) paths.push(resolve(file ? dirname(file) : ".", requiredString(item[key], key, 4096)));
    return { ...configuration(item), reference: "", results: [{ ...evidence(item), image: "" }] };
  });
  if (!cases.length || new Set(cases.map(c => c.id)).size !== cases.length) throw new ReviewError("Provide at least one case with unique IDs.");
  const screenshots = await importReviewScreenshots(paths, stateFile, [], true);
  cases.forEach((item, i) => {
    item.reference = screenshots[i * 2].id;
    item.results[0].image = screenshots[i * 2 + 1].id;
  });
  return { review: { title, cases }, screenshots };
}

export async function importVisualReply(message: string, stateFile: string, existing: ReviewScreenshot[], recording: boolean) {
  let input;
  try { input = object(JSON.parse(message)); }
  catch { throw new ReviewError("Reply with JSON containing result, source and updated evidence."); }
  const path = requiredString(input.result, "result", 4096);
  if (!isAbsolute(path)) throw new ReviewError("Provide an absolute result media path.");
  const details = evidence(input);
  const screenshot = (await importReviewScreenshots([path], stateFile, existing, true, recording)).at(-1)!;
  return { screenshot, result: { ...details, image: screenshot.id } };
}
