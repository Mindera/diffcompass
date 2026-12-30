import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const [playwrightPath, url] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", colorScheme: "dark" });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const card = page.locator("#tour-scroll");
  const count = page.locator("#focus-count");
  const preview = page.locator("#focus-next");
  const title = page.locator("#step-title");
  const checkCard = async () => {
    await count.waitFor();
    await page.waitForFunction(() => document.querySelector("#next-step").getBoundingClientRect().bottom <= innerHeight, null, { timeout: 2000 });
    const diff = await page.locator("#diff-panel").boundingBox();
    const panel = await card.boundingBox();
    assert.ok(panel.height > 60 && panel.y >= diff.y + diff.height - 1, "Card sits below the diff");
    assert.ok(await page.locator("#step-explanation").isVisible());
    assert.equal(await page.locator("#focus-segments .current").count(), 1);
  };

  const checkTourDetails = async () => {
    const toggle = page.locator("#tour-details-toggle");
    const stop = await title.textContent();
    const scrollY = await page.evaluate(() => window.scrollY);
    for (const expanded of [true, false]) {
      await toggle.click();
      await checkCard();
      assert.equal(await toggle.getAttribute("aria-expanded"), String(expanded));
      assert.equal(await page.locator("#phase-title").isVisible(), expanded);
      assert.equal(await title.textContent(), stop);
      assert.equal(await page.evaluate(() => window.scrollY), scrollY);
      await page.waitForFunction(() => {
        const panel = document.querySelector("#diff-panel").getBoundingClientRect();
        const active = document.querySelector(".tour-anchor-start").getBoundingClientRect();
        return active.top >= panel.top && active.bottom <= panel.bottom;
      }, null, { timeout: 2000 });
    }
  };

  await page.goto(url);
  await page.locator("#next-step:enabled").waitFor();
  await page.selectOption("#diff-renderer", "current");
  await page.click('[data-diff-layout="unified"]');
  assert.equal(await count.isVisible(), false);
  await page.click("#focus-mode-toggle");
  await checkCard();
  assert.equal(await page.locator(".tour-code-note.active").isVisible(), false);
  const detail = page.locator("#step-detail");
  assert.equal(await detail.getAttribute("open"), null);
  assert.equal(await page.locator("#step-notes").isVisible(), false);
  await detail.locator("summary").click();
  assert.ok(await page.locator("#step-detail-body").isVisible());
  await page.locator("#step-notes summary").first().click();
  assert.ok(await page.locator("#step-notes pre").first().isVisible());
  await checkCard();
  await page.setViewportSize({ width: 980, height: 660 });
  await page.waitForFunction(() => {
    const panel = document.querySelector("#diff-panel").getBoundingClientRect();
    const last = document.querySelector(".tour-anchor-end").getBoundingClientRect();
    return last.bottom <= panel.bottom;
  });
  assert.ok(await card.evaluate(el => el.scrollHeight > el.clientHeight));
  await page.setViewportSize({ width: 1440, height: 900 });
  const first = await title.textContent();
  const total = Number((await count.textContent()).split(" of ")[1]);
  assert.ok(total >= 3);
  await detail.locator("summary").click();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Compare both the pending and committed layouts, including the longer Finish tour label.
  const positions = () => page.evaluate(() => ["tour-scroll", "focus-count", "previous-step", "next-step"].map(id => {
    const { x, y, width, height } = document.getElementById(id).getBoundingClientRect();
    return [x, y, width, height];
  }));
  const resting = await positions();
  const pending = [];
  const capturePending = async route => {
    pending.push(await positions());
    await route.continue();
  };
  await page.route("**/api/tour/navigate", capturePending);
  for (let index = 2; index <= total; index++) {
    const expected = await preview.textContent();
    await page.click("#next-step:enabled");
    await count.filter({ hasText: `Stop ${index} of ${total}` }).waitFor();
    assert.equal(await title.textContent(), expected);
    assert.equal(await detail.getAttribute("open"), null);
    if (index === 2) assert.ok(await detail.isHidden());
    await checkCard();
    assert.deepEqual(await positions(), resting);
  }
  assert.equal(await preview.isVisible(), false);
  assert.equal(await page.locator("#next-step").textContent(), "Finish tour");
  for (let index = total - 1; index >= 1; index--) {
    await page.click("#previous-step:enabled");
    await count.filter({ hasText: `Stop ${index} of ${total}` }).waitFor();
    assert.deepEqual(await positions(), resting);
  }
  await page.unroute("**/api/tour/navigate", capturePending);
  assert.equal(pending.length, 2 * (total - 1));
  for (const loading of pending) assert.deepEqual(loading, resting);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await checkTourDetails();
  const checkDiscussion = async () => {
    const checkPanel = async selector => {
      await count.waitFor();
      const panel = await page.locator(selector).boundingBox();
      const diff = await page.locator("#diff-panel").boundingBox();
      assert.ok(panel.y >= diff.y + diff.height - 1);
      assert.ok(panel.y + panel.height <= page.viewportSize().height + 1);
      assert.equal(await page.evaluate(() => window.scrollY), 0);
      assert.ok(await page.locator(".tour-code-note.active").isHidden());
      await page.waitForFunction(() => {
        const panel = document.querySelector("#diff-panel").getBoundingClientRect();
        const row = document.querySelector(".tour-anchor-start").getBoundingClientRect();
        return row.top >= panel.top && row.bottom <= panel.bottom;
      }, null, { timeout: 2000 });
    };
    await page.click("#show-questions-pane");
    await checkPanel("#questions-pane");
    await page.fill("#chat-input", "Question draft");
    await page.click("#show-comments-pane");
    await checkPanel("#comment-drawer");
    await page.click("#comment-stop");
    await page.fill("#step-comment-input", "Comment draft");
    await page.click("#show-questions-pane");
    assert.equal(await page.inputValue("#chat-input"), "Question draft");
    await page.click("#show-comments-pane");
    assert.equal(await page.inputValue("#step-comment-input"), "Comment draft");
    await page.click("#cancel-step-comment");
    await page.click("#show-tour-pane");
    await checkCard();
    assert.equal(await title.textContent(), first);
  };
  await checkDiscussion();
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 980, height: 660 });
  await checkCard();
  // Enter focus from the stacked layout, as in a narrow Cockpit pane.
  await page.click("#focus-mode-toggle");
  await page.setViewportSize({ width: 768, height: 1280 });
  await page.click("#focus-mode-toggle");
  for (const [width, height] of [[768, 1280], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height });
    await checkCard();
    await detail.locator("summary").click();
    await checkCard();
    assert.ok(await page.locator("#next-step").evaluate(el => el.getBoundingClientRect().right <= innerWidth));
    // ResizeObserver adjusts the scroll position after the new card height is laid out.
    await page.waitForFunction(() => {
      const panel = document.querySelector("#diff-panel").getBoundingClientRect();
      const first = document.querySelector(".tour-anchor-start").getBoundingClientRect();
      const last = document.querySelector(".tour-anchor-end").getBoundingClientRect();
      return first.top >= panel.top && last.bottom <= panel.bottom;
    }, null, { timeout: 2000 });
    await detail.locator("summary").click();
    await checkTourDetails();
    await checkDiscussion();
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.selectOption("#diff-renderer", "monaco");
  const frame = page.frameLocator(".monaco-review-frame").first();
  const label = frame.locator('.review-tour-stop[data-tour-state="current"] strong');
  await label.waitFor({ state: "attached" });
  assert.equal(await label.isVisible(), false);
  await checkCard();
  await page.click("#focus-mode-toggle");
  await label.waitFor();
  assert.equal(await count.isVisible(), false);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
