import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, webkit } from "playwright";
import type { CaptureRequest } from "../src/visual.ts";
import demo from "../examples/visual/review.json";

export async function captureSavedTrails(request: CaptureRequest, directory: string) {
  const { width, height, appearance, textScale } = request.profile;
  if (request.steps !== demo.cases[0].steps) {
    return { unavailable:"The demo can only reproduce the Saved Trails footer state. Use the original steps to try another viewport." };
  }
  if (width * height > 8_000_000 || Math.max(width,height) > 4096 || Math.min(width,height) < 160) {
    return { unavailable:"The demo supports 160–4096 pixels per side, up to 8 megapixels." };
  }
  const engine = request.platform === "iOS" ? webkit : chromium;
  const mobile = ["iOS","Android"].includes(request.platform);
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport:{ width,height }, screen:{ width,height }, isMobile:mobile,
      hasTouch:mobile, deviceScaleFactor:1, colorScheme:appearance === "Dark" ? "dark" : "light" });
    const url = pathToFileURL(join(import.meta.dir,"../examples/visual/trails.html")).href;
    async function capture(state: string) {
      await page.goto(url + "?scale=" + textScale / 100 + "#" + state);
      await page.locator("footer button").scrollIntoViewIfNeeded();
      const path = join(directory, crypto.randomUUID() + ".png");
      await page.screenshot({ path });
      return path;
    }
    const reference = await capture("fresh"), result = await capture("before");
    const measured = await page.evaluate(() => {
      function bounds(el: Element) {
        const r = el.getBoundingClientRect();
        if (r.x < 0 || r.y < 0 || r.right > innerWidth || r.bottom > innerHeight) return [];
        return [{ x:r.x / innerWidth, y:r.y / innerHeight, width:r.width / innerWidth, height:r.height / innerHeight }];
      }
      const label = document.querySelector("footer span")!;
      return {
        label:bounds(label), button:bounds(document.querySelector("footer button")!),
        icons:[...document.querySelectorAll("article button svg")].flatMap(bounds),
        available:label.clientWidth, needed:label.scrollWidth,
      };
    });
    const name = engine === webkit ? "WebKit" : "Chromium";
    return {
      reference, result, referenceSource:"Fresh render · " + name, source:name + " · browser simulation · demo v1",
      decisions:[
        { text:"I capped the button width at 205 px and kept the label on one line.", regions:measured.button },
        { text:"I put the remove action on the right of each trail.", regions:measured.icons },
      ],
      unverified:[{ text:"Focus after removing a trail.", regions:measured.icons }, "Removal animation and behaviour on a physical device."],
      checks:[{ name:"Show the full button label", origin:"Demo requirement", regions:measured.label,
        status:measured.label.length === 0 ? "inconclusive" : measured.needed > measured.available ? "failed" : "passed",
        evidence:measured.label.length === 0 ? "The label was outside the capture." :
          `Playwright measured ${measured.needed} px of text in ${measured.available} px of space.` }],
    };
  } finally { await browser.close(); }
}
