// Cross the cart/receipt phase boundary in Shiki with both motion preferences.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const [playwrightPath, url] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  await page.goto(url);
  await page.locator("#next-step:enabled").waitFor();
  await page.locator("#diff-renderer").selectOption("current");
  await page.locator('[data-diff-layout="unified"]').click();
  await page.locator("#next-step").click();
  await page.locator("#step-count").filter({ hasText: "(Step 2)" }).waitFor();

  // Observe the actual reveal before the browser can animate a single frame.
  await page.evaluate(() => {
    const scroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (options) {
      scroll.call(this, options);
      if (!this.matches(".tour-code-note.active")) return;
      const panel = document.querySelector("#diff-panel").getBoundingClientRect();
      const note = this.getBoundingClientRect();
      window.reveal = { behavior: options.behavior, visible: note.top >= panel.top && note.bottom <= panel.bottom };
    };
  });

  for (const reducedMotion of ["reduce", "no-preference"]) {
    await page.emulateMedia({ reducedMotion });
    for (const direction of ["next", "previous"]) {
      await page.evaluate(() => { window.reveal = null; });
      await page.locator("#" + direction + "-step").click();
      const reveal = await page.waitForFunction(() => window.reveal).then(handle => handle.jsonValue());
      const label = reducedMotion + " / " + direction;
      assert.equal(reveal.behavior, reducedMotion === "reduce" ? "instant" : "smooth", label);
      if (reducedMotion === "reduce") assert.ok(reveal.visible, label);
      await page.waitForFunction(() => {
        const panel = document.querySelector("#diff-panel").getBoundingClientRect();
        const note = document.querySelector(".tour-code-note.active").getBoundingClientRect();
        return note.top >= panel.top && note.bottom <= panel.bottom;
      });
    }
  }
} finally {
  await browser.close();
}
