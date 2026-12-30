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
    expect(event.prompt).toContain("For every visible decision");
    expect(event.prompt).toContain("Never stretch");
    expect(event.prompt).toContain("bridge respond on this original event");
    expect(event.prompt).toContain("comparisonNote");
    expect(event.prompt).toContain(session.screenshot(input.image)!.path);
    expect(event.leaseId).toBeUndefined();
    const receipt = await api("bridge/claim",{eventId:event.id},bridge);
    delete receipt.sequence;
    delete receipt.awaitingAck;
    await api("bridge/ack", receipt, bridge, 409);
    await api("bridge/respond", { ...receipt, message:"bad reply" }, bridge, 409);
    const comparisonNote = "The button now shows the entire label at 160% text size.";
    const reply = { ...receipt, message:JSON.stringify({ result:source, source:"Browser · v2", comparisonNote }) };
    await api("bridge/respond", { ...reply, leaseId:"invalid" }, bridge, 409);
    await api("bridge/respond", reply, bridge);
    await api("bridge/respond", reply, bridge);
    await api("bridge/ack", receipt, bridge);
    const updated = await api("session");
    expect(updated.status).toBe("open");
    expect(updated.visual.cases[0].results).toHaveLength(2);
    expect(updated.visual.cases[0].results[0].correction.region).toEqual(input.region);
    expect(updated.visual.cases[0].results[1].checks).toEqual([]);
    expect(updated.visual.cases[0].results[1].comparisonNote).toBe(comparisonNote);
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
    expect(event.prompt).toContain("For every visible decision");
    expect(event.prompt).toContain("Never stretch");
    expect(event.prompt).toContain("comparisonNote");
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

test("large reviews can add a state with the same profile and resume with its evidence", async () => {
  const root = await mkdtemp(join(tmpdir(),"visual-states-"));
  const stateFile = join(root,"session.json");
  const visualFile = join(root,"manifest.json");
  const [base] = (await Bun.file(join(demo,"review.json")).json()).cases;
  const reference = join(demo,base.reference);
  const result = join(demo,base.result);
  const cases = Array.from({length:101},(_,i) => ({...base,id:"case-"+i,state:"List "+i,reference,result}));
  await Bun.write(visualFile,JSON.stringify({title:"Coverage",cases}));
  const session = await ReviewSession.create(root,undefined,{launchMode:"visual",attached:true,stateFile,visualFile});
  try {
    const origin = "http://localhost";
    const url = origin + "/api/session?revision=" + session.revision;
    const poll = () => createRequestHandler(session)(new Request(url,{headers:{origin,"x-diffcompass-token":session.browserToken}}));
    expect((await poll()).status).toBe(204);
    const input = {baseId:cases[0].id,platform:base.platform,profile:base.profile,steps:base.steps,state:"Empty"};
    await session.requestCapture(input);
    expect((await poll()).status).toBe(200);
    await expect(session.requestCapture(input)).rejects.toThrow("already");
    const bridge = session.bridge!;
    const [event] = await bridge.eventsAfter(0,0,undefined,true);
    const reply = JSON.stringify({reference,result,referenceSource:"Demo reference",source:"Demo result"});
    await session.replyToVisual(event.id,reply,event.leaseId!);
    await bridge.ack(event.id,event.leaseId);
    const saved = await loadPersistedSession(stateFile);
    expect(saved.visual!.cases).toHaveLength(102);
    expect(saved.visual!.cases.at(-1)?.state).toBe("Empty");
    expect(saved.screenshots).toHaveLength(204);
  } finally {
    await session.dispose();
    await rm(root,{recursive:true,force:true});
  }
});

test("linked decisions share a correction with manual areas and retain their original evidence", async () => {
  const root = await mkdtemp(join(tmpdir(),"visual-targets-"));
  const stateFile = join(root,"session.json");
  const session = await ReviewSession.create(root,undefined,{launchMode:"visual",attached:true,stateFile,visualFile:join(demo,"review.json")});
  try {
    const item = session.visual!.cases[0];
    const { image,decisions } = item.results[0];
    const [label,icons] = decisions;
    if (typeof label === "string" || typeof icons === "string") throw Error("Missing linked evidence");
    const targets = [{field:"decisions",index:1,indices:[0,2]},{field:"decisions",index:0}];
    const area = {x:.1,y:.3,width:.4,height:.1};
    const input = {caseId:item.id,image,note:"Adjust these together",targets,context:"ignored",extraRegions:[area]};
    await expect(session.requestCorrection({...input,targets:[targets[0],targets[0]]})).rejects.toThrow("Duplicate");
    await expect(session.requestCorrection({...input,extraRegions:Array(10).fill(area)})).rejects.toThrow("12 areas");
    await expect(session.requestCorrection({...input,scope:"case"})).rejects.toThrow("cannot include");
    await session.requestCorrection(input);
    const saved = await loadPersistedSession(stateFile);
    expect(saved.visual!.cases[0].results[0].correction).toMatchObject({
      targets, context:icons.text+"\n"+label.text, regions:[icons.regions[0],icons.regions[2],label.regions[0],area],
    });
  } finally {
    await session.dispose();
    await rm(root,{recursive:true,force:true});
  }
});

test("review messages require an agent response and never change captures", async () => {
  const root = await mkdtemp(join(tmpdir(),"visual-message-"));
  const stateFile = join(root,"session.json");
  const session = await ReviewSession.create(root,undefined,{launchMode:"visual",attached:true,stateFile,visualFile:join(demo,"review.json")});
  try {
    const before = structuredClone(session.visual!.cases);
    const bridge = session.bridge!;
    const { revision } = await session.sendVisualMessage("Which platforms did you check?");
    await expect(session.closeVisual("accepted",revision)).rejects.toThrow("pending");
    const [event] = await bridge.eventsAfter(0,0,undefined,true);
    await expect(bridge.ack(event.id,event.leaseId)).rejects.toThrow("Respond");
    await expect(session.replyToVisual(event.id,"{}",event.leaseId!)).rejects.toThrow();
    const reply = JSON.stringify({message:"Both demo profiles."});
    await session.replyToVisual(event.id,reply,event.leaseId!);
    await session.replyToVisual(event.id,reply,event.leaseId!);
    await bridge.ack(event.id,event.leaseId);
    const saved = await loadPersistedSession(stateFile);
    expect(saved.visual!.cases).toEqual(before);
    expect(saved.visual!.messages).toEqual([{id:event.id,note:"Which platforms did you check?",reply:"Both demo profiles."}]);
    await session.closeVisual("accepted",session.revision);
  } finally {
    await session.dispose();
    await rm(root,{recursive:true,force:true});
  }
});

test("withdrawing a claimed correction preserves prior results and retires only that event across resume", async () => {
  const root = await mkdtemp(join(tmpdir(),"visual-withdraw-"));
  const stateFile = join(root,"session.json");
  let session = await ReviewSession.create(root,undefined,{launchMode:"visual",attached:true,stateFile,visualFile:join(demo,"review.json")});
  try {
    const item = session.visual!.cases[0];
    const request = () => session.requestCorrection({caseId:item.id,image:item.results.at(-1)!.image,scope:"case",note:"Review spacing"});
    await request();
    const bridge = session.bridge!;
    const [first] = await bridge.eventsAfter(0,0,undefined,true);
    const reply = JSON.stringify({result:source,source:"Test update"});
    await session.replyToVisual(first.id,reply,first.leaseId!);
    await bridge.ack(first.id,first.leaseId);
    const previous = structuredClone(session.visual!.cases);
    await request();
    const [second] = await bridge.eventsAfter(first.sequence,0,undefined,true);
    await expect(session.withdrawCorrection(first.id)).rejects.toThrow("no longer pending");
    await session.withdrawCorrection(second.id);
    await expect(session.replyToVisual(second.id,reply,second.leaseId!)).rejects.toThrow();
    await session.dispose();
    session = await ReviewSession.create(root,undefined,{resume:true,stateFile});
    expect(session.visual!.cases).toEqual(previous);
    expect(await session.bridge!.eventsAfter(first.sequence)).toEqual([]);
    await session.closeVisual("accepted",session.revision);
  } finally {
    await session.dispose();
    await rm(root,{recursive:true,force:true});
  }
});

test("visual claims expose progress without credentials or a content revision change", async () => {
  const root = await mkdtemp(join(tmpdir(),"visual-claim-"));
  const stateFile = join(root,"session.json");
  const session = await ReviewSession.create(root,undefined,{launchMode:"visual",attached:true,stateFile,visualFile:join(demo,"review.json")});
  try {
    const {revision} = await session.sendVisualMessage("Check the tablet layout.");
    const handler = createRequestHandler(session);
    const headers = {"x-diffcompass-token":session.browserToken,origin:"http://localhost","content-type":"application/json"};
    const poll = () => handler(new Request("http://localhost/api/session?revision="+revision,{headers}));
    const bridge = session.bridge!;
    const signal = new AbortController().signal;
    const pending = await (await poll()).json();
    const [event] = await bridge.readVisual(0,0,signal);
    expect(pending.visualProgress[event.id].stage).toBe("pending");
    const received = await (await poll()).json();
    expect(received).toEqual({revision,visualClaims:[],visualProgress:{[event.id]:{stage:"received",since:expect.any(Number)}}});
    await bridge.readVisual(0,0,signal);
    expect(await (await poll()).json()).toEqual(received);
    const first = await bridge.claimVisual(event.id);
    const working = await (await poll()).json();
    expect(working).toEqual({revision,visualClaims:[event.id],visualProgress:{[event.id]:{stage:"working",since:expect.any(Number)}}});
    await bridge.renew(event.id,first.leaseId!);
    expect(await (await poll()).json()).toEqual(working);
    await bridge.transitionVisual(event.id,{leaseId:first.leaseId!});
    expect((await (await poll()).json()).visualProgress[event.id].stage).toBe("pending");
    await bridge.readVisual(event.sequence,0,signal);
    expect((await (await poll()).json()).visualProgress[event.id].stage).toBe("received");
    const claimed = await bridge.claimVisual(event.id);
    const invalid = await handler(new Request("http://localhost/api/close",{method:"POST",headers,body:JSON.stringify({outcome:"feedback",revision})}));
    expect(invalid.ok).toBe(false);
    expect(session.status).toBe("open");
    await session.replyToVisual(event.id,JSON.stringify({message:"Checked."}),claimed.leaseId!);
    expect((await (await poll()).json()).visualClaims).toEqual([]);
  } finally {
    await session.dispose();
    await rm(root,{recursive:true,force:true});
  }
});

test("visual clarification pauses through resume and an answer requeues the original correction", async () => {
  const root = await mkdtemp(join(tmpdir(),"visual-ask-"));
  const stateFile = join(root,"session.json");
  let session = await ReviewSession.create(root,undefined,{launchMode:"visual",attached:true,stateFile,visualFile:join(demo,"review.json")});
  try {
    const [item,related] = session.visual!.cases;
    const api = async (path:string,body?:object,browser=false) => {
      const response = await createRequestHandler(session)(new Request("http://localhost/api/"+path,{
        method:body?"POST":"GET",headers:{origin:"http://localhost","content-type":"application/json","x-diffcompass-token":browser ? session.browserToken : session.bridge!.token},
        body:body ? JSON.stringify(body):undefined,
      }));
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      return value;
    };
    await session.requestCorrection({caseId:item.id,image:item.results[0].image,scope:"case",note:"Change spacing"});
    const [event] = (await api("bridge/events")).events;
    expect(event.leaseId).toBeUndefined();
    expect((await api("bridge/events?after="+event.sequence)).events).toEqual([]);
    const eventId = event.id;
    const received = session.bridge!.visualProgress[eventId];
    expect(received.stage).toBe("received");
    await session.dispose();
    session = await ReviewSession.create(root,undefined,{resume:true,stateFile});
    expect(session.bridge!.visualProgress[eventId]).toEqual(received);
    const {leaseId} = await api("bridge/claim",{eventId});
    await expect(api("bridge/claim",{eventId})).rejects.toThrow();
    await expect(api("bridge/ask",{eventId,leaseId,message:"Which spacing?"},true)).rejects.toThrow();
    await api("bridge/ask",{eventId,leaseId,message:"Which spacing?"});
    await expect(api("bridge/renew",{eventId,leaseId})).rejects.toThrow();
    await session.dispose();
    session = await ReviewSession.create(root,undefined,{resume:true,stateFile});
    expect((await api("bridge/events")).events).toEqual([]);
    await expect(api("bridge/claim",{eventId})).rejects.toThrow();
    const questionId = session.visual!.cases[0].results[0].correction!.conversation![0].id;
    const answer = {id:eventId,questionId,answer:"The footer."};
    await api("visual/answer",answer,true);
    await expect(api("visual/answer",answer,true)).rejects.toThrow();
    const [again] = (await api("bridge/events?after="+event.sequence)).events;
    expect(again.id).toBe(eventId);
    expect(JSON.parse(again.prompt.split("\n").at(-1)).correction.conversation[0].answer).toBe("The footer.");
    const receivedAgain = session.bridge!.visualProgress[eventId];
    await api("visual/answer",{id:eventId,followUp:"Include the button."},true);
    expect(session.bridge!.visualProgress[eventId]).toEqual({...receivedAgain,followUpStatus:"queued"});
    const [more] = (await api("bridge/events?after="+again.sequence)).events;
    expect(more.prompt).toContain("Include the button.");
    const claim = await api("bridge/claim",{eventId});
    const working = session.bridge!.visualProgress[eventId];
    await api("visual/answer",{id:eventId,followUp:"Also check large text."},true);
    expect(session.bridge!.visualProgress[eventId]).toEqual({...working,followUpStatus:"queued"});
    await expect(session.replyToVisual(eventId,JSON.stringify({result:source,source:"Test"}),claim.leaseId)).rejects.toThrow("New reviewer message");
    await session.dispose();
    session = await ReviewSession.create(root,undefined,{resume:true,stateFile});
    const [latest] = (await api("bridge/events?after="+more.sequence)).events;
    expect(latest.id).toBe(eventId);
    expect(latest.leaseId).toBeUndefined();
    expect(latest.prompt).toContain("Also check large text.");
    expect(latest.prompt).toContain("Include the button.");
    expect(session.bridge!.visualProgress[eventId]).toEqual(working);
    await expect(api("bridge/claim",{eventId})).rejects.toThrow();
    await expect(api("bridge/release",{eventId,leaseId})).rejects.toThrow();
    const update = {caseId:related.id,image:related.results[0].image};
    await api("bridge/update-case",{...update,stale:"Shared footer changed."});
    await expect(api("bridge/update-case",{caseId:item.id,image:item.results[0].image,result:source,source:"Test"})).rejects.toThrow("existing correction");
    await session.replyToVisual(eventId,JSON.stringify({result:source,source:"Test"}),claim.leaseId);
    await session.bridge!.ack(eventId,claim.leaseId);
    await expect(session.closeVisual("accepted",session.revision)).rejects.toThrow("stale");
    const replacement = {...update,result:source,source:"Test"};
    await api("bridge/update-case",replacement);
    await expect(api("bridge/update-case",replacement)).rejects.toThrow("changed");
    const saved = await loadPersistedSession(stateFile);
    expect(saved.visual!.cases[1].results).toHaveLength(2);
    expect(saved.visual!.cases[1].stale).toBeUndefined();
    await session.closeVisual("accepted",session.revision);
  } finally {
    await session.dispose();
    await rm(root,{recursive:true,force:true});
  }
});

test("accepting a visual update is optional, reversible and specific to the latest capture", async () => {
  const root = await mkdtemp(join(tmpdir(),"visual-accept-"));
  const stateFile = join(root,"session.json");
  let session = await ReviewSession.create(root,undefined,{launchMode:"visual",attached:true,stateFile,visualFile:join(demo,"review.json")});
  try {
    const item = session.visual!.cases[0];
    const update = {result:source,source:"Test update",accepted:true};
    const accept = (image:string) => session.setVisualAcceptance(item.id,image,true);
    await expect(accept(item.results[0].image)).rejects.toThrow();
    const first = await session.updateVisualCase(item.id,item.results[0].image,update);
    expect(item.results[1].accepted).toBeUndefined();
    await accept(first.image);
    await session.dispose();
    session = await ReviewSession.create(root,undefined,{resume:true,stateFile});
    const results = session.visual!.cases[0].results;
    expect(results[1].accepted).toBe(true);
    expect(session.status).toBe("open");
    await session.setVisualAcceptance(item.id,first.image,false);
    expect(results[1].accepted).toBeUndefined();
    await accept(first.image);
    const second = await session.updateVisualCase(item.id,first.image,update);
    expect(results[2].accepted).toBeUndefined();
    await expect(accept(first.image)).rejects.toThrow();
    await accept(second.image);
    await session.requestCorrection({caseId:item.id,image:second.image,scope:"case",note:"Revisit this."});
    expect(results[2].accepted).toBeUndefined();
    await expect(accept(second.image)).rejects.toThrow();
    await session.withdrawCorrection(results[2].correction!.eventId);
    await session.updateVisualCase(item.id,second.image,{},"The shared layout changed.");
    await expect(accept(second.image)).rejects.toThrow();
    await session.updateVisualCase(item.id,second.image,update);
    await session.closeVisual("accepted",session.revision);
  } finally {
    await session.dispose();
    await rm(root,{recursive:true,force:true});
  }
});

test("comparison previews survive resume and retire with the correction", async () => {
  const root = await mkdtemp(join(tmpdir(),"visual-preview-"));
  const stateFile = join(root,"session.json");
  let session = await ReviewSession.create(root,undefined,{launchMode:"visual",attached:true,stateFile,visualFile:join(demo,"review.json")});
  try {
    const item = session.visual!.cases[0];
    const original = session.screenshots.length;
    const comparison = {mode:"difference",width:360,height:640,offsetX:0,offsetY:32,
      angle:0,resultScale:100,cropX:0,cropY:0,cropWidth:360,cropHeight:640,opacity:50,zoom:0,
      changed:20,compared:200,png:Buffer.from(await Bun.file(source).arrayBuffer()).toString("base64")};
    const request = {caseId:item.id,image:item.results[0].image,scope:"case",note:"Review spacing"};
    await expect(session.requestCorrection({...request,comparison:{...comparison,png:"invalid"}})).rejects.toThrow();
    await expect(session.requestCorrection({...request,comparison:{...comparison,changed:400}})).rejects.toThrow();
    expect(session.screenshots.length).toBe(original);
    await session.requestCorrection({...request,comparison});
    const id = item.results[0].correction!.eventId;
    await session.discussVisual(id,{followUp:"Also check the footer",comparison});
    expect(session.screenshots.length).toBe(original+2);
    await session.dispose();
    session = await ReviewSession.create(root,undefined,{resume:true,stateFile});
    const [event] = await session.bridge!.readVisual(0,0,new AbortController().signal);
    if (event.type !== "agent.prompt") throw Error("Missing correction");
    const {correction} = JSON.parse(event.prompt.split("\n").at(-1)!);
    const files = [correction.comparison.snapshotPath,correction.conversation[0].comparison.snapshotPath];
    expect(correction.comparison.percent).toBe(10);
    expect(event.prompt.includes(comparison.png)).toBe(false);
    for (const file of files) expect(await Bun.file(file).exists()).toBe(true);
    await session.withdrawCorrection(id);
    for (const file of files) expect(await Bun.file(file).exists()).toBe(false);
    expect((await loadPersistedSession(stateFile)).screenshots).toHaveLength(original);
  } finally {
    await session.dispose();
    await rm(root,{recursive:true,force:true});
  }
});

test("agents can attach paired motion to a screenshot without a request and preserve it on resume", async () => {
  const root = await mkdtemp(join(tmpdir(),"visual-pair-"));
  const stateFile = join(root,"session.json");
  let session = await ReviewSession.create(root,undefined,{
    launchMode:"visual",attached:true,stateFile,screenshots:[source,source],
  });
  try {
    const base = session.visual!.cases[0];
    const image = base.results[0].image;
    const pair = {recording:true,reducedMotion:true,steps:"Remove the first row.",reference:join(demo,"reference.mp4"),
      result:join(demo,"result.mp4"),referenceSource:"Previous build",source:"Current build"};
    const attach = () => session.updateVisualCase(base.id,image,pair);
    await expect(session.updateVisualCase(base.id,image,{...pair,result:source})).rejects.toThrow("MP4");
    await session.requestCapture({baseId:base.id,recording:true,steps:pair.steps});
    await expect(attach()).rejects.toThrow("already");
    await session.dispose();
    session = await ReviewSession.create(root,undefined,{resume:true,stateFile});
    const request = session.visual!.requests![0];
    expect(request.recording).toBe(true);
    await session.withdrawCapture(request.id);
    await attach();
    await expect(attach()).rejects.toThrow("already");
    await session.dispose();
    session = await ReviewSession.create(root,undefined,{resume:true,stateFile});
    const [still,video] = session.visual!.cases;
    expect(still.results[0].image).toBe(image);
    expect(video.reducedMotion).toBe(true);
    expect(video.recordingFor).toBe(still.id);
    expect(session.screenshot(video.reference)?.metadata.mimeType).toBe("video/mp4");
    expect(session.screenshot(video.results[0].image)?.metadata.mimeType).toBe("video/mp4");
  } finally {
    await session.dispose();
    await rm(root,{recursive:true,force:true});
  }
});
