// Render deterministic frames of the public example, independent of host speed.
import { chromium, webkit } from "playwright";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

import review from "../examples/visual/review.json";
import motion from "../examples/visual/motion.json";

const stills = review.cases.filter(c => c.reference.endsWith(".png"));
const recordings = [];
for (const item of stills) {
  const { width,height,textScale,appearance } = item.profile;
  const engine = item.platform === "iOS" ? webkit : chromium;
  const id = item.id + "-motion";
  const clip = structuredClone(motion.cases[0]);
  const label = engine === webkit ? "WebKit" : "Chromium";
  Object.assign(clip, { id, platform:item.platform, profile:item.profile,
    referenceSource:label + " simulation · 300 ms ease-out",
    source:label + " simulation · 950 ms linear",
  });
  const dir = await mkdtemp(join(tmpdir(),"trails-frames-"));
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport:{width,height}, isMobile:true, hasTouch:true, colorScheme:appearance === "Dark" ? "dark" : "light" });
    await page.goto(pathToFileURL(resolve("examples/visual/trails.html")).href + "?scale=" + textScale/100 + "#fresh");
    await page.addStyleTag({ content:`
      body { min-height:calc(100vh + 200px) }
      article { overflow:hidden; min-height:0 }
      article > * { flex-shrink:0 }
      #toast { position:fixed; bottom:24px; left:16px; right:16px; background:#193d35; color:white; padding:16px; border-radius:12px; box-shadow:0 6px 16px #16393126 }
      #toast b { float:right; color:#aff0c4 }
    ` });
    await page.evaluate(() => document.body.insertAdjacentHTML("beforeend",'<div id="toast">Mirror Lake removed <b>Undo</b></div>'));
    await page.evaluate(() => window.scrollTo(0, innerHeight < 500 ? 180 : 0));
    for (const [name,duration] of [["reference",300],["result",950]] as const) {
      for (let frame=0; frame<90; frame++) {
        await page.evaluate(({ ms, duration, scale }) => {
          const row = document.querySelectorAll("article")[1];
          const clamp = (n:number) => Math.min(1,Math.max(0,n));
          const elapsed = ms - 650;
          const t = clamp(elapsed / duration);
          const progress = duration === 300 ? 1 - (1-t)**3 : t;
          row.style.opacity = String(1-progress);
          row.style.transform = "translateX(" + (-progress*75) + "px)";
          row.style.height = ((32+40*scale)*(1-progress)) + "px";
          row.querySelector("button")!.style.background = ms >= 400 && ms < 650 ? "#c7dfc7" : "";
          const toast = document.querySelector<HTMLElement>("#toast")!;
          const slide = 1 - (1-clamp((elapsed-duration)/200))**3;
          toast.style.transform = "translateY(" + (100*(1-slide)) + "px)";
          toast.style.opacity = String(slide);
        },{ms:frame*1000/30,duration,scale:textScale/100});
        if (name === "result") {
          for (const decision of clip.decisions.filter(d => d.timeMs === Math.round(frame*1000/30))) {
            decision.regions = await page.evaluate((toast) => {
              const r = (toast ? document.querySelector("#toast")! : document.querySelectorAll("article")[1]).getBoundingClientRect();
              const x = Math.max(0,r.left);
              return [{ x:x/innerWidth, y:r.top/innerHeight, width:(r.right-x)/innerWidth, height:r.height/innerHeight }];
            }, frame === 54);
          }
        }
        await page.screenshot({path:join(dir,frame+".png")});
      }
      clip[name] = textScale === 100 ? name + ".mp4" : id + "-" + name + ".mp4";
      const proc = Bun.spawnSync(["ffmpeg","-loglevel","error","-y","-framerate","30","-i",join(dir,"%d.png"),"-c:v","libx264","-crf","16","-pix_fmt","yuv420p","-movflags","+faststart","examples/visual/"+clip[name]]);
      if (proc.exitCode) throw new Error(proc.stderr.toString());
    }
  } finally {
    await browser.close();
    await rm(dir,{recursive:true,force:true});
  }
  recordings.push(clip);
}
await writeFile("examples/visual/review.json",JSON.stringify({
  title:"Saved trails · Review the removal flow", cases:[...stills,...recordings],
},null,2)+"\n");
