import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ReviewSession } from "../src/session.ts";
import { loadPersistedSession } from "../src/store.ts";
import { createRequestHandler } from "../src/server.ts";

const demo = join(import.meta.dir, "../examples/visual");
const source = join(demo, "Android-Compact-Portrait-160-Light-fresh.png");

test("visual corrections round-trip through the authenticated bridge, resume and require explicit approval", async () => {
  const root = await mkdtemp(join(tmpdir(), "visual-test-"));
  const stateFile = join(root, "review.json");
  // Intentionally no Git history. Starting, correcting and closing must not need a diff.
  let session = await ReviewSession.create(root, undefined, {
    launchMode: "visual", attached: true, stateFile, visualFile: join(demo, "review.json"),
  });
  const origin = "http://localhost";
  async function api(path: string, body?: object, token = session.browserToken, status = 200) {
    const response = await createRequestHandler(session)(new Request(origin + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers: { origin, "content-type": "application/json", "x-diffcompass-token": token },
      body: body ? JSON.stringify(body) : undefined,
    }));
    const json = await response.json();
    expect(response.status, JSON.stringify(json.error)).toBe(status);
    return json;
  }
  try {
    const bridge = session.bridge!.token;
    const snapshot = await api("session");
    const item = snapshot.visual.cases[0];
    expect(snapshot.outline).toBeUndefined();
    expect(snapshot.visual.cases).toHaveLength(6);
    expect((await api("bridge/events", undefined, bridge)).events).toEqual([]);
    await api("bridge/events", undefined, session.browserToken, 401);
    await api("tour/start", {}, undefined, 404);
    const input = { caseId: item.id, image: item.results[0].image, region: { x:0.2, y:0.7, width:0.6, height:0.15 }, note:"Show the entire label." };
    await api("visual/corrections", { ...input, region:{ ...input.region, height:1 } }, undefined, 409);
    const pending = await api("visual/corrections", input);
    expect(pending.status).toBe("open");
    await api("visual/corrections", input, undefined, 409);
    await api("close", { outcome:"accepted", revision:pending.revision }, undefined, 409);
    await session.dispose();
    session = await ReviewSession.create(root, undefined, { resume:true, stateFile });
    const [event] = (await api("bridge/events", undefined, bridge)).events;
    expect(event.kind).toBe("visual.correction");
    expect(event.prompt).toContain(input.note);
    expect(event.prompt).toContain(session.screenshot(input.image)!.path);
    const receipt = { eventId:event.id, leaseId:event.leaseId };
    await api("bridge/ack", receipt, bridge, 409);
    await api("bridge/respond", { ...receipt, message:"bad reply" }, bridge, 409);
    const reply = { ...receipt, message:JSON.stringify({ result:source, source:"Browser · v2" }) };
    await api("bridge/respond", { ...reply, leaseId:"invalid" }, bridge, 409);
    await api("bridge/respond", reply, bridge);
    await api("bridge/respond", reply, bridge);
    await api("bridge/ack", receipt, bridge);
    const updated = await api("session");
    expect(updated.status).toBe("open");
    expect(updated.visual.cases[0].results).toHaveLength(2);
    expect(updated.visual.cases[0].results[0].correction.region).toEqual(input.region);
    expect(updated.visual.cases[0].results[1].checks).toEqual([]);
    expect(updated.visual.cases.slice(1)).toEqual(snapshot.visual.cases.slice(1));
    await api("visual/corrections", input, undefined, 409);
    await api("close", { outcome:"accepted", revision:pending.revision }, undefined, 409);
    await api("close", { outcome:"accepted", revision:updated.revision });
    expect((await api("bridge/events", undefined, bridge)).events[0]).toMatchObject({ type:"review.closed", outcome:"accepted" });
    const saved = await loadPersistedSession(stateFile);
    expect(saved.visual).toEqual(updated.visual);
    expect(saved.bridgePrompts).toEqual([]);
    expect(saved.checkpoints).toEqual([]);
  } finally {
    await session.dispose();
    await rm(root, { recursive:true, force:true });
  }
});

test("two media files make a single case and cancellation retires pending requests", async () => {
  const root = await mkdtemp(join(tmpdir(), "visual-pair-"));
  const stateFile = join(root, "review.json");
  const options = { launchMode:"visual" as const, attached:true, stateFile };
  try {
    await expect(ReviewSession.create(root, undefined, options)).rejects.toThrow("--visual-file");
    const session = await ReviewSession.create(root, undefined, { ...options, screenshots:[source, source] });
    const item = session.visual!.cases[0];
    const { revision } = await session.requestCorrection({
      caseId:item.id, image:item.results[0].image, region:{ x:0, y:0, width:1, height:1 }, note:"Inspect spacing",
    });
    await session.closeVisual("cancelled", revision);
    expect((await session.bridge!.eventsAfter(0)).map(event => event.type)).toEqual(["review.closed"]);
    await session.dispose();
  } finally { await rm(root, { recursive:true, force:true }); }
});

test("a decision correction carries every server-owned region and the original decision through resume", async () => {
  const root = await mkdtemp(join(tmpdir(), "visual-linked-"));
  const stateFile = join(root, "review.json");
  const session = await ReviewSession.create(root, undefined, {
    launchMode: "visual", attached: true, stateFile, visualFile: join(demo, "review.json"),
  });
  try {
    const item = session.visual!.cases[0];
    const { image, decisions } = item.results[0];
    const input = { caseId:item.id, image, note:"Move the remove actions to the left." };
    await expect(session.requestCorrection({ ...input, target:{ field:"decisions", index:99 } })).rejects.toThrow("No marked evidence");
    await session.requestCorrection({ ...input, target:{ field:"decisions", index:1 }, regions:[], context:"wrong" });
    const [event] = await session.bridge!.eventsAfter(0);
    if (event.type !== "agent.prompt") throw new Error("Missing correction");
    const { correction } = JSON.parse(event.prompt.split("\n").at(-1)!);
    const decision = decisions[1];
    if (typeof decision === "string") throw new Error("Expected linked decision");
    expect(correction.regions).toHaveLength(3);
    expect(correction.regions).toEqual(decision.regions);
    expect(correction.context).toBe(decision.text);
    const second = session.visual!.cases[1];
    const secondResult = second.results[0];
    const linked = secondResult.decisions[1];
    if (typeof linked === "string") throw new Error("Expected linked decision");
    const subset = { ...input, caseId:second.id, image:secondResult.image };
    const target = { field:"decisions", index:1 };
    await expect(session.requestCorrection({ ...subset, target:{ ...target, indices:[3] } })).rejects.toThrow();
    await session.requestCorrection({ ...subset, target:{ ...target, indices:[0,2] } });
    const [,next] = await session.bridge!.eventsAfter(0);
    if (next.type !== "agent.prompt") throw new Error("Missing second correction");
    const remaining = JSON.parse(next.prompt.split("\n").at(-1)!).correction;
    expect(remaining.regions).toEqual([linked.regions[0], linked.regions[2]]);
    expect((await loadPersistedSession(stateFile)).visual!.cases[1].results[0].correction).toEqual(remaining);
    expect((await loadPersistedSession(stateFile)).visual!.cases[0].results[0].correction).toEqual(correction);
  } finally {
    await session.dispose();
    await rm(root, { recursive:true, force:true });
  }
});

test("manual selections are validated, delivered together and preserved in order", async () => {
  const root = await mkdtemp(join(tmpdir(), "visual-areas-"));
  const stateFile = join(root, "review.json");
  const session = await ReviewSession.create(root, undefined, {
    launchMode:"visual", attached:true, stateFile, screenshots:[source, source],
  });
  try {
    const item = session.visual!.cases[0];
    const input = { caseId:item.id, image:item.results[0].image, note:"Align both labels." };
    const regions = [{ x:.1, y:.2, width:.4, height:.1 }, { x:.1, y:.5, width:.4, height:.1 }];
    await expect(session.requestCorrection({ ...input, regions:[] })).rejects.toThrow();
    await expect(session.requestCorrection({ ...input, regions:[...regions,{ ...regions[0], x:.95 }] })).rejects.toThrow();
    await expect(session.requestCorrection({ ...input, regions:Array(13).fill(regions[0]) })).rejects.toThrow();
    await session.requestCorrection({ ...input, regions });
    const [event] = await session.bridge!.eventsAfter(0);
    if (event.type !== "agent.prompt") throw new Error("Missing correction");
    expect(JSON.parse(event.prompt.split("\n").at(-1)!).correction.regions).toEqual(regions);
    expect((await loadPersistedSession(stateFile)).visual!.cases[0].results[0].correction?.regions).toEqual(regions);
  } finally {
    await session.dispose();
    await rm(root, { recursive:true, force:true });
  }
});

test("capture requests survive resume, require a lease and can be retried or withdrawn", async () => {
  const root = await mkdtemp(join(tmpdir(), "visual-coverage-"));
  const stateFile = join(root, "review.json");
  let session = await ReviewSession.create(root, undefined, {
    launchMode:"visual", attached:true, stateFile, visualFile:join(demo, "review.json"),
  });
  try {
    const base = session.visual!.cases[0];
    const profile = { ...base.profile!, width:800, height:400 };
    const input = { baseId:base.id, platform:base.platform, steps:base.steps, profile };
    await expect(session.requestCapture({ ...input, profile:{ ...profile, width:0 } })).rejects.toThrow();
    const snapshot = await session.requestCapture(input);
    await expect(session.requestCapture(input)).rejects.toThrow("already");
    await expect(session.closeVisual("accepted", snapshot.revision)).rejects.toThrow("pending");
    await session.dispose();
    session = await ReviewSession.create(root, undefined, { resume:true, stateFile });
    const bridge = session.bridge!;
    const [event] = await bridge.eventsAfter(0,0,undefined,true);
    if (event.type !== "agent.prompt" || event.kind !== "visual.capture") throw new Error("Missing capture");
    expect(JSON.parse(event.prompt.split("\n").at(-1)!).request.profile.orientation).toBe("Landscape");
    const reply = JSON.stringify({ unavailable:"Device offline" });
    await expect(session.replyToVisual(event.id, reply, "stale")).rejects.toThrow();
    await session.replyToVisual(event.id, reply, event.leaseId!);
    await bridge.ack(event.id, event.leaseId);
    expect((await loadPersistedSession(stateFile)).visual!.requests?.[0].unavailable).toBe("Device offline");
    await expect(session.requestCapture(input)).rejects.toThrow("already");
    await session.requestCapture({ ...input, retryId:event.id });
    const [retry] = await bridge.eventsAfter(0,0,undefined,true);
    expect(retry.id).not.toBe(event.id);
    await session.withdrawCapture(retry.id);
    await expect(session.replyToVisual(retry.id, reply, retry.leaseId!)).rejects.toThrow();
    expect((await loadPersistedSession(stateFile)).visual!.requests).toEqual([]);
    expect(await bridge.eventsAfter(0)).toEqual([]);
  } finally {
    await session.dispose();
    await rm(root,{ recursive:true, force:true });
  }
});

test("recording feedback supports a time without regions, survives resume and requires a video update", async () => {
  const root = await mkdtemp(join(tmpdir(), "visual-motion-"));
  const stateFile = join(root, "review.json");
  let session = await ReviewSession.create(root, undefined, {
    launchMode:"visual", attached:true, stateFile, visualFile:join(demo, "motion.json"),
  });
  try {
    const item = session.visual!.cases[0];
    const input = { caseId:item.id, image:item.results[0].image, note:"Speed up the transition.", regions:[] };
    for (const timeMs of [undefined,-1,1.5]) await expect(session.requestCorrection({ ...input,timeMs })).rejects.toThrow();
    for (const endTimeMs of [-1,0,500,999.5]) {
      await expect(session.requestCorrection({ ...input,timeMs:500,endTimeMs })).rejects.toThrow();
    }
    const linked = { timeMs:1000,endTimeMs:1650, note:"Adjust the timing here.", target:{field:"decisions",index:0} };
    await expect(session.requestCorrection({ ...input, timeMs:0, additional:[{ ...linked,timeMs:900 }] })).rejects.toThrow("timestamp");
    await expect(session.requestCorrection({ ...input, timeMs:0, additional:Array(12).fill(linked) })).rejects.toThrow();
    await session.requestCorrection({ ...input, timeMs:0, additional:[linked] });
    await session.dispose();
    session = await ReviewSession.create(root, undefined, { resume:true, stateFile });
    const [event] = await session.bridge!.eventsAfter(0,0,undefined,true);
    if (event.type !== "agent.prompt") throw new Error("Missing recording feedback");
    expect(JSON.parse(event.prompt.split("\n").at(-1)!).correction).toMatchObject({ timeMs:0, regions:[] });
    const extra = session.visual!.cases[0].results[0].correction?.additional?.[0];
    expect(extra?.timeMs).toBe(1000);
    expect(extra?.endTimeMs).toBe(1650);
    expect(extra?.regions).toHaveLength(1);
    const respond = (result:string) => session.replyToVisual(event.id,JSON.stringify({result,source:"Test recording"}),event.leaseId!);
    await expect(respond(source)).rejects.toThrow("media type");
    await respond(join(demo,"result.mp4"));
    expect((await loadPersistedSession(stateFile)).visual!.cases[0].results).toHaveLength(2);
  } finally {
    await session.dispose();
    await rm(root,{recursive:true,force:true});
  }
});
