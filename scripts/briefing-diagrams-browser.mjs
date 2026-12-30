// Exercise every saved diagram family in the production reader and offline export.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadPersistedSession, savePersistedSession } from '../src/store.ts';
import { ReviewSession } from '../src/session.ts';
import { captureBriefingDiagrams, briefingDiagramHtml } from '../src/briefing-diagrams.ts';
import { exportReview } from '../src/export.ts';

const [playwrightPath, url, repository] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome', headless: true });
const root = await mkdtemp(join(tmpdir(), 'briefing-diagrams-'));
let session;
try {
  let page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const headers = { 'x-diffcompass-token': new URLSearchParams(new URL(url).hash.slice(1)).get('token') };
  const snapshot = await (await page.request.get(new URL('/api/session', url).href, { headers })).json();
  const document = snapshot.outline.briefing;
  // Exercise persisted inspection explanations in both the live and offline reader.
  const unbound = document.diagrams.find(d => d.id === 'architecture-journey').elements.filter(e => !e.evidenceIds.length);
  assert.ok(unbound.length >= 2);
  unbound[0].sourceReview = { status: 'external', reason: 'The caller belongs to <external checkout>; its implementation is not in this repository.' };
  unbound[1].sourceReview = { status: 'unavailable', reason: 'The captured sample does not include the caller that requests this receipt.' };
  // Two parallel relationships and identically labelled nodes must retain their
  // distinct identities. These are synthetic bindings to the fixture's diffs.
  const parallel = {
    id: 'parallel', title: 'Repeated captions, distinct evidence', family: 'architecture',
    mermaid: 'flowchart LR\n left["Same"]\n right["Same"]\n left -->|same| right\n left -->|same| right',
    ir: (() => {
      const template = document.diagrams.find(d => d.family === 'architecture').ir;
      return { ...structuredClone(template), components: ['left', 'right'].map(id => ({ ...template.components[0], id, label: 'Same' })), connections: ['first', 'second'].map(id => ({ ...template.connections[0], id, from: 'left', to: 'right', label: 'same' })) };
    })(),
    elements: ['left', 'right', 'first', 'second'].map((id, i) => ({
      id, label: 'same', kind: i < 2 ? 'components' : 'connections', evidenceIds: [i % 2 ? 'receipt-body' : 'subtotal-body'],
    })),
  };
  document.diagrams.push(parallel);
  // Older saved Briefings can still contain a limit notice; new captures do not.
  parallel.elements[0].sourceReview = { status: 'limit', reason: 'Supporting source was found, but this Briefing reached its limit of 40 saved excerpts.' };
  document.sections = document.diagrams.map((diagram, index) => ({
    id: `section-${index}`, title: diagram.title,
    blocks: [{ id: `map-${index}`, kind: 'diagram', diagramId: diagram.id }],
  }));
  document.sections.push({ id: 'repeat', title: 'Second embedding', blocks: [{ id: 'second-embedding', kind: 'diagram', diagramId: 'parallel' }] });
  const sequence = document.diagrams.find(diagram => diagram.family === 'sequence');
  document.sections.push({ id: 'repeat-sequence', title: 'Sequence revisited', blocks: [{ id: 'sequence-revisited', kind: 'diagram', diagramId: sequence.id }] });
  await captureBriefingDiagrams(document);
  for (const diagram of document.diagrams.filter(d => d.family !== 'call-flow')) {
    const html = briefingDiagramHtml(diagram);
    assert.ok(html, `Archify artifact required for ${diagram.family}`);
    await page.route(`**/briefing-diagram/${document.id}/${diagram.id}`, route => route.fulfill({ contentType: 'text/html', body: route.request().method() === 'HEAD' ? '' : html }));
  }
  await page.route('**/api/session', route => route.fulfill({ json: snapshot }));
  await page.goto(url);
  await page.locator('#diff-tab').click();
  await page.locator('[data-diff-layout="unified"]').click();
  await page.locator('#briefing-tab').click();
  await page.getByRole('button', { name: 'Full document', exact: true }).click();

  async function exercisePresentation(map, inspector, diagram) {
    await map.scrollIntoViewIfNeeded();
    const element = await map.locator('iframe[data-briefing-diagram]').elementHandle();
    const frame = await element.contentFrame();
    await frame.waitForFunction(() => window.Archify?.view?.state?.().mode === 'review');
    const title = frame.locator('[data-diffcompass-present-title]');
    assert.equal(await title.isVisible(), false, 'The embedded map uses the existing story caption');
    const expectTitle = async () => {
      await title.waitFor({ state: 'visible' });
      assert.equal(await title.textContent(), diagram.title, 'Present retains the authored diagram title');
      assert.ok(await title.evaluate(node => {
        const bounds = node.getBoundingClientRect();
        return bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth + 1 && bounds.bottom <= innerHeight && node.scrollWidth <= node.clientWidth + 1;
      }), 'The title wraps within the presentation viewport');
    };
    const parent = await inspector.evaluate(el => el.parentElement.id);
    const inertBefore = await page.locator('[inert]').count();
    await frame.evaluate(() => { window.presentationProbe = {}; });
    const originalWindow = await frame.evaluateHandle(() => window.presentationProbe);
    await frame.locator('#btn-present').click();
    await frame.waitForFunction(() => Archify.presentation.active());
    await expectTitle();
    if (diagram.family === 'sequence') await page.screenshot({ path: `/tmp/diffcompass-briefing-title-${page.url().startsWith('file:') ? 'offline' : 'live'}-${page.viewportSize().width}.png` });
    const message = diagram.elements.find(item => item.evidenceIds.length);
    const node = ['components', 'states', 'nodes'].includes(message.kind);
    const target = frame.locator(`[${node ? 'data-node-id' : 'data-relationship-id'}="${message.id}"]`).first();
    await target.focus(); await target.press('Enter');
    const card = inspector.locator(`[data-evidence-element="${message.id}"].briefing-selected`);
    await card.waitFor();
    await page.waitForFunction(node => node.hasAttribute('data-map-present-pane'), await inspector.elementHandle());
    assert.equal(await frame.evaluate(() => Archify.presentation.active()), true, 'Inspecting code keeps the diagram in Present mode');
    const mapBounds = await element.boundingBox(), codeBounds = await inspector.boundingBox();
    assert.equal(Math.round(mapBounds.x), 0);
    assert.equal(Math.round(mapBounds.y), 0);
    if (page.viewportSize().width > 900) {
      assert.ok(mapBounds.width > 400 && codeBounds.width >= 280);
      assert.ok(Math.abs(mapBounds.x + mapBounds.width - codeBounds.x) <= 1, 'Code sits beside the expanded map');
    } else {
      assert.ok(Math.abs(mapBounds.y + mapBounds.height - codeBounds.y) <= 1, 'Code sits below the map on narrow screens');
    }
    assert.equal(await inspector.evaluate(el => Boolean(el.closest('[inert]'))), false, 'Presented code remains interactive');
    const desktop = page.viewportSize().width > 900;
    const dimension = desktop ? 'width' : 'height';
    const divider = page.getByRole('separator', { name: 'Resize presentation evidence pane', exact: true });
    await divider.waitFor();
    assert.equal(await divider.getAttribute('aria-orientation'), desktop ? 'vertical' : 'horizontal');
    assert.equal(await divider.evaluate(el => Boolean(el.closest('[inert]'))), false, 'The presentation divider remains interactive');
    const expectSize = async size => {
      await page.waitForFunction(({ node, dimension, size }) => Math.abs(node.getBoundingClientRect()[dimension] - size) < 1, { node: await inspector.elementHandle(), dimension, size });
      const map = await element.boundingBox(), pane = await inspector.boundingBox();
      assert.ok(Math.abs(desktop ? map.width - pane.x : map.height - pane.y) < 1, 'Resizing keeps the diagram and evidence adjacent');
    };
    // Both keyboard limits and dragging across the iframe must work. The final
    // size is retained when the pane is collapsed and when Present is reopened.
    await divider.press('Home');
    await expectSize(Number(await divider.getAttribute('aria-valuemin')));
    await divider.press('End');
    await expectSize(Number(await divider.getAttribute('aria-valuemax')));
    const size = Math.min(codeBounds[dimension] + 80, Number(await divider.getAttribute('aria-valuemax')));
    const current = (await inspector.boundingBox())[dimension];
    // Let the new iframe bounds reach the compositor before pointer hit testing.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const edge = await divider.boundingBox();
    const x = edge.x + edge.width / 2, y = edge.y + edge.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + (desktop ? current - size : 0), y + (desktop ? 0 : current - size), { steps: 8 });
    await page.mouse.up();
    await expectSize(size);
    await divider.press(desktop ? 'ArrowRight' : 'ArrowDown');
    const resized = size - 20;
    await expectSize(resized);
    assert.equal(await page.evaluate(dimension => JSON.parse(localStorage.getItem('diffcompass-present-evidence-size'))[dimension], dimension), resized);
    assert.equal(await page.locator('html.map-pane-resizing').count(), 0);
    await card.locator('.briefing-card-title').click();
    await inspector.getByRole('button', { name: 'Collapse evidence pane', exact: true }).click();
    assert.equal(await divider.isVisible(), false);
    if (node) await target.click();
    else {
      // A horizontal SVG rail has zero bounding-box height, despite its wide
      // pointer-sensitive stroke. Click that stroke using page coordinates.
      await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const rail = await target.locator('.relationship-hit-rail').first().boundingBox();
      assert.ok(rail, 'The selected arrow retains its pointer target');
      await page.mouse.click(rail.x + rail.width / 2, rail.y + rail.height / 2);
    }
    await divider.waitFor(); await expectSize(resized);
    await frame.waitForFunction(id => Archify.focus.relationship()?.id === id || Archify.focus.active() === id, message.id);
    await expectTitle();
    await inspector.getByRole('button', { name: 'Collapse evidence pane', exact: true }).click();
    await target.focus(); await target.press('Enter');
    await divider.waitFor(); await expectSize(resized);
    assert.equal(await frame.evaluate(() => Archify.presentation.active()), true, 'Reactivating the same selected element reopens evidence without exiting Present');
    if (diagram.family === 'architecture') await page.screenshot({ path: `/tmp/diffcompass-briefing-present-${page.url().startsWith('file:') ? 'offline' : 'live'}-${page.viewportSize().width}.png` });
    if (page.viewportSize().width > 900) await frame.locator('#btn-present').click();
    else await inspector.getByRole('button', { name: 'Collapse evidence pane', exact: true }).press('Escape');
    await frame.waitForFunction(() => !Archify.presentation.active());
    assert.equal(await title.isVisible(), false, 'Exit hides the duplicate title inside the embedded viewer');
    assert.equal(await inspector.evaluate(el => el.parentElement.id), parent, 'Presentation retains the existing code pane');
    assert.equal(await page.locator('[data-map-present-pane], [data-map-present-split]').count(), 0);
    assert.equal(await divider.count(), 0, 'Exit removes the presentation divider');
    assert.equal(await inspector.evaluate(el => el.style.getPropertyValue('--present-evidence-width')), '');
    assert.equal(await element.evaluate(el => el.isConnected), true, 'The diagram iframe survives presentation');
    assert.equal(await frame.evaluate(original => original === window.presentationProbe, originalWindow), true, 'Presentation does not reload the diagram');
    await originalWindow.dispose();
    assert.equal(await page.locator('[inert]').count(), inertBefore, 'Exit restores the workspace controls');
    await frame.locator('#btn-present').click();
    await frame.waitForFunction(() => Archify.presentation.active());
    await expectTitle();
    const next = diagram.elements.find(item => item.id !== message.id && item.evidenceIds.length);
    assert.ok(next, 'The fixture supplies another bound element for reopening evidence');
    const nextNode = ['components', 'states', 'nodes'].includes(next.kind);
    const nextTarget = frame.locator(`[${nextNode ? 'data-node-id' : 'data-relationship-id'}="${next.id}"]`).first();
    await nextTarget.focus(); await nextTarget.press('Enter');
    await divider.waitFor(); await expectSize(resized);
    await divider.press('Escape');
    await frame.waitForFunction(() => !Archify.presentation.active());
  }

  async function exerciseArchify(map, inspector, diagram) {
    await map.scrollIntoViewIfNeeded();
    const element = await map.locator('iframe[data-briefing-diagram]').elementHandle();
    const frame = await element.contentFrame();
    const blockId = await element.getAttribute('data-briefing-diagram');
    await frame.waitForFunction(() => window.Archify?.view?.state?.().mode === 'review');
    assert.equal(await frame.locator('.sequence-code-pane').count(), 0, 'The Briefing supplies its existing diff pane');
    await frame.waitForFunction(() => {
      const container = document.querySelector('.diagram-container'), svg = container.querySelector(':scope > svg');
      const content = svg.getBoundingClientRect(), viewport = container.getBoundingClientRect();
      return content.left >= viewport.left - 1 && content.right <= viewport.right + 1 && content.top >= viewport.top - 1 && content.bottom <= viewport.bottom + 1;
    });
    // Restored/shared relationship focus must not start a second camera animation.
    // Checking view.state() alone misses a renderer that overwrites the SVG while
    // leaving the review controller and its percentage label unchanged.
    const isNode = element => ['components', 'states', 'nodes'].includes(element.kind);
    const focusMatches = id => window.Archify.focus.relationship()?.id === id || window.Archify.focus.active() === id;
    await frame.evaluate(({ id, node }) => { location.hash = `${node ? 'focus' : 'relation'}=${encodeURIComponent(id)}`; }, { id: diagram.elements[0].id, node: isNode(diagram.elements[0]) });
    await frame.waitForFunction(focusMatches, diagram.elements[0].id);
    await frame.waitForTimeout(650); // The native camera animation lasts up to 520ms.
    const renderedCamera = await frame.evaluate(() => {
      const svg = document.querySelector('.diagram-container > svg');
      const matrix = new DOMMatrix(getComputedStyle(svg).transform);
      return { scale: matrix.a, x: matrix.e, y: matrix.f };
    });
    const fittedCamera = await frame.evaluate(() => window.Archify.view.state());
    assert.ok(Math.abs(renderedCamera.scale - fittedCamera.scale) < 0.001, 'The visible SVG must match the fitted camera after focus settles');
    // Explicit zoom is retained through source inspection and layout changes.
    await frame.locator('[data-diffcompass-action="in"]').click();
    const camera = await frame.evaluate(() => window.Archify.view.state());
    for (const message of diagram.elements) {
      const target = frame.locator(`[${isNode(message) ? 'data-node-id' : 'data-relationship-id'}="${message.id}"]`).first();
      await target.focus(); await target.press('Enter');
      const card = inspector.locator(`[data-block-id="${blockId}"][data-evidence-element="${message.id}"].briefing-selected`);
      await card.waitFor();
      assert.ok((await map.locator('..').locator('.briefing-selection').textContent()).includes(message.label));
      if (diagram.family !== 'sequence') {
        await frame.waitForFunction(el => el.classList.contains('briefing-active'), await target.elementHandle());
      }
      if (message.evidenceIds.length) {
        for (const id of message.evidenceIds) {
          const evidence = document.evidence.find(item => item.id === id);
          const source = card.locator(`[data-evidence-id="${id}"]`);
          await source.waitFor();
          if (evidence.diff?.available) {
            await source.locator('[data-diff-kind]').first().waitFor();
            assert.deepEqual(await source.locator('[data-diff-kind]').evaluateAll(rows => rows.map(row => ({
              kind: row.dataset.diffKind, content: row.querySelector('.briefing-line-content').textContent,
            }))), evidence.diff.rows.filter(row => row.kind !== 'meta').map(({ kind, content }) => ({ kind, content })));
          }
        }
      } else if (!message.sourceReview) assert.match(await card.textContent(), /No verified source binding/);
      if (message.sourceReview && (!message.evidenceIds.length || message.sourceReview.status === 'limit')) {
        assert.ok((await card.textContent()).includes(message.sourceReview.reason), 'The saved inspection reason is shown verbatim as text');
        assert.equal(await card.locator('external').count(), 0, 'Source inspection reasons are escaped');
      }
      await card.locator('.briefing-card-title').click();
      await frame.waitForFunction(focusMatches, message.id);
      assert.deepEqual(await frame.evaluate(() => window.Archify.view.state()), camera, 'Evidence inspection preserves the camera');
    }
    // Selecting a different message from the pane syncs the arrow without the
    // iframe's focus message scrolling the clicked card back to the top.
    const message = diagram.elements[0];
    const card = inspector.locator(`[data-block-id="${blockId}"][data-evidence-element="${message.id}"]`);
    await card.evaluate(el => {
      const scroll = el.closest('.briefing-evidence-scroll');
      scroll.scrollTop += el.getBoundingClientRect().top - scroll.getBoundingClientRect().top - scroll.clientHeight / 2;
    });
    const scroll = inspector.locator('.briefing-evidence-scroll');
    const before = await scroll.evaluate(el => el.scrollTop);
    await card.locator('.briefing-card-title').click();
    await frame.waitForFunction(focusMatches, message.id);
    await frame.waitForTimeout(650);
    assert.equal(await scroll.evaluate(el => el.scrollTop), before, 'Pane selection stays in place after Archify focus settles');
    assert.deepEqual(await frame.evaluate(() => window.Archify.view.state()), camera);
    console.log(`PASS Archify ${diagram.family}: fitted initial overview, native element selection, captured diffs, camera and scroll retained`);
  }
  async function exercise(reader, inspector, nativeCallFlow) {
    const architecture = document.diagrams.find(diagram => diagram.id === 'architecture-journey');
    const architectureMap = reader.locator(`[data-briefing-block="map-${document.diagrams.indexOf(architecture)}"] .briefing-canvas`);
    await exercisePresentation(architectureMap, inspector, architecture);
    for (const [index, diagram] of document.diagrams.entries()) {
      const map = reader.locator(`[data-briefing-block="map-${index}"] .briefing-canvas`);
      if (diagram.family === 'sequence') await exercisePresentation(map, inspector, diagram);
      if (diagram.family !== 'call-flow') {
        await exerciseArchify(map, inspector, diagram);
        continue;
      }
      for (const element of diagram.elements) {
        const target = map.locator(`[data-briefing-element="${element.id}"]`).filter({ visible: true }).first();
        await target.waitFor();
        await target.focus();
        await page.keyboard.press('Enter');
        await inspector.locator(`[data-evidence-element="${element.id}"].briefing-selected`).waitFor();
        assert.equal(await target.getAttribute('aria-pressed'), 'true');
        const card = inspector.locator(`[data-evidence-element="${element.id}"]`);
        if (element.evidenceIds.length) {
          for (const id of element.evidenceIds) await card.locator(`[data-evidence-id="${id}"]`).waitFor();
        } else assert.match(await card.textContent(), /No verified source binding/);
        await card.locator('.briefing-card-title').click();
        assert.equal(await target.getAttribute('aria-pressed'), 'true');
      }
      console.log(`PASS ${nativeCallFlow ? 'production' : 'offline'} ${diagram.family}: exact nodes and relationships`);
    }
    const repeatedSequence = reader.locator('[data-briefing-block="sequence-revisited"] .briefing-canvas');
    await exerciseArchify(repeatedSequence, inspector, sequence);
    const originalSequence = await (await reader.locator(`[data-briefing-block="map-${document.diagrams.indexOf(sequence)}"] iframe`).elementHandle()).contentFrame();
    await originalSequence.waitForFunction(() => window.Archify.focus.relationship() === null);
    // Window messages and messages from another frame cannot select this saved evidence.
    const before = await inspector.locator('.briefing-evidence-card.briefing-selected').getAttribute('data-evidence-element');
    await page.evaluate(() => window.postMessage({ type: 'diffcompass-briefing-diagram-select', elementId: 'invented' }, '*'));
    assert.equal(await inspector.locator('.briefing-evidence-card.briefing-selected').getAttribute('data-evidence-element'), before);
    const repeated = reader.locator('[data-briefing-block="second-embedding"] .briefing-canvas');
    await exerciseArchify(repeated, inspector, parallel);
    const repeatedFrame = await (await repeated.locator('iframe').elementHandle()).contentFrame();
    await repeatedFrame.locator('[data-relationship-id="second"]').first().focus();
    await repeatedFrame.locator('[data-relationship-id="second"]').first().press('Enter');
    await inspector.locator('[data-evidence-element="second"].briefing-selected').waitFor();
    const original = await (await reader.locator(`[data-briefing-block="map-${document.diagrams.length - 1}"] iframe`).elementHandle()).contentFrame();
    await original.waitForFunction(() => window.Archify.focus.relationship() === null && window.Archify.focus.active() === null);
    assert.match(await inspector.locator('[data-evidence-element="second"] code').textContent(), /export function receipt/);
    assert.equal(await reader.locator('.briefing-canvas [data-briefing-element="root_start"]').count(), 0, 'Uncaptured pseudostates do not acquire evidence');
    await page.setViewportSize({ width: 390, height: 844 });
    await exercisePresentation(architectureMap, inspector, architecture);
    await exercisePresentation(reader.locator(`[data-briefing-block="map-${document.diagrams.indexOf(sequence)}"] .briefing-canvas`), inspector, sequence);
    await page.setViewportSize({ width: 1600, height: 1000 });
  }
  await exercise(page.locator('#briefing-view'), page.locator('#briefing-inspector'), true);
  await page.locator('[data-briefing-block="map-1"] .briefing-canvas').scrollIntoViewIfNeeded();
  const visibleMap = await (await page.locator('[data-briefing-block="map-1"] iframe').elementHandle()).contentFrame();
  await visibleMap.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.screenshot({ path: '/tmp/diffcompass-archify-briefing.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.locator('#briefing-view').evaluate(el => el.scrollWidth <= el.clientWidth), 'Wide diagrams scroll inside the mobile reader');
  await page.setViewportSize({ width: 1600, height: 1000 });

  // Render the same captured document through the real offline HTML exporter.
  const saved = await loadPersistedSession(join(dirname(repository), 'session.json'));
  saved.outline.briefing = document;
  const stateFile = join(root, 'session.json');
  await savePersistedSession(stateFile, saved);
  session = await ReviewSession.create(repository, undefined, { resume: true, stateFile, agentAdapters: [] });
  const file = join(root, 'review.html');
  await writeFile(file, exportReview(session, 'html').content);
  // A fresh context excludes polling still in flight from the live review.
  await page.close();
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on('pageerror', error => errors.push(error.message));
  const requests = [];
  await page.route(/^https?:/, route => { requests.push(route.request().url()); return route.abort(); });
  await page.goto(pathToFileURL(file).href);
  await page.locator('#export-briefing-tab').click();
  await exercise(page.locator('#export-briefing-reader'), page.locator('#export-briefing-pane'), false);
  assert.equal(await page.locator('#export-briefing .briefing-file-link').count(), 0, 'Offline file names stay readable without live navigation');
  assert.match(await page.locator('#export-briefing-pane .briefing-source-label').first().textContent(), /src\/.+\.ts/);
  const reader = page.locator('#export-briefing-reader');
  await reader.locator('[data-briefing-layout="split"]').click();
  await reader.locator('[data-briefing-wrap="wrap"]').click();
  assert.ok(await page.locator('#export-briefing-pane .briefing-diff-column').count() > 0, 'Offline evidence supports split diffs');
  assert.equal(await page.locator('#export-briefing-pane .briefing-line-content').first().evaluate(el => getComputedStyle(el).whiteSpace), 'pre-wrap');
  const beforeWidth = (await reader.boundingBox()).width;
  await reader.locator('[data-briefing-wide]').click();
  await page.getByRole('button', { name: 'Collapse evidence pane', exact: true }).click();
  await page.getByRole('button', { name: 'Expand evidence pane', exact: true }).waitFor();
  assert.equal((await page.locator('#export-briefing-pane').boundingBox()).width, 40);
  assert.ok((await reader.boundingBox()).width > beforeWidth);
  await page.getByRole('button', { name: 'Expand evidence pane', exact: true }).click();
  await page.locator('#export-briefing-pane').waitFor({ state: 'visible' });
  assert.deepEqual(requests, [], 'The exported reader works without a server or network');
  assert.deepEqual(errors, []);
} finally {
  await session?.dispose();
  await browser.close();
  await rm(root, { recursive: true, force: true });
}
