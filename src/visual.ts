import { open, readFile, stat, unlink } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { ReviewError } from "./errors.ts";
import { screenshotAssetPath, importReviewScreenshots, MAX_VISUAL_BYTES, mediaBytes, mediaLimit } from "./screenshots.ts";
import type { ReviewScreenshot } from "./types.ts";
import { enumValue, requiredString } from "./validation.ts";

export const motionSettingGuidance = "For each MP4 pair, use the same motion setting on both sides. Include reducedMotion:true when reduced motion is enabled or reducedMotion:false for standard motion. Preserve that setting for replacement results.";
export const visualMotionGuidance = motionSettingGuidance + " For changes involving motion, proactively include synchronized before/after MP4 pairs for each distinct interaction alongside screenshots. Capture from before the gesture through settling. If the review is already open, use bridge update-case with caseId, current image ID, recording:true, steps, absolute reference and result MP4 paths, referenceSource, source and checks. Report missing motion evidence explicitly.";

export const visualDimensionGuidance = "Write self-contained comparison notes in plain language. Name the state, what the reference and result show, what to inspect and what cannot be verified. Say which design is missing and what was used instead. Always call the two sides Reference and Result in reviewer-facing text. Never use frame, picture, left or right as names for the sides. Reserve frame for video timing. Check actual pixel width and height against the reference. Match the intended viewport and export scale by rendering again. Never stretch, resample, pad or trim to force a match. If unavoidable, explain both sizes and the limitation in comparisonNote. Reviewers can align mismatched captures for inspection only.";

export const visualRegionGuidance = "For every visible decision use {text, regions:[{x,y,width,height}]} so hovering highlights the result. Measure fresh bounds from the top left of this result as fractions of its width and height. Mark each affected control separately (up to 12 rectangles per entry). Add timeMs for timed decisions. Use plain text for choices without a visible target.";

export function unlinkedDecisionCases(review: VisualReview) {
  return review.cases.filter(item => {
    const decisions = item.results.at(-1)!.decisions;
    return decisions.length && !decisions.some(d => typeof d !== "string" && d.regions.length);
  });
}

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
    ...(data.comparisonNote === undefined ? {} : { comparisonNote:requiredString(data.comparisonNote, "comparison note", 600) }),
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
  if (input.target === undefined && input.targets === undefined) {
    if (input.regions === undefined) return { ...time, regions:undefined, region: visualRegion(input.region), note };
    const areas = regions(input.regions);
    if (!areas.length && !recording) throw new ReviewError("Select at least one area.");
    return { ...time, note, region: areas[0], regions: areas };
  }
  const values = input.targets === undefined ? [input.target] : list(input.targets, 12);
  if (!values.length || (input.target !== undefined && input.targets !== undefined)) throw new ReviewError("Invalid evidence selection.");
  const linked = values.map(value => resolveTarget(value, result, recording, time.timeMs));
  const targets = linked.map(entry => entry.target);
  if (new Set(targets.map(t => t.field + ":" + t.index)).size !== targets.length) throw new ReviewError("Duplicate evidence selection.");
  const extra = regions(input.extraRegions);
  const areas = [...linked.flatMap(entry => entry.regions), ...extra];
  if (areas.length > 12) throw new ReviewError("Select up to 12 areas.");
  return { ...time, note, ...(targets.length === 1 ? {target:targets[0]} : {targets}),
    context:linked.map(entry => entry.context).join("\n"), region:areas[0], regions:areas,
    ...(extra.length ? { extraRegions: extra } : {}) };
}

function resolveTarget(value: unknown, result: ReturnType<typeof evidence>, recording: boolean, timeMs?: number) {
  const target = object(value);
  const field = enumValue(target.field, "field", ["decisions", "unverified", "checks"]);
  const index = target.index;
  if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) throw new ReviewError("Invalid evidence index.");
  const item = result[field][index];
  if (!item || typeof item === "string" || !item.regions?.length) throw new ReviewError("No marked evidence on this capture.");
  // Resolve attached boxes against the original capture, even after individual removals.
  const indices = target.indices === undefined ? undefined : list(target.indices, 12).map(i => {
    if (typeof i !== "number" || !Number.isInteger(i) || i < 0 || i >= item.regions.length) {
      throw new ReviewError("Invalid selection index.");
    }
    return i;
  });
  if (indices && (!indices.length || new Set(indices).size !== indices.length)) throw new ReviewError("Invalid selection indices.");
  const linked = indices ? indices.map(i => item.regions[i]) : item.regions;
  if (recording && item.timeMs !== undefined && item.timeMs !== timeMs) throw new ReviewError("Use the timestamp of this decision.");
  return {target:{ field, index, ...(indices ? { indices } : {}) }, context:"name" in item ? item.name : item.text, regions:linked };
}

export function visualCorrection(input: Record<string, unknown>, result: ReturnType<typeof evidence>, recording = false) {
  if (input.scope === "case") {
    if (["region","target","targets","extraRegions","timeMs","endTimeMs","additional"].some(key => input[key] !== undefined)
        || regions(input.regions).length) throw new ReviewError("Case feedback cannot include areas or timestamps.");
    return { scope:"case" as const, note:requiredString(input.note,"note",4000), regions:[], additional:undefined };
  }
  if (input.scope !== undefined) throw new ReviewError("Unknown correction scope.");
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
  if (input.recording === true) {
    const videos = new Set(screenshots.filter(s => s.mimeType === "video/mp4").map(s => s.id));
    if (videos.has(base.reference)) throw new ReviewError("Choose a screenshot for a paired recording.");
    const peers = review.cases.filter(c => c.state === base.state && c.platform === base.platform &&
      c.configuration === base.configuration && c.profile?.device === base.profile?.device);
    if (peers.some(c => c.recordingFor === base.id) ||
        (peers.length === 2 && peers.some(c => !c.recordingFor && videos.has(c.reference))) ||
        review.requests?.some(r => r.recording && r.baseId === base.id && r.id !== input.retryId)) {
      throw new ReviewError("This case already has a recording or recording request.");
    }
    return {id:crypto.randomUUID(),baseId:base.id,recording:true as const,state:base.state,
      platform:base.platform,profile:base.profile,configuration:base.configuration,steps:requiredString(input.steps,"steps",1000)};
  }
  const profile = visualProfile(input.profile);
  const platform = requiredString(input.platform, "platform", 100);
  const steps = requiredString(input.steps, "steps", 1000);
  const configuration = profileLabel(profile);
  const videos = new Set(screenshots.filter(s => s.mimeType === "video/mp4").map(s => s.id));
  const videoCases = new Set(review.cases.filter(c => videos.has(c.reference)).map(c => c.id));
  const state = input.state === undefined ? base.state : stateLabel(input.state === "" ? undefined : input.state);
  const duplicate = [...review.cases, ...(review.requests ?? [])].find(item =>
    ("baseId" in item ? item.recording || videoCases.has(item.baseId) : videoCases.has(item.id)) === videoCases.has(base.id) && item.state === state &&
    item.id !== input.retryId && item.platform.toLowerCase() === platform.toLowerCase() && item.steps === steps &&
    item.configuration === configuration && (!item.profile || item.profile.device === profile.device));
  if (duplicate) throw new ReviewError("This configuration and state are already in the review.");
  return { id: crypto.randomUUID(), baseId:base.id, platform, profile, configuration, steps, state };
}

export interface CaptureRequest {
  id: string;
  baseId: string;
  state?: string;
  platform: string;
  profile?: Profile;
  recording?: true;
  configuration: string;
  steps: string;
  unavailable?: string;
}

// Reserve the largest possible response for each outstanding request so that
// one reply cannot consume the space needed by another already in flight.
export function reservedBytes(review: VisualReview, screenshots: ReviewScreenshot[], extra?: { id:string; count:number; recording?:boolean }) {
  const videos = new Set(screenshots.filter(s => s.mimeType === "video/mp4").map(s => s.id));
  const limits = new Map(review.cases.map(item => [item.id, mediaLimit(videos.has(item.reference))]));
  let reserved = extra ? (extra.recording ? mediaLimit(true) : limits.get(extra.id)!) * extra.count : 0;
  for (const item of review.cases) {
    const pending = item.results.at(-1)?.correction;
    if (pending && !pending.questionOnly) reserved += limits.get(item.id)!;
  }
  for (const request of review.requests ?? []) if (!request.unavailable) reserved += 2 * (request.recording ? mediaLimit(true) : limits.get(request.baseId)!);
  return reserved;
}

function stateLabel(value: unknown) {
  return value === undefined ? undefined : requiredString(value, "state", 160);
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
  const setting = motionSetting(input);
  const screenshots = (await importReviewScreenshots(paths, stateFile, existing, true, recording)).slice(-2);
  const { id, platform, configuration, profile, steps } = request;
  const item: VisualCase = { id, ...setting, ...(request.recording ? {recordingFor:request.baseId} : {}), state:request.state, platform, configuration, profile, steps, referenceSource, reference:screenshots[0].id,
    results:[{ ...details, image:screenshots[1].id }] };
  return { item, screenshots };
}

function motionSetting(data: Record<string, unknown>) {
  if (data.reducedMotion === undefined) return {};
  if (typeof data.reducedMotion !== "boolean") throw new ReviewError("reducedMotion must be a boolean.");
  return { reducedMotion:data.reducedMotion };
}

function configuration(data: Record<string, unknown>) {
  const profile = data.profile === undefined ? undefined : visualProfile(data.profile);
  return {
    ...motionSetting(data),
    id: requiredString(data.id, "case id", 100),
    state: stateLabel(data.state),
    platform: requiredString(data.platform, "platform", 100),
    ...(profile ? { profile } : {}),
    configuration: profile ? profileLabel(profile) : requiredString(data.configuration, "configuration", 250),
    steps: requiredString(data.steps, "steps", 1000),
    referenceSource: requiredString(data.referenceSource, "referenceSource", 500),
  };
}

function comparisonSettings(value: unknown) {
  const data = object(value);
  const mode = enumValue(data.mode,"comparison mode",["overlay","difference"]);
  const width = boundedInteger(data.width,"reference width",1,1000000);
  const height = boundedInteger(data.height,"reference height",1,1000000);
  const cropX = boundedInteger(data.cropX,"crop left",0,width-1);
  const cropY = boundedInteger(data.cropY,"crop top",0,height-1);
  const cropWidth = boundedInteger(data.cropWidth,"crop width",1,width-cropX);
  const cropHeight = boundedInteger(data.cropHeight,"crop height",1,height-cropY);
  function numeric(key:string,min:number,max:number) {
    const n = data[key];
    if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max) throw new ReviewError("Invalid comparison " + key);
    return n;
  }
  const settings = {mode,width,height,cropX,cropY,cropWidth,cropHeight,
    offsetX:numeric("offsetX",-1e6,1e6),offsetY:numeric("offsetY",-1e6,1e6),
    resultScale:numeric("resultScale",1,1000),angle:numeric("angle",-360,360),
    opacity:numeric("opacity",0,100),zoom:numeric("zoom",0,4)};
  if (mode === "overlay") return settings;
  const compared = boundedInteger(data.compared,"compared pixels",0,cropWidth*cropHeight);
  const changed = boundedInteger(data.changed,"changed pixels",0,compared);
  return {...settings,changed,compared,percent:compared ? 100*changed/compared : null};
}

type ComparisonSnapshot = ReturnType<typeof comparisonSettings> & { image:string };

export async function saveComparison(value: unknown, file:string, available:number) {
  const settings = comparisonSettings(value);
  const encoded = requiredString(object(value).png,"comparison PNG",12*1024*1024);
  const bytes = Buffer.from(encoded,"base64");
  if (bytes.length < 45 || bytes.subarray(0,16).toString("hex") !== "89504e470d0a1a0a0000000d49484452" ||
      bytes.subarray(-12).toString("hex") !== "0000000049454e44ae426082" ||
      !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20) || bytes.readUInt32BE(16)>2400 || bytes.readUInt32BE(20)>2400) {
    throw new ReviewError("Invalid comparison preview.");
  }
  if (bytes.length > available) throw new ReviewError("Insufficient review storage for comparison preview.");
  const id = crypto.randomUUID();
  const shot: ReviewScreenshot = {id,name:settings.mode+".png",mimeType:"image/png",fileName:id+".png",size:bytes.length};
  const path = screenshotAssetPath(file,shot);
  const handle = await open(path,"wx",0o600);
  try { await handle.writeFile(bytes); }
  catch (error) { await unlink(path).catch(()=>undefined); throw error; }
  finally { await handle.close(); }
  return {shot,comparison:{...settings,image:id}};
}

type CaseFeedback = ReturnType<typeof visualCorrection> & {
  questionOnly?: true;
  eventId: string;
  comparison?:ComparisonSnapshot;
  conversation?: Array<{comparison?:ComparisonSnapshot;id:string; question?:string; answer?:string; followUp?:string}>;
};

export type VisualResult = ReturnType<typeof evidence> & {
  image: string;
  proactive?: true;
  relatedTo?: string;
  accepted?: true;
  correction?: CaseFeedback;
  answers?: (CaseFeedback & {reply:string})[];
};
export type VisualCase = ReturnType<typeof configuration> & { reference: string; recordingFor?:string; stale?:string; results: VisualResult[] };
export interface VisualReview {
  title: string;
  cases: VisualCase[];
  requests?: CaptureRequest[];
  messages?: { id:string; note:string; reply?:string }[];
}

export function correctionOrigin(review:VisualReview, eventId:string) {
  for (const item of review.cases) {
    const index = item.results.findIndex(result => result.correction?.eventId === eventId);
    if (index >= 0 && index + 1 < item.results.length) return {item,index};
  }
}

// Validate saved terminal events from earlier visual reviews that supported final feedback.
export function pendingVisualFeedback(review: VisualReview) {
  return {
    title:review.title,
    corrections:review.cases.flatMap(item => {
      const result = item.results.at(-1)!;
      if (!result.correction) return [];
      const {id,state,platform,configuration,steps,reference} = item;
      return [{id,state,platform,configuration,steps,reference,image:result.image,correction:result.correction}];
    }),
    messages:(review.messages ?? []).filter(entry => !entry.reply),
    requests:(review.requests ?? []).filter(request => !request.unavailable),
  };
}
export type VisualFeedback = ReturnType<typeof pendingVisualFeedback>;

export function visualMessageReply(message: string) {
  let input;
  try { input = object(JSON.parse(message)); }
  catch { throw new ReviewError("Reply with a JSON object containing a message."); }
  return requiredString(input.message,"message",4000);
}

export function validVisualReview(review: VisualReview | undefined, screenshots: ReviewScreenshot[] = []) {
  try {
    if (!review || !Array.isArray(review.cases)) return false;
    requiredString(review.title, "title", 500);
    const images = new Set(screenshots.map(s => s.id));
    if (!review.cases.length || new Set(review.cases.map(c => c.id)).size !== review.cases.length) return false;
    const ids = new Set(review.cases.map(item => item.id));
    if (review.messages !== undefined) {
      if (!Array.isArray(review.messages)) return false;
      for (const message of review.messages) {
        if (ids.has(message.id)) return false;
        ids.add(requiredString(message.id,"id",100));
        requiredString(message.note,"note",4000);
        if (message.reply !== undefined) requiredString(message.reply,"reply",4000);
      }
    }
    if (review.requests !== undefined) {
      if (!Array.isArray(review.requests)) return false;
      for (const request of review.requests) {
        if (ids.has(request.id) || !review.cases.some(item => item.id === request.baseId)) return false;
        ids.add(requiredString(request.id, "id", 100));
        stateLabel(request.state);
        requiredString(request.platform, "platform", 100);
        requiredString(request.steps, "steps", 1000);
        if (request.recording !== undefined && request.recording !== true) return false;
        if (!request.recording || request.profile) {
          if (profileLabel(visualProfile(request.profile)) !== request.configuration) return false;
        }
        if (request.unavailable !== undefined) requiredString(request.unavailable, "unavailable", 1000);
      }
    }
    const videos = new Set(screenshots.filter(s => s.mimeType === "video/mp4").map(s => s.id));
    const paired = new Set<string>();
    function matchesBase(id:string, target:VisualCase | CaptureRequest) {
      const base = review!.cases.find(c => c.id === id);
      if (!base || videos.has(base.reference) || paired.has(id)) return false;
      paired.add(id);
      return base.state === target.state && base.platform === target.platform &&
        base.configuration === target.configuration && base.profile?.device === target.profile?.device;
    }
    for (const request of review.requests ?? []) if (request.recording && !matchesBase(request.baseId,request)) return false;
    for (const item of review.cases) {
      if (item.recordingFor !== undefined && (!videos.has(item.reference) || !matchesBase(item.recordingFor,item))) return false;
      if (configuration(item).configuration !== item.configuration) return false;
      if (!images.delete(item.reference) || !Array.isArray(item.results) || !item.results.length) return false;
      if (item.stale !== undefined) requiredString(item.stale,"stale reason",1000);
      for (const [index,result] of item.results.entries()) {
        if (result.accepted !== undefined && (result.accepted !== true || index === 0 || (result.correction && !result.correction.questionOnly))) return false;
        if (result.proactive !== undefined && (result.proactive !== true || index === 0)) return false;
        if (result.relatedTo !== undefined) {
          const origin = correctionOrigin(review,requiredString(result.relatedTo,"relatedTo",128));
          if (!origin || origin.item === item || !result.proactive || !result.comparisonNote) return false;
        }
        evidence(result);
        if (videos.has(item.reference) !== videos.has(result.image) || !images.delete(result.image)) return false;
        if (result.answers !== undefined && !Array.isArray(result.answers)) return false;
        for (const answer of result.answers ?? []) {
          if (answer.questionOnly !== true) return false;
          requiredString(answer.reply,"answer",4000);
        }
        if (result.correction?.questionOnly !== undefined &&
            (result.correction.questionOnly !== true || result !== item.results.at(-1))) return false;
        for (const feedback of [...(result.answers ?? []), ...(result.correction ? [result.correction] : [])]) {
          const validated = visualCorrection(feedback, result, videos.has(result.image));
          if (JSON.stringify(validated.regions) !== JSON.stringify(feedback.regions)) return false;
          if (validated.additional?.some((entry,i) =>
            JSON.stringify(entry.regions) !== JSON.stringify(feedback.additional?.[i].regions))) return false;
          requiredString(feedback.eventId, "event id", 128);
          const turns = feedback.conversation ?? [];
          if (!Array.isArray(turns) || turns.length > 32) return false;
          for (const {comparison} of [feedback,...turns]) {
            if (comparison === undefined) continue;
            comparisonSettings(comparison);
            if (videos.has(result.image) || !images.delete(comparison.image) ||
                !screenshots.some(s=>s.id===comparison.image && s.mimeType==="image/png")) return false;
          }
          for (const turn of turns) {
            requiredString(turn.id,"question id",128);
            if (turn.followUp !== undefined) {
              requiredString(turn.followUp,"follow-up",4000);
              if (turn.question !== undefined || turn.answer !== undefined) return false;
              continue;
            }
            requiredString(turn.question,"question",4000);
            if (turn.answer !== undefined) requiredString(turn.answer,"answer",4000);
            else if (feedback !== result.correction || turn !== turns.at(-1) || result !== item.results.at(-1)) return false;
          }
        }
        if (!result.correction && result !== item.results.at(-1) && !item.results[index+1].proactive) return false;
      }
    }
    return !images.size && mediaBytes(screenshots) + reservedBytes(review,screenshots) <= MAX_VISUAL_BYTES;
  } catch { return false; }
}

export async function loadVisualReview(file: string | undefined, media: string[], stateFile: string, intent?: string) {
  if (file ? media.length : media.length !== 2) throw new ReviewError("Supply --visual-file PATH or two --media files (reference, result).");
  if (file && (await stat(file)).size > 20 * 1024 ** 2) throw new ReviewError("Visual manifest exceeds 20 MiB.");
  const input = file ? object(JSON.parse(await readFile(file, "utf8"))) : {
    title: intent?.slice(0, 500) || "Compare captures",
    cases: [{ id: "main", platform: "Unspecified", configuration: "Default", steps: "Not supplied",
      reference: media[0], result: media[1], referenceSource: "Provided reference", source: "Provided result",
      unverified: ["Capture settings and interaction behaviour were not supplied."] }],
  };
  const title = requiredString(input.title, "title", 500);
  const paths: string[] = [];
  if (!Array.isArray(input.cases)) throw new ReviewError("Expected a list of visual cases.");
  const cases = input.cases.map(value => {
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
