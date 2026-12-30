// Exercise saved snippets through the production reader and both renderers.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const [playwrightPath, url] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' });
page.setDefaultTimeout(25000);
const errors = []; page.on('pageerror', error => errors.push(error.message));
let release;
const reader = page.locator('#briefing-view');
const source = reader.locator('[data-evidence-id="subtotal-body"]');
const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const diffQuotes = frame => frame.locator('body').evaluate(() => {
  const { original, modified } = monaco.editor.getDiffEditors()[0].getModel();
  return [original.getValue(), modified.getValue()];
});
// The tabs appear before session hydration has restored saved preferences.
const waitForSession = () => page.locator('#diff-renderer:enabled').waitFor({ state: 'attached' });
async function renderer(value) {
  await page.locator('#diff-tab').click();
  await page.locator('#diff-renderer').selectOption(value);
  await page.locator('#briefing-tab').click();
}
try {
  const headers = { 'x-diffcompass-token': new URLSearchParams(new URL(url).hash.slice(1)).get('token') };
  const snapshot = await (await page.request.get(new URL('/api/session', url).href, { headers })).json();
  const evidence = snapshot.outline.briefing.evidence.find(item => item.id === 'subtotal-body');
  // Saved briefings can cite the same replacement hunk for disjoint claims.
  const doc = snapshot.outline.briefing;
  const original = doc.evidence.find(item => item.id === 'total-body');
  const excerpts = [0, 2, 3].map(offset => ({ ...original, id: `exact-${offset}`,
    startLine: original.startLine + offset, endLine: original.startLine + offset, quote: original.quote.split('\n')[offset] }));
  const prior = evidence.diff.rows.filter(row => row.oldLine && row.content.trim()).slice(0, 2).map(row => ({
    ...evidence, id: `prior-${row.oldLine}`, side: 'old', blob: evidence.diff.blobs.old, startLine: row.oldLine, endLine: row.oldLine, quote: row.content,
  }));
  doc.evidence.push(...excerpts, ...prior);
  doc.sections.push({ id: 'cited-ranges', title: 'Cited ranges', blocks: [
    ...excerpts.map(e => ({ id: `cite-${e.id}`, kind: 'source', evidenceId: e.id })),
    { id: 'paired-before', kind: 'source', evidenceId: prior[0].id },
    { id: 'again', kind: 'prose', text: 'The second citation is used again.' },
    { id: 'repeat-exact', kind: 'source', evidenceId: excerpts[1].id },
    { id: 'standalone-before', kind: 'source', evidenceId: prior[1].id },
  ] });
  // Saved Markdown citations have verified quotes and blobs, without precomputed diff rows.
  const path = 'docs/preview-layout.md';
  const query = new URLSearchParams({ path, comparisonId: doc.comparisonId });
  const captured = await (await page.request.get(new URL(`/api/diff/sources?${query}`, url).href, { headers })).json();
  assert.equal(captured.available, true);
  const docSources = ['new', 'old'].map(side => {
    const endLine = side === 'new' ? 7 : 5;
    return { id: `doc-${side}`, kind: 'document', path, side, startLine: 3, endLine,
      available: true, blob: captured.blobs[side], quote: captured[side].split('\n').slice(2, endLine).join('\n') };
  });
  doc.evidence.push(...docSources);
  doc.sections.push({ id: 'doc-change', title: 'Team choices', blocks: docSources.map(e => ({ id: `cite-${e.id}`, kind: 'source', evidenceId: e.id })) });
  // A stale patch cannot verify this longer quote. Its source-only fallback still wraps.
  evidence.quote += ' // ' + 'long captured context '.repeat(20);
  await page.route('**/api/session', async route => {
    const current = await (await route.fetch()).json();
    current.outline.briefing = snapshot.outline.briefing;
    await route.fulfill({ json: current });
  });
  await page.goto(url);
  await waitForSession();
  await page.locator('#diff-tab').click();
  await page.locator('[data-diff-layout="unified"]').click();
  await page.locator('#briefing-tab').click();
  await page.getByRole('button', { name: 'Full document', exact: true }).click();
  await source.locator('code span[style]').first().waitFor();
  const group = reader.locator('#briefing-section-cited-ranges');
  const documentary = reader.locator('#briefing-section-doc-change .briefing-excerpt');
  const addedExcerpt = reader.locator('[data-evidence-id="receipt-body"]');
  const addedLines = doc.evidence.find(e => e.id === 'receipt-body').quote.split('\n');
  const additions = addedExcerpt.locator('[data-diff-kind="addition"]');
  assert.deepEqual(await additions.locator('.briefing-line-content').allTextContents(), addedLines);
  assert.deepEqual(await additions.locator('.briefing-diff-sign').allTextContents(), addedLines.map(() => '+'));
  assert.equal(await documentary.count(), 1);
  assert.deepEqual(await documentary.locator('.briefing-range-link').allTextContents(), ['Before L3–5', 'After L3–7']);
  assert.equal(await documentary.locator('.briefing-file-link').count(), 1);
  await documentary.getByRole('button', { name: 'Ask about this change' }).click();
  assert.deepEqual(await page.locator('#briefing-context [data-briefing-chip]').allTextContents(),
    ['preview-layout.md · Before this change · L3–5', 'preview-layout.md · After this change · L3–7']);
  await page.locator('#briefing-context [data-briefing-remove]').first().click();
  await page.locator('#briefing-context [data-briefing-remove]').first().click();
  assert.deepEqual(await documentary.locator('[data-diff-kind="addition"] .briefing-line-content').allTextContents(), ['The team agrees the change before writing code.', '']);
  assert.equal(await documentary.locator('[data-diff-kind="deletion"]').count(), 0);
  const groupedExcerpt = group.locator(`[data-evidence-id="${excerpts[0].id}"]`);
  const comparison = group.locator('.briefing-excerpt:has(.briefing-comparison-sources)');
  assert.equal(await group.locator('.briefing-excerpt').count(), 3);
  assert.match(await groupedExcerpt.locator('.briefing-source-label').innerText(), / · After this change · /);
  assert.equal(await comparison.locator('.briefing-file-link').count(), 1);
  assert.deepEqual(await comparison.locator('.briefing-range-link').evaluateAll(links => links.map(link => link.dataset.briefingRevision)), [prior[0].id, excerpts[2].id]);
  assert.deepEqual(await comparison.locator('[data-briefing-ask]').evaluate(link => [link.dataset.briefingAsk, link.dataset.briefingAskWith]), ['paired-before', `cite-${excerpts[2].id}`]);
  assert.deepEqual(await comparison.locator('[data-old-line]:not([data-old-line=""]) .briefing-line-content').allTextContents(), [prior[0].quote]);
  assert.deepEqual(await comparison.locator('[data-new-line]:not([data-new-line=""]) .briefing-line-content').allTextContents(), [excerpts[2].quote]);
  assert.match(await group.locator('[data-briefing-block="standalone-before"] .briefing-source-label').innerText(), / · Before this change · /);
  assert.deepEqual(await groupedExcerpt.locator('.briefing-line-content').allTextContents(), excerpts.slice(0, 2).map(e => e.quote));
  assert.deepEqual(await groupedExcerpt.locator('[data-new-line]').evaluateAll(rows => rows.map(r => Number(r.dataset.newLine))), excerpts.slice(0, 2).map(e => e.startLine));
  assert.equal(await group.locator('.briefing-diff-note').textContent(), `L${original.startLine + 1} omitted`);
  await group.getByRole('button', { name: /^Revisit/ }).click();
  assert.ok(await groupedExcerpt.evaluate(el => document.activeElement === el));
  await reader.locator('[data-briefing-layout="unified"]').focus();
  await page.locator('[data-briefing-section="intent"]').click();
  assert.equal(await reader.locator('[data-briefing-layout="unified"]').getAttribute('aria-pressed'), 'true');
  assert.equal((await source.textContent()).includes('Before → After'), false);
  await reader.locator('[data-briefing-layout="split"]').click();
  assert.deepEqual(await comparison.locator('.briefing-source-label strong').allTextContents(), ['Before this change', 'After this change']);
  const savedWrap = page.waitForResponse(response => response.url().endsWith('/api/preferences') && response.request().postDataJSON()?.diffWrap === 'wrap' && response.request().postDataJSON()?.diffLayout === 'split');
  await reader.locator('[data-briefing-wrap="wrap"]').click();
  // Drain earlier saves so the later Scroll wait cannot match the first Split save.
  await (await savedWrap).finished();
  for (const [side, e] of [['old', prior[0]], ['new', excerpts[2]]]) {
    const column = comparison.locator(`[data-diff-side="${side}"]`);
    await column.waitFor({ state: 'attached' });
    assert.deepEqual(await column.locator('.briefing-line-content').allTextContents(), [e.quote]);
  }
  for (const e of docSources) {
    assert.deepEqual(await documentary.locator(`[data-diff-side="${e.side}"] .briefing-line-content`).allTextContents(), e.quote.split('\n'));
  }
  assert.deepEqual(await source.locator('.briefing-line-content').allTextContents(), evidence.quote.split('\n'));
  assert.equal(await source.locator('[data-diff-side]').count(), 0);
  assert.ok(await source.locator('.briefing-code-line').last().evaluate(el => el.getBoundingClientRect().height > 40), 'The cited line wraps');
  assert.ok(await source.locator('pre').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await page.locator('#diff-tab').click();
  assert.equal(await page.locator('[data-diff-layout="split"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('[data-diff-wrap="wrap"]').getAttribute('aria-pressed'), 'true');
  const savedScroll = page.waitForResponse(response => response.url().endsWith('/api/preferences') && response.request().postDataJSON()?.diffWrap === 'scroll' && response.request().postDataJSON()?.diffLayout === 'split');
  await page.locator('[data-diff-wrap="scroll"]').click();
  await (await savedScroll).finished();
  await page.locator('#briefing-tab').click();
  assert.equal(await reader.locator('[data-briefing-wrap="scroll"]').getAttribute('aria-pressed'), 'true');
  assert.ok(await source.locator('pre').evaluate(el => el.scrollWidth > el.clientWidth));
  await page.reload(); await waitForSession(); await page.locator('#briefing-tab').click();
  assert.equal(await reader.locator('[data-briefing-layout="split"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await reader.locator('[data-briefing-wrap="scroll"]').getAttribute('aria-pressed'), 'true');
  console.log('PASS Shiki: shared preferences, exact cited lines, wrapping and horizontal scrolling');

  const loading = new Promise(resolve => { release = resolve; });
  await page.route('**/monaco/briefing.html?*', async route => { await loading; await route.continue(); });
  await renderer('monaco');
  await source.scrollIntoViewIfNeeded();
  await source.locator('.briefing-code-loading').waitFor();
  assert.equal(await source.locator('pre.briefing-diff').isVisible(), false, 'A cold Monaco load never shows Shiki');
  await page.evaluate(() => {
    window.shikiFlashes = [];
    window.watchBriefingCode = true;
    function check() {
      if (!window.watchBriefingCode) return;
      for (const pre of document.querySelectorAll('.briefing-code-slot > pre')) {
        if (!pre.hidden && pre.getClientRects().length) window.shikiFlashes.push(pre.closest('[data-evidence-id]').dataset.evidenceId);
      }
      requestAnimationFrame(check);
    }
    requestAnimationFrame(check);
  });
  await frames(); release();
  const iframe = source.locator('.briefing-code-frame:not([hidden])');
  await iframe.waitFor();
  const originalFrame = await iframe.elementHandle();
  const frame = await originalFrame.contentFrame();
  await frame.locator('.monaco-editor').waitFor();
  assert.deepEqual(await frame.evaluate(() => monaco.editor.getModels().map(model => model.getValue())), [evidence.quote]);
  await reader.locator('[data-briefing-wrap="wrap"]').click();
  await frame.waitForFunction(() => monaco.editor.getEditors().every(editor => editor.getOption(monaco.editor.EditorOption.wordWrap) === 'on'));
  await reader.locator('[data-briefing-layout="unified"]').click();
  assert.equal(await frame.locator('.monaco-diff-editor').count(), 0);
  assert.ok(await originalFrame.evaluate(el => el.isConnected), 'Changing layout and wrapping reuses the Monaco frame');
  await comparison.scrollIntoViewIfNeeded();
  const comparisonFrame = comparison.frameLocator('iframe:not([hidden])');
  await comparisonFrame.locator('.monaco-diff-editor').waitFor();
  assert.deepEqual(await diffQuotes(comparisonFrame), [prior[0].quote, excerpts[2].quote]);
  // Monaco represents empty models with a line. A purely added excerpt must
  // display every real addition and no fabricated removal in either layout.
  await addedExcerpt.scrollIntoViewIfNeeded();
  const addedFrame = addedExcerpt.frameLocator('iframe:not([hidden])');
  for (const layout of ['unified', 'split']) {
    await reader.locator(`[data-briefing-layout="${layout}"]`).click();
    await addedExcerpt.scrollIntoViewIfNeeded();
    const pane = addedFrame.locator(`#excerpts[data-layout="${layout}"] [data-only-side="new"]`);
    await pane.locator('.insert-sign').first().waitFor();
    assert.equal(await pane.locator('.insert-sign').count(), addedLines.length);
    assert.equal(await addedFrame.locator('.delete-sign').count(), 0);
    assert.ok(await pane.locator('.line-insert').evaluateAll((rows, count) => rows.length >= count && rows.every(el => getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)'), addedLines.length));
    assert.ok(await pane.evaluate((el, split) => Math.abs(el.clientWidth / innerWidth - (split ? 0.5 : 1)) < .01, layout === 'split'));
  }
  await comparison.scrollIntoViewIfNeeded();
  await reader.locator('[data-briefing-layout="split"]').click();
  await comparisonFrame.locator('.monaco-diff-editor.side-by-side').waitFor();
  assert.ok(await comparisonFrame.locator('body').evaluate(() => monaco.editor.getEditors()
    .every(editor => editor.getOption(monaco.editor.EditorOption.wrappingInfo).wrappingColumn > 0)), 'Both sides wrap after leaving Unified');

  for (let i = 0; i < 3; i++) {
    await page.locator('#diff-panel').evaluate(el => { el.scrollTop = el.scrollHeight; }); await frames();
    await source.scrollIntoViewIfNeeded(); await frames();
  }
  assert.ok(await originalFrame.evaluate(el => el.isConnected), 'Fast reader scroll reversals retain the Monaco frame');
  await page.locator('[data-briefing-section="boundaries"]').click();
  await reader.frameLocator('.briefing-canvas iframe').first().locator('g[data-node-id="receipt"]').click();
  const paneSource = page.locator('#briefing-inspector [data-evidence-element="receipt"] .briefing-source').first();
  const paneIframe = paneSource.locator('.briefing-code-frame:not([hidden])');
  await paneIframe.waitFor();
  const paneFrame = await paneIframe.elementHandle();
  const paneEditor = await paneFrame.contentFrame();
  await reader.locator('[data-briefing-layout="split"]').click();
  await reader.locator('[data-briefing-wrap="scroll"]').click();
  assert.ok(await page.locator("#briefing-inspector").evaluate(el => el.clientWidth < 600));
  await paneEditor.locator('#excerpts[data-layout="unified"] [data-only-side="new"] .insert-sign').first().waitFor();
  for (const snippet of [frame, paneEditor]) {
    await snippet.waitForFunction(() => monaco.editor.getEditors().every(editor => editor.getOption(monaco.editor.EditorOption.wordWrap) === 'off'));
  }
  for (let i = 0; i < 3; i++) {
    await page.locator('#briefing-inspector .briefing-evidence-scroll').evaluate(el => { el.scrollTop = 0; }); await frames();
    await page.locator('#briefing-inspector .briefing-evidence-scroll').evaluate(el => { el.scrollTop = el.scrollHeight; }); await frames();
  }
  assert.ok(await paneFrame.evaluate(el => el.isConnected), 'Fast evidence-pane scroll reversals retain the Monaco frame');
  assert.deepEqual(await page.evaluate(() => window.shikiFlashes), []);
  await page.evaluate(() => { window.watchBriefingCode = false; });
  console.log('PASS Monaco: no Shiki during delayed loading or rapid scrolling in either pane');

  const diagramElement = await reader.locator('.briefing-canvas iframe').first().elementHandle();
  const diagramFrame = await diagramElement.contentFrame();
  await diagramFrame.locator('#btn-present').click();
  await diagramFrame.locator('g[data-node-id="cart"]').click();
  const divider = page.getByRole('separator', { name: 'Resize presentation evidence pane', exact: true });
  await divider.waitFor();
  const mountedCode = await paneEditor.evaluateHandle(() => ({ document, models: monaco.editor.getModels() }));
  await divider.press('Shift+ArrowLeft');
  const width = Number(await divider.getAttribute('aria-valuenow'));
  await paneEditor.locator('#excerpts[data-layout="split"] [data-only-side="new"] .insert-sign').first().waitFor();
  assert.ok(width > 640, 'Presented evidence can grow beyond its former fixed width');
  await page.setViewportSize({ width: 960, height: 1000 });
  await page.waitForFunction(() => document.querySelector('[data-map-present-pane]').getBoundingClientRect().width <= innerWidth - 320);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.waitForFunction(width => Math.abs(document.querySelector('[data-map-present-pane]').getBoundingClientRect().width - width) < 1, width);
  assert.equal(await paneEditor.evaluate(previous => previous.document === document && previous.models.every(model => monaco.editor.getModels().includes(model)), mountedCode), true, 'Presentation resizing and viewport clamping preserve the Monaco document and models');
  await mountedCode.dispose();
  await divider.press('Escape');
  await diagramFrame.waitForFunction(() => !Archify.presentation.active());
  assert.equal(await page.locator('[data-map-present-resizer]').count(), 0);
  console.log('PASS Monaco: Present resizing retains code models and restores the chosen width after viewport clamping');

  await documentary.scrollIntoViewIfNeeded();
  const documentFrame = documentary.frameLocator('iframe:not([hidden])');
  await documentFrame.locator('.monaco-diff-editor.side-by-side').waitFor();
  assert.deepEqual(await diffQuotes(documentFrame), [docSources[1].quote, docSources[0].quote]);

  await renderer('current');
  await source.scrollIntoViewIfNeeded();
  await source.locator('pre.briefing-diff').waitFor();
  assert.equal(await reader.locator('.briefing-code-frame').count(), 0);
  // A real loader failure still exposes the saved diff and explains the fallback.
  await page.route('**/vendor/vs/editor/editor.main.js', route => route.request().frame().url().includes('/monaco/briefing.html') ? route.abort() : route.continue());
  await renderer('monaco');
  await source.scrollIntoViewIfNeeded();
  await source.locator('.briefing-code-notice').waitFor();
  await source.locator('pre.briefing-diff').waitFor();
  assert.match(await source.locator('.briefing-code-notice').textContent(), /Monaco is unavailable/);
  await source.getByRole('button', { name: 'Open full file', exact: true }).click();
  const fileDialog = page.getByRole('dialog', { name: 'cart.ts' });
  await fileDialog.locator('.briefing-code-notice').waitFor();
  await fileDialog.locator('.briefing-cited-lines .syntax-token').first().waitFor();
  assert.equal(await fileDialog.locator('.briefing-code-frame').count(), 0);
  await fileDialog.getByRole('button', { name: 'Back to briefing' }).click();
  assert.equal(await page.locator('#diff-renderer').inputValue(), 'monaco');
  assert.deepEqual(errors, []);
  console.log('PASS explicit Shiki selection and reported load-failure fallback');
} finally {
  // A session poll may still be inside route.fetch() after the last assertion.
  // Release delayed loads and drain handlers before disposing their request context.
  release?.();
  try { await page.unrouteAll({ behavior: 'wait' }); }
  finally { await browser.close(); }
}
