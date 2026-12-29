import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const [playwrightPath, url] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome', headless: true });

try {
  for (const renderer of ['current', 'monaco']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 720 }, colorScheme: renderer === 'monaco' ? 'dark' : 'light' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const reader = page.locator('#briefing-view');
    const pane = page.locator('#briefing-inspector');
    const pair = reader.locator('[data-briefing-block="total-source"].briefing-excerpt');
    const link = side => pair.getByRole('button', { name: side === 'old' ? /^Before.*L6–8$/ : /^After.*L14–18$/ });
    const card = side => pane.locator(`[data-revision-side="${side}"]`);
    let stage = 'desktop';
    const ready = async side => {
      const current = card(side);
      try {
        if (renderer === 'current') await current.locator('.briefing-cited-lines .syntax-token').first().waitFor();
        else await current.frameLocator('iframe:not([hidden])').locator('.cited-file-line').first().waitFor();
      } catch (error) {
        console.error({ stage, renderer, side, errors, inspector: await pane.innerText() });
        throw error;
      }
    };
    const heights = () => pane.locator('.briefing-revision').evaluateAll(cards => cards.map(c => c.getBoundingClientRect().height));
    const scrollFile = (side, top) => renderer === 'current'
      ? card(side).locator('.briefing-file-body').evaluate((body, y) => {
        if (y !== undefined) body.scrollTop = y;
        return body.scrollTop;
      }, top)
      : card(side).frameLocator('iframe').locator('body').evaluate((_, y) => {
        const editor = monaco.editor.getEditors()[0];
        if (y !== undefined) editor.setScrollTop(y, monaco.editor.ScrollType.Immediate);
        return editor.getScrollTop();
      }, top);
    const snapshot = await (await page.request.get(new URL('/api/session', url).href, {
      headers: { 'x-diffcompass-token': new URLSearchParams(new URL(url).hash.slice(1)).get('token') },
    })).json();
    const saved = snapshot.outline.briefing.evidence;
    await page.goto(url);
    await page.locator('#diff-renderer:enabled').waitFor({ state: 'attached' });
    await page.locator('#diff-tab').click();
    await page.locator('#diff-renderer').selectOption(renderer);
    await page.locator('#briefing-tab').click();
    await page.getByRole('button', { name: 'Full document', exact: true }).click();
    await reader.getByRole('button', { name: 'Unified', exact: true }).click();
    await page.locator('[data-briefing-section="calculation"]').click();
    await pane.getByRole('button', { name: 'Collapse evidence pane' }).click();
    for (const first of ['new', 'old']) {
      stage = `desktop, open ${first} first`;
      const second = first === 'new' ? 'old' : 'new';
      await link(first).press('Enter');
      await ready(first);
      const [fullHeight] = await heights();
      assert.equal(await pane.locator('.briefing-revision').count(), 1);
      assert.equal(await link(first).getAttribute('aria-expanded'), 'true');
      assert.equal(await page.locator('dialog[open]').count(), 0);
      const firstEditor = await card(first).locator(renderer === 'current' ? 'pre' : 'iframe').elementHandle();
      const firstDocument = renderer === 'monaco' ? await firstEditor.contentFrame() : null;
      await link(second).click();
      await ready(second);
      assert.deepEqual(await pane.locator('.briefing-revision').evaluateAll(cards => cards.map(c => c.dataset.revisionSide)), ['old', 'new']);
      for (const half of await heights()) assert.ok(Math.abs(half - fullHeight / 2) <= 1, 'Both revisions get half the Evidence pane');
      assert.ok(await firstEditor.evaluate(el => el.isConnected));
      if (firstDocument) assert.equal(await firstEditor.contentFrame(), firstDocument, 'Opening the other side preserves the first Monaco editor');
      for (const side of ['old', 'new']) {
        const evidence = saved.find(e => e.id === (side === 'old' ? 'total-prior-body' : 'total-body'));
        const current = card(side);
        const quote = renderer === 'current'
          ? (await current.locator('.briefing-cited-lines .briefing-line-content').allTextContents()).join('\n')
          : await current.frameLocator('iframe').locator('body').evaluate(() => {
            const model = monaco.editor.getEditors()[0].getModel();
            return model.getValueInRange(model.getAllDecorations().find(d => d.options.className === 'cited-file-line').range);
          });
        assert.equal(quote, evidence.quote);
        const citationVisible = renderer === 'current'
          ? await current.locator('.briefing-cited-lines').evaluate(el => {
            const body = el.closest('.briefing-file-body').getBoundingClientRect();
            const top = el.getBoundingClientRect().top;
            return top >= body.top - 1 && top < body.bottom;
          })
          : await current.frameLocator('iframe').locator('body').evaluate((_, line) => monaco.editor.getEditors()[0]
            .getVisibleRanges().some(range => range.startLineNumber <= line && line <= range.endLineNumber), evidence.startLine);
        assert.ok(citationVisible, `The ${side} citation stays in view when the pane divides`);
      }
      if (renderer === 'monaco' && first === 'new') {
        await reader.getByRole('button', { name: 'Wrap', exact: true }).click();
        for (const side of ['old', 'new']) {
          const wrapped = await card(side).frameLocator('iframe').locator('body').evaluate(() => {
            const editor = monaco.editor.getEditors()[0];
            const range = editor.getModel().getAllDecorations().find(d => d.options.className === 'cited-file-line').range;
            return { wrap: editor.getOption(monaco.editor.EditorOption.wordWrap),
              bottom: editor.getBottomForLineNumber(range.endLineNumber) - editor.getScrollTop(), height: editor.getLayoutInfo().height };
          });
          assert.equal(wrapped.wrap, 'on');
          assert.ok(wrapped.bottom <= wrapped.height + 1, 'The entire wrapped citation fits inside its half');
        }
        await pair.scrollIntoViewIfNeeded();
        await page.screenshot({ path: '/tmp/diffcompass-briefing-revisions.png' });
      }
      if (first === 'new') {
        await page.setViewportSize({ width: 1440, height: 480 });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const beforeScroll = await scrollFile('old', 0);
        assert.ok(await scrollFile('new', 120) > 0);
        assert.equal(await scrollFile('old'), beforeScroll, 'Scrolling After leaves Before at the same line');
        await page.setViewportSize({ width: 1440, height: 720 });
      }
      await card(second).getByRole('button', { name: 'Open full file', exact: false }).click();
      const dialog = page.getByRole('dialog', { name: 'cart.ts' });
      await dialog.getByRole('button', { name: 'Back to briefing' }).click();
      assert.equal(await pane.locator('.briefing-revision').count(), 2);
      await card(second).getByRole('button', { name: /^Close .* revision$/ }).click();
      assert.deepEqual(await heights(), [fullHeight]);
      await link(first).click();
      assert.equal(await pane.locator('.briefing-revision').count(), 0);
      await reader.getByRole('button', { name: 'Split', exact: true }).click();
    }

    // Let Before finish after its panel has been closed. The late response
    // must not replace the independently loaded After file or reopen Before.
    stage = 'late Before response';
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const beforeRequest = '**/api/briefing/source?*evidenceId=total-prior-body*';
    await page.route(beforeRequest, async route => { await held; await route.continue(); });
    const pending = page.waitForRequest(beforeRequest);
    await link('old').click();
    await pending;
    await link('new').click();
    await ready('new');
    await card('old').getByRole('button', { name: 'Close Before revision' }).click();
    const received = page.waitForResponse(response => response.url().includes('evidenceId=total-prior-body'));
    release();
    await (await received).finished();
    await page.unroute(beforeRequest);
    assert.equal(await pane.locator('.briefing-revision').count(), 1);
    assert.equal(await card('new').getAttribute('data-revision-id'), 'total-body');
    await link('old').click();
    await ready('old');
    stage = 'restore revisions on reload';
    await page.reload();
    await page.locator('#diff-renderer:enabled').waitFor({ state: 'attached' });
    await page.locator('#briefing-tab').click();
    await ready('old');
    await ready('new');
    await link('old').click();
    await link('new').click();

    // A selected revision survives the mobile sheet closing, and the second one
    // can be added directly from the sheet while the narrative is behind it.
    stage = 'mobile sheet';
    await page.setViewportSize({ width: 390, height: 844 });
    const sheet = page.locator('#briefing-sheet');
    await link('new').click();
    await ready('new');
    await sheet.getByRole('button', { name: 'Show Before' }).click();
    await ready('old');
    const [top, bottom] = await heights();
    assert.ok(Math.abs(top - bottom) <= 1);
    await page.locator('#briefing-sheet-close').click();
    await sheet.waitFor({ state: 'hidden' });
    await link('old').click();
    await ready('old');
    assert.equal(await pane.locator('.briefing-revision').count(), 2, 'The same link reopens a hidden pane');
    await page.locator('#briefing-sheet-close').click();
    await sheet.waitFor({ state: 'hidden' });
    await reader.locator('[data-evidence-id="receipt-body"] .briefing-range-link').click();
    await ready('new');
    assert.equal(await pane.locator('.briefing-revision').count(), 1);
    assert.equal(await card('new').getAttribute('aria-label'), 'After · src/receipt.ts');
    await pane.getByRole('button', { name: 'Close After revision' }).click();
    await sheet.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    console.log(`PASS ${renderer}: revision order, equal panes, saved citations, modal, independent close and mobile evidence`);
    await page.close();
  }
} finally {
  await browser.close();
}
