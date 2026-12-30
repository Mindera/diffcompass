// Exercise startup and the handoff to the tour against the production UI.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const [playwrightPath, url] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(20000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const selectedTab = name => page.locator(`#${name}-tab[aria-selected="true"]`).waitFor();
// The app removes its token fragment. Reusing it without leaving the page is
// only a hash navigation, so each startup case needs a fresh document.
async function openReview(target = url) {
  await page.goto('about:blank');
  await page.goto(target);
  await page.locator('#repository-label').filter({ hasText: /\S/ }).waitFor();
}
try {
  const headers = { 'x-diffcompass-token': new URLSearchParams(new URL(url).hash.slice(1)).get('token') };
  const saved = await (await page.request.get(new URL('/api/session', url).href, { headers })).json();
  const ready = structuredClone(saved);
  ready.preferences.showBriefing = true;
  ready.currentStepIndex = 1;
  let session = ready;
  await page.route('**/api/session', route => route.fulfill({ json: session }));

  console.log('CHECK Saved Briefing opens without the legacy intro flag');
  await openReview();
  await selectedTab('briefing');
  assert.equal(await page.locator('#tour-intro-dialog').evaluate(el => el.open), false);
  const handoff = page.locator('[data-briefing-tour]');
  await handoff.waitFor();
  assert.ok(await handoff.evaluate(el => el.closest('footer').previousElementSibling.classList.contains('briefing-section')), 'The handoff follows the story');
  assert.match(await page.locator('.briefing-tour').textContent(), /Changes tab/);

  console.log('CHECK Inspecting Briefing evidence before tour entry leaves the tour unstarted');
  await page.locator('#diff-tab').click();
  await page.getByRole('button', { name: 'Start tour', exact: true }).waitFor();
  assert.equal(await page.locator('#current-step-return').isVisible(), false);
  await page.locator('#briefing-tab').click();
  const reader = page.locator('#briefing-view');
  await page.locator('#new-question').click();
  const composer = page.locator('#chat-input');
  assert.ok(await composer.evaluate(el => el === document.activeElement));
  assert.equal(await composer.getAttribute('placeholder'), 'Ask about this briefing…');
  assert.equal(await composer.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  assert.notEqual(await page.locator('#chat-form').evaluate(el => getComputedStyle(el).boxShadow), 'none');
  await page.locator('#questions-toggle').click();
  const next = reader.locator('[data-page-next]');
  const back = reader.locator('[data-page-back]');
  const current = reader.locator('.briefing-section:visible');
  const checkPage = async id => {
    assert.equal(await current.count(), id ? 1 : 0);
    if (id) assert.equal(await current.getAttribute('id'), 'briefing-section-' + id);
    assert.ok(await next.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
    assert.equal(await page.locator('#diff-panel').evaluate(el => el.scrollTop), 0);
  };
  console.log('CHECK Paged Briefing slides forward and backward without moving the toolbar');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const width of [1600, 390]) {
    await page.setViewportSize({ width, height: 800 });
    for (const direction of ['next', 'next', 'back', 'back']) {
      const positions = await reader.evaluate((view, direction) => {
        const current = () => view.querySelector('.briefing-current') ?? view.querySelector('.briefing-scene');
        const outgoing = current();
        const start = outgoing.getBoundingClientRect();
        view.querySelector('[data-page-' + direction + ']').click();
        const incoming = current();
        // Sample the actual transforms without depending on the browser's frame rate.
        for (const card of [outgoing, incoming]) {
          const [slide] = card.getAnimations();
          slide.pause();
          slide.currentTime = slide.effect.getTiming().duration / 3;
        }
        const from = outgoing.getBoundingClientRect(), to = incoming.getBoundingClientRect();
        return { from: from.x - start.x, to: to.x - start.x, level: from.y === start.y && to.y === start.y,
          inert: outgoing.inert && !incoming.inert };
      }, direction);
      const sign = direction === 'next' ? 1 : -1;
      assert.ok(positions.from * sign < 0 && positions.to * sign > 0);
      assert.ok(positions.level && positions.inert);
      await reader.evaluate(view => {
        for (const card of view.querySelectorAll('.briefing-section, .briefing-scene')) {
          for (const animation of card.getAnimations()) animation.finish();
        }
      });
      await reader.locator('.briefing-leaving').waitFor({ state: 'detached' });
    }
    await checkPage(null);
  }
  await reader.evaluate(view => {
    for (const direction of ['next', 'next', 'back']) view.querySelector('[data-page-' + direction + ']').click();
  });
  await reader.locator('.briefing-leaving').waitFor({ state: 'detached' });
  await checkPage('intent');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await back.click();
  await checkPage(null);
  for (const width of [1600, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await checkPage(null);
    if (width <= 390) {
      await page.locator("#mobile-tools #refresh-button").waitFor({ state: "attached" });
      const files = await page.locator('#file-panel-toggle').boundingBox();
      assert.ok(files && files.x >= 0 && files.x + files.width <= width);
      await page.locator('#mobile-tools summary').click();
      assert.ok(await page.locator('#refresh-button').isVisible());
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#mobile-tools').evaluate(el => el.open), false);
    }
    assert.equal(await reader.locator('.briefing-section-picker').isVisible(), width <= 900);
    await next.click();
    await checkPage('intent');
    await next.click();
    await checkPage('calculation');
    await back.click();
    await checkPage('intent');
    await back.click();
    await checkPage(null);
    await reader.locator('[data-briefing-citation]').click();
    await checkPage('intent');
    await back.click();
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.locator(".actions > #refresh-button").waitFor();
  const summary = page.locator('#briefing-outline [data-briefing-summary]');
  await page.locator('#briefing-outline [data-briefing-section="boundaries"]').click();
  await current.locator('.briefing-elements summary').first().click();
  await current.locator('.briefing-elements [data-briefing-element]').first().click();
  const cards = page.locator('#briefing-inspector [data-evidence-element]');
  await cards.first().waitFor();
  await reader.locator('[data-briefing-layout="split"]').click();
  await page.locator('#briefing-inspector .briefing-diff').first().waitFor();
  assert.equal(await page.locator('#briefing-inspector .briefing-diff-column').count(), 0);
  assert.ok(await reader.evaluate(el => el.classList.contains('briefing-split')));
  await next.click();
  assert.equal(await cards.count(), 0, 'Diagram evidence belongs to its section');
  await back.click();
  assert.equal(await cards.count(), 0);
  assert.equal(await current.locator('.briefing-selection').first().textContent(), '');
  await summary.click();
  await checkPage(null);
  assert.equal(await summary.getAttribute('aria-current'), 'location');
  await next.click();
  await page.locator('#briefing-view .briefing-file-link').first().click();
  await selectedTab('diff');
  await page.locator('#briefing-source-return').waitFor();
  await page.getByRole('button', { name: 'Start tour', exact: true }).waitFor();
  assert.equal(await page.locator('#current-step-return').isVisible(), false);
  await page.locator('#briefing-source-return').click();
  await selectedTab('briefing');
  assert.equal(await page.locator('#current-step-return').isVisible(), false);

  await checkPage('intent');
  console.log('CHECK Handoff resumes the current tour stop without resetting progress');
  await handoff.click();
  await selectedTab('diff');
  const step = ready.outline.phases.flatMap(phase => phase.steps)[ready.currentStepIndex];
  await page.locator('.tour-code-note.active').filter({ hasText: step.title }).waitFor();
  await page.locator('#tour-mode-toggle').click();
  await page.getByRole('button', { name: 'Resume tour', exact: true }).waitFor();
  await page.locator('#briefing-tab').click();
  await handoff.click();
  await selectedTab('diff');
  await page.locator('.tour-code-note.active').filter({ hasText: step.title }).waitFor();
  assert.equal(session.currentStepIndex, 1);
  // A session update must not pull the reader back into Briefing.
  session = { ...ready, revision: ready.revision + 1 };
  await page.waitForResponse(response => response.url().endsWith('/api/session'));
  await selectedTab('diff');

  console.log('CHECK Disabled automatic Briefing opens Changes');
  session = structuredClone(ready);
  session.preferences.showBriefing = false;
  await openReview();
  await selectedTab('diff');
  console.log('CHECK Explicit intro overrides the automatic Briefing preference');
  await openReview(`${url}&intro=1`);
  await selectedTab('briefing');

  console.log('CHECK Preparing a new tour opens its Briefing');
  session = structuredClone(ready);
  delete session.outline;
  await page.route('**/api/tour/start', route => { session = ready; return route.fulfill({ json: session }); });
  await openReview();
  await selectedTab('diff');
  await page.locator('#briefing-tab').click();
  assert.equal(await handoff.count(), 0, 'A review without a prepared tour does not promise one');
  await page.locator('#diff-tab').click();
  await page.locator('#start-tour').click();
  await selectedTab('briefing');
  await handoff.waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS Briefing entry, tour handoff, progress preservation, opt-out, and empty states');
} catch (error) {
  console.error('Briefing entry failure', errors, await page.locator('#connection-banner').textContent());
  await page.screenshot({ path: '/tmp/dc-briefing-entry-failure.png' });
  throw error;
} finally {
  await page.unrouteAll({ behavior: 'wait' });
  await browser.close();
}
