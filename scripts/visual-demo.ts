import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { prepareAndOpenReviewPage } from "../src/open-review.ts";
import { startServer } from "../src/server.ts";
import { ReviewSession } from "../src/session.ts";
import { captureSavedTrails } from "./saved-trails.ts";

const directory = await mkdtemp(join(tmpdir(), "diffcompass-visual-demo-"));
const session = await ReviewSession.create(process.cwd(), undefined, {
  launchMode:"visual", attached:true, stateFile:join(directory,"session.json"),
  visualFile:resolve("examples/visual/review.json"),
});
if (process.argv.includes("--recordings")) {
  const cases = session.visual!.cases;
  const isVideo = (id: string) => session.screenshot(id)?.metadata.mimeType === "video/mp4";
  cases.sort((a,b) => Number(isVideo(b.reference)) - Number(isVideo(a.reference)));
}
const bridge = session.bridge!;
const server = startServer(session, 0, directory, true);
const stop = new AbortController();
process.once("SIGINT", () => stop.abort());
process.once("SIGTERM", () => stop.abort());
try {
  const url = "http://127.0.0.1:" + server.port + "/";
  const tokenFile = join(directory,"bridge-token");
  await writeFile(tokenFile, bridge.token, { mode:0o600 });
  console.log("Saved Trails demo", url);
  console.log("Capture requests are automated. Corrections and review messages require an attached agent. Bridge token file", tokenFile);
  if (!process.argv.includes("--no-open")) await prepareAndOpenReviewPage(undefined, url);
  while (session.status === "open" && !stop.signal.aborted) {
    // Leave corrections unclaimed for the implementing agent.
    const events = await bridge.eventsAfter(0, 10000, stop.signal, true,
      event => event.type === "agent.prompt" && event.kind === "visual.capture");
    for (const event of events) {
      if (event.type !== "agent.prompt" || stop.signal.aborted || session.status !== "open") break;
      const { request } = JSON.parse(event.prompt.split("\n").at(-1)!);
      const base = session.visual!.cases.find(item => item.id === request.baseId)!;
      const reply = session.screenshot(base.reference)?.metadata.mimeType === "video/mp4"
        ? { unavailable:"The demo has recordings for the three original configurations. Switch to Screenshots for custom captures." }
        : await captureSavedTrails(request, directory).catch(error => {
        console.error(error);
        return { unavailable:"Browser capture failed. Check the demo terminal and Playwright installation." };
      });
      try {
        await session.replyToVisual(event.id, JSON.stringify(reply), event.leaseId!);
        await bridge.ack(event.id, event.leaseId);
      } catch (error) {
        if (session.status === "open" && session.visual!.requests?.some(r => r.id === event.id)) throw error;
      }
    }
  }
  if (!stop.signal.aborted) await Bun.sleep(500);
} finally {
  await server.stop(true);
  await session.dispose();
  await rm(directory, { recursive:true, force:true });
}
