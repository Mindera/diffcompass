/* Saved narrative reader. Evidence selection never changes tour/review progress. */
let briefingReaderId = 0;
function createBriefingReader(options) {
  const { view, outline, pane, chips } = options;
  const readerId = ++briefingReaderId;
  if (!pane.id) pane.id = `briefing-evidence-${readerId}`;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const syntaxCache = new Map();
  const codeRenderer = options.createCodeRenderer?.(() => {
    if (active && inspection?.revisions) renderRevisionPane();
  });
  let narrativeEvidence = [];
  // null is the continuous document, "summary" is the opening page.
  let pageId = null;
  let finishSlide;
  const paged = () => view.classList.contains("briefing-paged");
  const comparisons = new Map();
  let document = null, session = null, rendered = null, active = false, inspection = null, selected = null, attachments = [], generation = 0, anchor = null;
  const scroll = view.parentElement;
  const blocks = () => document?.sections.flatMap(s => s.blocks) ?? [];
  const blockFor = id => blocks().find(b => b.id === id);
  const diagramFor = block => document?.diagrams.find(d => d.id === block?.diagramId);
  const action = (label, attrs) => `<button type="button" class="text-button" ${attrs}>${esc(label)}</button>`;
  const readingStateKey = "diffcompass-briefing-reading-v1";
  const widePreferenceKey = "diffcompass-briefing-wide";
  const codeViewKey = () => `diffcompass-briefing-code-view-${matchMedia("(max-width: 900px)").matches ? "mobile" : "desktop"}`;
  let codeView = { layout: "unified", wrap: "scroll" };
  const layoutFor = root => root === pane && pane.classList.contains("briefing-compact") ? "unified" : codeView.layout;
  function syncDiffView(preferred = options.getDiffView?.()) {
    if (!preferred) { try { preferred = JSON.parse(localStorage.getItem(codeViewKey()) ?? "null"); } catch { /* Use the current view. */ } }
    const next = { layout: ["split", "unified"].includes(preferred?.layout) ? preferred.layout : codeView.layout, wrap: ["scroll", "wrap"].includes(preferred?.wrap) ? preferred.wrap : codeView.wrap };
    const layoutChanged = next.layout !== codeView.layout;
    const keepCitations = next.wrap !== codeView.wrap ? Array.from(pane.querySelectorAll(".briefing-revision"), preserveFileCitation) : [];
    codeView = next;
    if (layoutChanged) for (const header of view.querySelectorAll("[data-briefing-comparison]")) {
      const comparison = comparisons.get(header.dataset.briefingComparison);
      if (comparison) header.innerHTML = comparisonHeading(comparison.passage, comparison.source);
    }
    if (layoutChanged) syncRevisionLinks();
    for (const root of [view, pane]) {
      root.classList.toggle("briefing-split", layoutFor(root) === "split");
      root.classList.toggle("briefing-wrap", codeView.wrap === "wrap");
      if (layoutChanged && document) void highlightEvidence(root, root === view ? narrativeEvidence : inspectorEvidence());
      if (codeView.wrap === "wrap") for (const code of root.querySelectorAll("pre.briefing-diff, .briefing-diff-column")) code.scrollLeft = 0;
    }
    for (const button of view.querySelectorAll("[data-briefing-layout]")) button.setAttribute("aria-pressed", String(button.dataset.briefingLayout === codeView.layout));
    for (const button of view.querySelectorAll("[data-briefing-wrap]")) button.setAttribute("aria-pressed", String(button.dataset.briefingWrap === codeView.wrap));
    codeRenderer?.setView(codeView);
    for (const keep of keepCitations) keep?.();
  }
  let wide = false;
  function restoreWidthPreference() {
    try { wide = localStorage.getItem(widePreferenceKey) === "true"; }
    catch { /* Keep the current width when storage is unavailable. */ }
    syncWidth();
  }
  function syncWidth() {
    view.classList.toggle("briefing-wide", wide);
    const button = view.querySelector("[data-briefing-wide]");
    button?.setAttribute("aria-pressed", String(wide));
    if (button) button.title = wide ? "Use the standard reading width" : "Use a wider reading column";
  }
  const presentation = () => window.diffcompassMapPresentation;
  const toolsCollapsed = () => presentation()?.paneCollapsed(pane) ?? Boolean(options.toolsCollapsed?.());
  function syncTools() {
    const collapsed = toolsCollapsed();
    pane.classList.toggle("briefing-pane-collapsed", collapsed);
    const button = pane.querySelector("[data-briefing-toggle-tools]");
    if (!button) return;
    button.textContent = collapsed ? "‹" : "›";
    button.setAttribute("aria-expanded", String(!collapsed));
    button.setAttribute("aria-label", `${collapsed ? "Expand" : "Collapse"} evidence pane`);
    button.title = button.getAttribute("aria-label");
    syncRevisionLinks();
  }
  function openTools() {
    if (presentation()?.paneCollapsed(pane) !== undefined) presentation().setPaneCollapsed(pane, false);
    else options.openTools?.();
    syncTools();
  }
  pane.addEventListener('diffcompass-map-pane-change', syncTools);
  let saveTimer, restoreFrame, awaitingDiagrams = false, restoring = false;
  function savedReadingStates() {
    try {
      const text = localStorage.getItem(readingStateKey);
      const values = text && text.length < 50000 ? JSON.parse(text) : [];
      return Array.isArray(values) ? values.filter(value => value && typeof value.id === "string").slice(-20) : [];
    } catch { return []; }
  }
  function saveReadingState() {
    clearTimeout(saveTimer);
    if (!document) return;
    // Persist only navigation identities, never source, quotations, or drafts.
    const target = inspection?.revisions ? { excerptId: inspection.excerptId, revisions: inspection.revisions }
      : inspection?.evidenceId ? { evidenceId: inspection.evidenceId }
      : inspection?.blockId ? { blockId: inspection.blockId, elementId: inspection.elementId } : null;
    const states = savedReadingStates().filter(value => value.id !== document.id);
    states.push({ id: document.id, fingerprint: document.fingerprint, anchor, pageId, inspection: target });
    try { localStorage.setItem(readingStateKey, JSON.stringify(states.slice(-20))); }
    catch { /* A disabled or full storage must not interrupt reading. */ }
  }
  function restoreReadingState() {
    anchor = { top: true };
    pageId = view.id === "briefing-view" && document?.mode === "authored" && document.sections.length ? "summary" : null;
    inspection = selected = null;
    if (!document) return;
    const saved = savedReadingStates().find(value => value.id === document.id && value.fingerprint === document.fingerprint);
    if (!saved) return;
    if (pageId && (saved.pageId === null || document.sections.some(s => saved.pageId === "briefing-section-" + s.id))) pageId = saved.pageId;
    if (saved.anchor?.top === true) anchor = { top: true };
    else if (blockFor(saved.anchor?.id) && Number.isFinite(saved.anchor.offset) && Math.abs(saved.anchor.offset) < 100000) {
      anchor = { id: saved.anchor.id, offset: saved.anchor.offset };
    }
    const target = saved.inspection;
    if (target?.revisions && options.loadFullSource && blockFor(target.excerptId)?.kind === "source") {
      const revisions = {};
      for (const side of ["old", "new"]) {
        const id = target.revisions[side];
        if (document.evidence.some(e => e.id === id && e.side === side && e.available)) revisions[side] = id;
      }
      if (Object.keys(revisions).length) inspection = { excerptId: target.excerptId, revisions };
    } else if (target?.evidenceId && document.evidence.some(e => e.id === target.evidenceId)) inspection = { evidenceId: target.evidenceId };
    else if (target?.blockId && blockFor(target.blockId)) {
      const elementId = diagramFor(blockFor(target.blockId))?.elements.find(e => e.id === target.elementId)?.id;
      inspection = { blockId: target.blockId, ...(elementId ? { elementId } : {}) };
      if (elementId) selected = { blockId: target.blockId, elementId };
    }
  }
  function rememberAnchor() {
    if (!active || !view.getClientRects().length) return;
    if (paged()) return;
    if (scroll.scrollTop === 0) { anchor = { top: true }; return; }
    const top = scroll.getBoundingClientRect().top;
    const block = [...view.querySelectorAll("[data-briefing-block]")].find(el => el.getBoundingClientRect().bottom > top + 12);
    if (block) anchor = { id: block.dataset.briefingBlock, offset: block.getBoundingClientRect().top - top };
  }
  function restoreAnchor() {
    if (!active || awaitingDiagrams || !view.getClientRects().length) return;
    if (paged()) { updateOutline(); return; }
    const block = anchor?.id && view.querySelector(`[data-briefing-block="${CSS.escape(anchor.id)}"]`);
    const top = anchor?.top ? 0 : block
      ? scroll.scrollTop + block.getBoundingClientRect().top - scroll.getBoundingClientRect().top - anchor.offset
      : scroll.scrollTop;
    // Stop any native smooth scroll left by the previous tab before restoring.
    restoring = true;
    cancelAnimationFrame(restoreFrame);
    scroll.scrollTo({ top, behavior: "instant" });
    // Tab layout and its scroll events settle on the next animation frame.
    // Those events must not overwrite the bookmark we are restoring.
    restoreFrame = requestAnimationFrame(() => {
      restoreFrame = requestAnimationFrame(() => { restoring = false; });
    });
    updateOutline();
  }
  function updateOutline() {
    if (!active || !view.getClientRects().length) return;
    const sections = [...view.querySelectorAll(".briefing-section")];
    const top = scroll.getBoundingClientRect().top + (view.querySelector(".briefing-reader-tools")?.offsetHeight ?? 0) + 48;
    let current = sections[0];
    for (const section of sections) { if (section.getBoundingClientRect().top <= top) current = section; }
    if (scroll.scrollTop > 0 && scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2) current = sections.at(-1);
    if (paged()) current = sections.find(section => section.id === pageId);
    const picker = view.querySelector(".briefing-section-picker");
    if (picker && paged()) picker.value = pageId;
    if (picker && !paged() && current) picker.value = scroll.scrollTop === 0 && picker.options[0].value === "summary" ? "summary" : current.id;
    for (const button of outline.querySelectorAll("[data-briefing-section], [data-briefing-summary]")) {
      const selected = button.hasAttribute("data-briefing-summary")
        ? pageId === "summary" : current?.id === `briefing-section-${button.dataset.briefingSection}`;
      const changed = selected && !button.hasAttribute("aria-current");
      if (selected) button.setAttribute("aria-current", "location"); else button.removeAttribute("aria-current");
      // Scroll only the outline, never the reader or the surrounding workspace.
      if (changed && outline.clientHeight) {
        const bounds = outline.getBoundingClientRect(), item = button.getBoundingClientRect();
        if (item.top < bounds.top + 12) outline.scrollTop += item.top - bounds.top - 12;
        else if (item.bottom > bounds.bottom - 12) outline.scrollTop += item.bottom - bounds.bottom + 12;
      }
    }
  }
  scroll.addEventListener("scroll", () => {
    if (awaitingDiagrams || restoring) { updateOutline(); return; }
    rememberAnchor(); updateOutline();
    if (active) { clearTimeout(saveTimer); saveTimer = setTimeout(saveReadingState, 150); }
  }, { passive: true });
  // User navigation takes precedence over a pending restore while maps render.
  function userNavigation() {
    awaitingDiagrams = restoring = false;
    cancelAnimationFrame(restoreFrame);
  }
  scroll.addEventListener("wheel", userNavigation, { passive: true });
  scroll.addEventListener("pointerdown", userNavigation, { passive: true });
  scroll.addEventListener("keydown", event => {
    if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) userNavigation();
  });
  window.addEventListener("pagehide", saveReadingState);
  let width = scroll.clientWidth;
  new ResizeObserver(() => { if (scroll.clientWidth !== width) { width = scroll.clientWidth; restoreAnchor(); } }).observe(scroll);
  new ResizeObserver(() => {
    loadVisibleRevisions();
    if (pane.id !== "briefing-inspector" || !pane.clientWidth) return;
    const compact = pane.clientWidth < 600;
    if (compact === pane.classList.contains("briefing-compact")) return;
    pane.classList.toggle("briefing-compact", compact);
    pane.classList.toggle("briefing-split", layoutFor(pane) === "split");
    if (document && codeView.layout === "split") {
      void highlightEvidence(pane, inspectorEvidence());
      codeRenderer?.setView(codeView);
    }
  }).observe(pane);
  function render(value) {
    const nextDocument = value?.outline?.briefing ?? null;
    const preparation = value?.outline?.preparation;
    const hasTour = Boolean(options.onTour && (!preparation || preparation.steps === "ready") && value?.outline?.phases?.some(phase => phase.steps.length));
    const failed = preparation && [preparation.briefing, preparation.steps, preparation.findings].includes("failed");
    const progress = preparation && (failed || preparation.steps === "pending" || preparation.findings === "pending") ? `<aside role="status" class="briefing-preparation">${preparation.steps === "pending" ? `<p>Preparing tour steps in the background.${nextDocument ? ' The briefing is ready to read.' : ''}</p>` : ''}${preparation.findings === "pending" ? '<p>Findings audit pending.</p>' : ''}${["briefing", "steps", "findings"].filter(part => preparation[part] === "failed").map(part => `<p>${esc(part)} preparation failed: ${esc(preparation[`${part}Error`] ?? "Retry to continue.")}</p>`).join("")}${failed && options.onRetry ? '<button type="button" class="button secondary" data-briefing-retry>Retry preparation</button>' : ''}</aside>` : "";
    const identity = `${nextDocument ? `${nextDocument.id}:${nextDocument.fingerprint}:${Boolean(nextDocument.outdated)}` : value?.outline ? "legacy" : "empty"}:${hasTour}:${JSON.stringify(preparation)}`;
    if (identity === rendered) { session = value; document = nextDocument; renderChips(); return; }
    finishSlide?.();
    rememberAnchor(); saveReadingState();
    const sameDocument = document?.id === nextDocument?.id && document?.fingerprint === nextDocument?.fingerprint;
    session = value; document = nextDocument;
    if (!sameDocument) {
      codeRenderer?.clear(pane);
      pane.replaceChildren();
      restoreReadingState();
    }
    // The comparison lab can retain its other treatments; authored reviews and
    // offline exports use the chosen outcome-first presentation by default.
    view.classList.toggle("briefing-outcome", document?.mode === "authored" && options.outcomeFirst !== false);
    rendered = identity; const ticket = ++generation;
    codeRenderer?.clear(view);
    comparisons.clear();
    awaitingDiagrams = Boolean(document);
    const repository = value?.pullRequest?.repository ?? value?.comparison.repositoryName ?? "";
    const branch = value?.pullRequest?.headRefName ?? value?.comparison.branch ?? "detached";
    restoreWidthPreference();
    syncDiffView();
    const controls = (label, name, values, selected) => `<div class="briefing-code-controls" role="group" aria-label="${label}">${values.map(value => `<button type="button" class="briefing-layout-button" data-briefing-${name}="${value}" aria-pressed="${value === selected}">${value[0].toUpperCase() + value.slice(1)}</button>`).join("")}</div>`;
    const tools = (picker = "") => `<div class="briefing-reader-tools" role="group" aria-label="Briefing layout">${picker}${controls("Diff layout", "layout", ["split", "unified"], codeView.layout)}${controls("Long lines", "wrap", ["scroll", "wrap"], codeView.wrap)}<button type="button" class="briefing-layout-button" data-briefing-wide aria-pressed="${wide}" title="${wide ? "Use the standard reading width" : "Use a wider reading column"}">Wide briefing</button></div>`;
    const heading = `<header class="briefing-heading"><div class="eyebrow">${esc(repository)} · ${esc(branch)} · Briefing</div><h1>${esc(document?.title ?? value?.outline?.title ?? "Understand this change")}</h1></header>`;
    view.classList.remove("briefing-paged", "briefing-at-start");
    if (!document) {
      view.innerHTML = tools() + heading + progress + `<p>${esc(value?.outline?.summary ?? "Prepare a walkthrough to explore the intent, behavior, and design of this change.")}</p><button type="button" class="button primary" data-briefing-generate ${preparation?.briefing === "pending" ? "disabled" : ""}>${preparation?.briefing === "pending" ? "Preparing briefing…" : value?.outline ? "Generate Briefing" : "Prepare walkthrough"}</button>`;
      outline.innerHTML = '<p class="muted">Briefing</p>'; renderInspector(); return;
    }
    outline.innerHTML = `<div class="eyebrow">In this change</div><nav aria-label="Briefing sections">${document.sections.map(s => action(s.title, `data-briefing-section="${esc(s.id)}"`)).join("")}</nav><p class="briefing-version">${document.mode === "overview" ? "Basic overview · from saved tour" : "Authored walkthrough"}</p><button type="button" class="text-button" data-briefing-generate>Regenerate Briefing</button>${document.outdated ? '<p role="status" class="briefing-stale">Source or intent changed. This is the saved snapshot.</p>' : ''}`;
    narrativeEvidence = [];
    const firstCitations = new Map();
    const evidence = new Map(document.evidence.map(e => [e.id, e]));
    const sections = document.sections;
    const first = sections[0]?.blocks[0];
    const summary = view.classList.contains("briefing-outcome");
    const promoteLead = summary && first?.kind === "prose" && sections[0].blocks.length > 1;
    const canPage = summary && view.id === "briefing-view" && sections.length;
    const mode = canPage ? '<button type="button" class="briefing-layout-button" data-briefing-mode>Pages</button>' : "";
    const picker = sections.length > 1 || canPage ? `<select aria-label="Jump to section" class="briefing-section-picker">${summary ? '<option value="summary">Summary</option>' : ""}${sections.map((section, i) =>
      `<option value="briefing-section-${esc(section.id)}">${i + 1}. ${esc(section.title)}</option>`).join("")}</select>` : "";
    const story = sections.map((section, index) => {
      const opening = index === 0;
      const passages = briefingPassages(section.blocks, evidence, firstCitations);
      const content = sectionHtml(opening && promoteLead ? passages.slice(1) : passages, opening && !promoteLead);
      const number = String(index + 1).padStart(2, "0");
      return `<section id="briefing-section-${esc(section.id)}" class="briefing-section${opening ? " briefing-opening" : ""}"><h2 tabindex="-1"><span aria-hidden="true">${number}</span>${esc(section.title)}</h2>${content}</section>`;
    }).join("");
    const intro = summary ? openingScene(repository, branch, promoteLead ? first : null) : heading;
    const pager = canPage ? `<nav class="briefing-pager" aria-label="Briefing pages">
      <span aria-live="polite"></span>
      <button class="button secondary" type="button" data-page-back>Previous</button>
      <button class="button primary" type="button" data-page-next>Next</button>
    </nav>` : "";
    view.innerHTML = progress + intro + tools(mode + picker) + story + (hasTour ? '<footer class="briefing-tour"><p>Continue to the Changes tab for a guided tour of the code.</p><button type="button" class="button secondary" data-briefing-tour>Open code tour</button></footer>' : "");
    if (canPage) {
      outline.querySelector("nav").insertAdjacentHTML("afterbegin", action("Summary", "data-briefing-summary"));
      view.insertAdjacentHTML("beforeend", pager);
      if (pageId) showPage(pageId, false);
    }
    renderInspector(); renderChips(); restoreAnchor(); renderCode(view, narrativeEvidence); void renderDiagrams(ticket);
  }
  function openingScene(repository, branch, lead) {
    // Use the captured hunk, never a potentially newer working-tree diff.
    const excerpt = narrativeEvidence.find(e => e.diff?.available && e.diff.rows.length && !e.excerptRanges);
    const source = excerpt && document.evidence.find(e => e.id === excerpt.id && e.diff?.available);
    const card = `<header class="briefing-heading briefing-summary">
      <div class="briefing-byline">${esc(repository)} · ${esc(branch)} · Briefing</div>
      <h1>${esc(document.title)}</h1>
      ${lead ? blockHtml(lead, true) : ""}
      ${source ? `<button type="button" class="briefing-citation" data-briefing-citation="${esc(source.id)}">
        <span>${esc(source.path)} · ${lineRange(source.startLine, source.endLine)} ↘</span>
        <span>${diffCounts(source)}</span>
      </button>` : ""}
    </header>`;
    if (!source) return card;
    const rows = source.diff.rows.map(row => {
      const sign = row.kind === "addition" ? "+" : row.kind === "deletion" ? "−" : "";
      return `<span class="briefing-preview-row" data-change="${esc(row.kind)}"><i>${row.newLine ?? row.oldLine ?? ""}</i><b>${sign}</b><span>${esc(row.content)}</span></span>`;
    }).join("");
    return `<div class="briefing-scene">
      <div class="briefing-file-bar">
        <span><strong>Saved diff</strong> ${esc(source.path)}</span>
        <button type="button" class="text-button" data-briefing-peek aria-expanded="false" aria-controls="briefing-preview-${readerId}">Show code</button>
      </div>
      <div class="briefing-layers">
        <pre id="briefing-preview-${readerId}" class="briefing-preview" tabindex="0" inert><code>${rows}</code></pre>
        ${card}
      </div>
      <div class="briefing-continue">
        <span>${document.sections.length} ${document.sections.length === 1 ? "section" : "sections"}</span>
        <button type="button" class="button primary" data-briefing-read>Read briefing ↓</button>
      </div>
    </div>`;
  }
  function slidePage(from, to, forward) {
    // Both cards share one grid cell. Only the destination is interactive.
    from.classList.add("briefing-leaving");
    from.inert = true;
    const left = "translateX(calc(-100% - 24px))";
    const right = "translateX(calc(100% + 24px))";
    const timing = { duration: 320, easing: "cubic-bezier(.22,.7,.25,1)", fill: "both" };
    const exit = from.animate({ transform: ["none", forward ? left : right] }, timing);
    const enter = to.animate({ transform: [forward ? right : left, "none"] }, timing);
    finishSlide = enter.onfinish = () => {
      enter.onfinish = null;
      enter.cancel();
      exit.cancel();
      from.classList.remove("briefing-leaving");
      from.inert = false;
      finishSlide = null;
    };
  }
  function showPage(id, navigate = true) {
    finishSlide?.();
    const sections = [...view.querySelectorAll(".briefing-section")];
    const previous = sections.findIndex(section => section.id === pageId);
    const animate = navigate && paged() && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    const index = sections.findIndex(section => section.id === id);
    const summary = index < 0;
    pageId = summary ? "summary" : id;
    const inspected = inspection?.blockId && blockFor(inspection.blockId);
    if (inspected?.diagramId && !document.sections[index]?.blocks.includes(inspected)) {
      inspection = selected = null;
      renderInspector();
      highlight();
    }
    view.classList.add("briefing-paged");
    view.classList.toggle("briefing-at-start", summary);
    sections.forEach((section, i) => section.classList.toggle("briefing-current", i === index));
    view.querySelector("[data-briefing-mode]").textContent = "Full document";
    const pager = view.querySelector(".briefing-pager");
    pager.querySelector("span").textContent = summary ? `${sections.length} ${sections.length === 1 ? "section" : "sections"}` : `Section ${index + 1} of ${sections.length}`;
    pager.querySelector("[data-page-back]").hidden = summary;
    pager.querySelector("[data-page-next]").textContent = summary ? "Read briefing →" : index === sections.length - 1 ? "Summary" : "Next →";
    if (navigate) {
      userNavigation();
      scroll.scrollTop = 0;
      if (!summary) sections[index].scrollTop = 0;
      saveReadingState();
    }
    if (animate && previous !== index) {
      const cover = view.querySelector(":scope > :is(.briefing-scene, .briefing-heading)");
      cover.classList.add("briefing-visited");
      slidePage(sections[previous] ?? cover, sections[index] ?? cover, index > previous);
    }
    updateOutline();
  }
  function goToSection(id) {
    if (paged()) return showPage(id);
    if (id === "summary") { userNavigation(); scroll.scrollTop = 0; return; }
    const target = view.querySelector("#" + CSS.escape(id));
    if (!target) return;
    userNavigation();
    scroll.scrollTop += target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - (view.querySelector(".briefing-reader-tools")?.offsetHeight ?? 0) - 24;
  }
  view.addEventListener("change", event => {
    if (event.target.matches(".briefing-section-picker")) goToSection(event.target.value);
  });
  const lineRange = (start, end) => start === end ? `L${start}` : `L${start}–${end}`;
  const sourceVersion = e => e.side === "old" ? "Before this change" : "After this change";
  function revisionLink(e, label, attrs = "") {
    if (!options.loadFullSource) return `<span${attrs}>${label}</span>`;
    const side = e.side === "old" ? "Before" : "After";
    return `<button type="button" class="briefing-range-link" data-briefing-revision="${esc(e.id)}" aria-controls="${esc(pane.id)}" aria-expanded="false" title="Show ${side} in Evidence"${attrs}>${label}</button>`;
  }
  function focusedExcerpt(ranges) {
    const diffRows = citedBriefingDiff(ranges);
    if (diffRows) return { ...ranges[0], diff: { ...ranges[0].diff, rows: diffRows } };
    const lines = new Map();
    for (const e of ranges) e.quote.split("\n").forEach((content, i) => lines.set(e.startLine + i, content));
    const excerptRows = [];
    let previous;
    for (const [line, content] of [...lines].sort(([a], [b]) => a - b)) {
      if (previous !== undefined && line > previous + 1) excerptRows.push({ kind: "meta", content: `${lineRange(previous + 1, line - 1)} omitted` });
      excerptRows.push({ kind: "source", line, content });
      previous = line;
    }
    return { ...ranges[0], excerptRows, excerptRanges: ranges };
  }
  function excerptQuestions(group, label = "Ask about this excerpt") {
    if (!options.onAsk) return "";
    if (group.length === 1) return action("Ask", `data-briefing-ask="${esc(group[0].block.id)}" aria-label="${esc(label)}"`);
    const choices = group.map(({ block, e }) => action(`Ask about ${lineRange(e.startLine, e.endLine)}`, `data-briefing-ask="${esc(block.id)}"`));
    return `<details class="briefing-range-questions"><summary>Ask</summary>${choices.join("")}</details>`;
  }
  function excerptHeading(group, { paired = false, fullPath = false } = {}) {
    const { e } = group[0];
    const path = fullPath || e.kind === "document" ? e.path : e.path.split("/").at(-1);
    const file = fileLabel(e, path);
    const version = sourceVersion(e);
    const versionLabel = paired ? `<strong>${version}</strong>` : version;
    const ranges = group.map(({ block, e: range }, i) => {
      const label = lineRange(range.startLine, range.endLine);
      const target = i ? ` data-briefing-block="${esc(block.id)}"` : "";
      return revisionLink(range, i ? label : `${versionLabel} · ${label}`, target);
    }).join(", ");
    const open = options.loadFullSource ? action("Open full file", `data-briefing-file="${esc(e.id)}"${paired ? ` aria-label="Open full file · ${esc(path)} · ${version}"` : ""}`) : "";
    const provenance = e.kind === "document" ? "Documentary evidence · " : "";
    const ask = excerptQuestions(group, paired ? `Ask about ${path} · ${version}` : undefined);
    return `<header class="briefing-excerpt-heading"><span class="briefing-source-label">${provenance}${file} · ${ranges}</span>${open}${ask}</header>`;
  }
  function comparisonHeading(passage, source) {
    const before = passage.before.e, after = passage.after.e;
    if (codeView.layout === "unified" && before.path === after.path) {
      const path = after.kind === "document" ? after.path : after.path.split("/").at(-1);
      const range = e => {
        const label = `${e.side === "old" ? "Before" : "After"} ${lineRange(e.startLine, e.endLine)}`;
        return revisionLink(e, label);
      };
      const ask = options.onAsk ? action("Ask", `data-briefing-ask="${esc(passage.before.block.id)}" data-briefing-ask-with="${esc(passage.after.block.id)}" aria-label="Ask about this change"`) : "";
      const provenance = after.kind === "document" ? "Documentary evidence · " : "";
      return `<header class="briefing-excerpt-heading briefing-inline-ranges"><span class="briefing-source-label">${provenance}${fileLabel(after, path)}</span><span class="briefing-inline-counts">${diffCounts(source, true)}</span><span class="briefing-inline-links">${range(before)} <span aria-hidden="true">→</span> ${range(after)}</span>${ask}</header>`;
    }
    const fullPath = before.path !== after.path && before.path.split("/").at(-1) === after.path.split("/").at(-1);
    return [passage.before, passage.after].map(c => excerptHeading([c], { paired: true, fullPath })).join("") + diffSummary(source);
  }
  function sectionHtml(passages, opening) {
    return passages.map((passage, i) => {
      if (passage.kind === "block") return blockHtml(passage.block, opening && i === 0);
      if (passage.kind === "revisit") {
        const { block, e } = passage.citation;
        const label = `Revisit ${e.path.split("/").at(-1)} · ${sourceVersion(e)} · ${lineRange(e.startLine, e.endLine)}`;
        return `<div class="briefing-block briefing-repeat" data-briefing-block="${esc(block.id)}">${action(label, `data-briefing-revisit="${esc(passage.target)}"`)}${excerptQuestions([passage.citation])}</div>`;
      }
      let source, block, heading;
      if (passage.kind === "comparison") {
        const before = passage.before.e, after = passage.after.e;
        source = { ...after, excerptRanges: [before, after], diff: { available: true, oldPath: before.path, newPath: after.path, rows: compareBriefingExcerpts(before, after) } };
        block = passage.after.block;
        comparisons.set(block.id, { passage, source });
        heading = `<div class="briefing-comparison-sources" data-briefing-comparison="${esc(block.id)}" data-briefing-block="${esc(passage.before.block.id)}">${comparisonHeading(passage, source)}</div>`;
      } else {
        source = focusedExcerpt(passage.citations.map(item => item.e));
        block = passage.citations[0].block;
        heading = excerptHeading(passage.citations);
      }
      narrativeEvidence.push(source);
      return `<article class="briefing-block briefing-source briefing-excerpt" data-briefing-block="${esc(block.id)}" data-evidence-id="${esc(source.id)}" tabindex="-1">${heading}${sourceCodeHtml(source)}</article>`;
    }).join("");
  }
  function blockHtml(b, lead = false) {
    const attrs = `data-briefing-block="${esc(b.id)}"`;
    const ask = action("Ask", `data-briefing-ask="${esc(b.id)}" aria-label="Ask about ${b.kind === "prose" ? "this passage" : b.kind === "source" ? "this code excerpt" : `this ${b.kind}`}"`);
    if (b.kind === "prose") return `<article class="briefing-block briefing-prose${lead ? " briefing-lead" : ""}" ${attrs}>${b.basis === "inferred" ? '<span class="briefing-basis">Inference</span>' : ""}<p data-briefing-text>${esc(b.text)}</p><div class="briefing-block-actions">${ask}</div></article>`;
    if (b.kind === "example") return `<article class="briefing-block briefing-example" ${attrs}><header class="briefing-excerpt-heading"><span class="briefing-basis">Illustrative example${b.language ? ` · ${esc(b.language)}` : ""}</span>${ask}</header><pre data-briefing-text><code>${esc(b.text)}</code></pre></article>`;
    if (b.kind === "source") {
      const e = document.evidence.find(e => e.id === b.evidenceId);
      return `<article class="briefing-block briefing-source briefing-excerpt" ${attrs} data-evidence-id="${esc(b.evidenceId)}"><header class="briefing-excerpt-heading"><span class="briefing-source-label">${e ? sourceLabel(e) : "Source unavailable"}</span>${ask}</header>${sourceCodeHtml(e)}</article>`;
    }
    const d = diagramFor(b);
    return `<figure class="briefing-block briefing-diagram" ${attrs}><figcaption><div><span class="eyebrow">${esc(d?.family)}${d?.outdated ? " · saved diagram, source changed" : ""}<span class="briefing-selection" aria-live="polite"></span></span><strong>${esc(d?.title)}</strong></div>${action("Inspect", `data-briefing-inspect="${esc(b.id)}"`)}${ask}</figcaption><div class="briefing-canvas ${["architecture", "domain", "call-flow"].includes(d?.family) ? "architecture-node-skin" : ""}" aria-label="${esc(d?.title)}">Rendering diagram…</div><details class="briefing-elements"><summary>${d?.family === "sequence" ? "Sequence messages" : "Diagram elements"} (${d?.elements.length ?? 0})</summary><div>${(d?.elements ?? []).map(e => `<button type="button" data-briefing-element="${esc(e.id)}" data-block-id="${esc(b.id)}">${esc(e.label)}</button>`).join("")}</div></details></figure>`;
  }
  async function renderDiagrams(ticket) {
    for (const b of blocks().filter(b => b.kind === "diagram")) {
      if (generation !== ticket) return;
      const d = diagramFor(b), box = view.querySelector(`[data-briefing-block="${CSS.escape(b.id)}"] .briefing-canvas`);
      if (!box || !d) continue;
      try {
        if (d.family === "call-flow") {
          box.innerHTML = `<div class="call-tree">${window.renderCallTree(d.ir, "changes")}</div>`;
          for (const el of box.querySelectorAll("[data-node-id], [data-edge-id]")) bindElement(el, b.id, el.dataset.nodeId ?? el.dataset.edgeId);
        } else {
          const url = await options.diagramUrl?.(document, d);
          const html = url ? undefined : await options.diagramHtml?.(document, d);
          if (generation !== ticket) return;
          if (!url && !html) throw new Error("Saved diagram viewer unavailable.");
          const frame = window.document.createElement("iframe");
          frame.className = "briefing-diagram-frame";
          if (["architecture", "domain"].includes(d.family) && d.elements.filter(e => e.kind === "components").length <= 4) {
            frame.classList.add("briefing-small-map");
          }
          frame.dataset.briefingDiagram = b.id;
          frame.title = `${d.family}: ${d.title}`;
          frame.dataset.mapTitle = d.title;
          frame.setAttribute("sandbox", "allow-scripts allow-downloads");
          frame.referrerPolicy = "no-referrer";
          if (url) frame.src = url;
          else frame.srcdoc = html;
          box.replaceChildren(frame);
        }
      } catch { box.textContent = "Diagram preview unavailable. Explore its saved elements below."; }
    }
    if (generation !== ticket) return;
    awaitingDiagrams = false;
    highlight(); restoreAnchor(); revealSelectedEvidence();
  }
  function bindElement(el, blockId, elementId) {
    const element = diagramFor(blockFor(blockId))?.elements.find(e => e.id === elementId);
    if (!element) return;
    el.closest("svg")?.removeAttribute("aria-hidden");
    el.dataset.briefingElement = elementId; el.dataset.blockId = blockId;
    el.setAttribute("tabindex", "0"); el.setAttribute("role", "button");
    el.setAttribute("aria-label", element.label);
    el.addEventListener("keydown", event => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); event.stopPropagation(); inspect(blockId, elementId); } });
  }
  function fileLabel(e, label) {
    return e.available && options.onChanges
      ? `<button type="button" class="briefing-file-link" data-briefing-source="${esc(e.id)}" aria-label="Open ${esc(e.path)} in Changes" title="${esc(e.path)} · Open in Changes">${esc(label)}</button>`
      : `<span title="${esc(e.path)}">${esc(label)}</span>`;
  }
  function sourceLabel(e) {
    const diff = e.kind === "code" ? e.diff : undefined;
    const path = diff?.available && diff.oldPath && diff.newPath && diff.oldPath !== diff.newPath ? `${diff.oldPath} → ${diff.newPath}` : e.path;
    const file = fileLabel(e, path);
    if (e.excerptRows) return `${file} · ${sourceVersion(e)} · ${lineRange(e.startLine, e.endLine)}`;
    if (e.kind === "code") {
      return `${file} · diff`;
    }
    return `${esc(e.kind === "document" ? "Documentary evidence · " : "")}${file}:${e.startLine}–${e.endLine} · ${sourceVersion(e)}`;
  }
  function sourceLines(e) {
    return e.diff?.available ? e.diff.rows.map(r => r.content) : e.quote.split("\n");
  }
  function codeRowsHtml(e, layout, tokens, oldTokens = tokens) {
    if (e.excerptRows) return e.excerptRows.map((row, i) => row.kind === "meta" ? `<span class="briefing-diff-note">${esc(row.content)}</span>` : `<span class="briefing-code-line" data-source-line="${row.line}"><span class="briefing-diff-number" aria-hidden="true">${row.line}</span><span class="briefing-line-content">${tokens?.[i] ? tokens[i].map(token => options.tokenHtml(token)).join("") : esc(row.content)}</span></span>`).join("");
    if (!e.diff?.available) return e.quote.split("\n").map((line, i) => `<span class="briefing-code-line"><span class="briefing-line-number">${e.startLine + i}</span>${tokens?.[i] ? tokens[i].map(token => options.tokenHtml(token)).join("") : esc(line)}</span>`).join("");
    const content = (i, side) => {
      const line = (side === "old" ? oldTokens : tokens)?.[i];
      return line ? line.map(token => options.tokenHtml(token)).join("") : esc(e.diff.rows[i].content);
    };
    if (layout === "split") {
      const pairs = [];
      for (let i = 0; i < e.diff.rows.length;) {
        const row = e.diff.rows[i];
        if (row.kind === "context" || row.kind === "meta") { pairs.push([i, i]); i++; continue; }
        const old = [], next = [];
        while (i < e.diff.rows.length && !["context", "meta"].includes(e.diff.rows[i].kind)) {
          (e.diff.rows[i].kind === "deletion" ? old : next).push(i++);
        }
        for (let n = 0; n < Math.max(old.length, next.length); n++) pairs.push([old[n], next[n]]);
      }
      const sideHtml = (i, side) => {
        if (i === undefined) return '<span class="briefing-split-empty" aria-hidden="true"></span>';
        const row = e.diff.rows[i];
        if (row.kind === "meta") return `<span class="briefing-diff-note">${esc(row.content)}</span>`;
        return `<span class="briefing-code-line briefing-${row.kind}" data-diff-kind="${row.kind}" data-old-line="${row.oldLine ?? ""}" data-new-line="${row.newLine ?? ""}"><span class="briefing-diff-number">${row[side === "old" ? "oldLine" : "newLine"] ?? ""}</span><span class="briefing-diff-sign">${row.kind === "addition" ? "+" : row.kind === "deletion" ? "−" : " "}</span><span class="briefing-line-content">${content(i, side)}</span></span>`;
      };
      return `<span class="briefing-split-columns" style="--briefing-row-count:${pairs.length}">${["old", "new"].map((side, index) => `<span class="briefing-diff-column" data-diff-side="${side}" aria-label="${side === "old" ? "Before" : "After"} code">${pairs.map(pair => sideHtml(pair[index], side)).join("")}</span>`).join("")}</span>`;
    }
    return e.diff.rows.map((row, i) => {
      if (row.kind === "meta") return `<span class="briefing-diff-note">${esc(row.content)}</span>`;
      return `<span class="briefing-code-line briefing-${row.kind}" data-diff-kind="${row.kind}" data-old-line="${row.oldLine ?? ""}" data-new-line="${row.newLine ?? ""}"><span class="briefing-diff-number" title="Before">${row.oldLine ?? ""}</span><span class="briefing-diff-number" title="After">${row.newLine ?? ""}</span><span class="briefing-diff-sign">${row.kind === "addition" ? "+" : row.kind === "deletion" ? "−" : " "}</span><span class="briefing-line-content">${content(i)}</span></span>`;
    }).join("");
  }
  function diffCounts(e, compact = false) {
    const rows = e.diff.rows;
    const added = rows.filter(r => r.kind === "addition").length, removed = rows.filter(r => r.kind === "deletion").length;
    if (!added && !removed) return e.excerptRanges ? "Identical excerpts" : "Unchanged context";
    return [(!compact || added) && `<span class="briefing-diff-added">+${added}</span>`, (!compact || removed) && `<span class="briefing-diff-removed">−${removed}</span>`].filter(Boolean).join(" ") + (rows.some(r => r.kind === "meta" && r.content.startsWith("… ")) ? " shown" : "");
  }
  function diffSummary(e) {
    return `<div class="briefing-diff-summary">${e.excerptRanges ? '<span class="briefing-diff-title">Excerpt diff</span>' : ""}<span>${diffCounts(e)}</span></div>`;
  }
  function sourceCodeHtml(e, root = view) {
    if (!e?.available) return `<p class="muted">${esc(e?.reason ?? "Source unavailable")}</p>`;
    if (e.excerptRows) return `<pre class="briefing-diff briefing-cited-code" aria-label="Source excerpt · ${sourceVersion(e)}"><code>${codeRowsHtml(e, layoutFor(root))}</code></pre>`;
    if (!e.diff?.available) {
      if (e.kind === "document") return `<pre><code>${codeRowsHtml(e, layoutFor(root))}</code></pre>`;
      return `<p class="muted">${esc(e.diff?.reason ?? "Diff unavailable in this saved Briefing. Regenerate the Briefing to capture it.")}</p>`;
    }
    const paired = Boolean(e.excerptRanges);
    return `${paired ? "" : diffSummary(e)}<pre class="briefing-diff" aria-label="${paired ? "Diff of cited excerpts" : "Before and after code diff"}"><code>${codeRowsHtml(e, layoutFor(root))}</code></pre>`;
  }
  function renderHighlightedFile(body, evidence, { text, tokens }) {
    const lines = text.split(/\r?\n/);
    if (lines.at(-1) === "" && evidence.endLine < lines.length) lines.pop();
    function chunk(first, last, cited = false) {
      if (first > last) return "";
      const rows = lines.slice(first - 1, last).map((line, i) => {
        const code = tokens?.[first - 1 + i]?.map(token => options.tokenHtml(token)).join("") ?? esc(line);
        return `<span class="briefing-file-line"><span aria-hidden="true" class="briefing-file-gutter">${first + i}</span><span class="briefing-line-content">${code}</span></span>`;
      });
      return `<span class="briefing-file-chunk${cited ? " briefing-cited-lines" : ""}">${rows.join("")}</span>`;
    }
    body.innerHTML = `<pre><code>${chunk(1, evidence.startLine - 1)}${chunk(evidence.startLine, evidence.endLine, true)}${chunk(evidence.endLine + 1, lines.length)}</code></pre>`;
    const cited = body.querySelector(".briefing-cited-lines");
    body.scrollTop += cited.getBoundingClientRect().top - body.getBoundingClientRect().top - body.clientHeight / 3;
  }
  const fileBody = '<div class="briefing-file-body" tabindex="0" role="region" aria-label="Full file"><p role="status">Loading file…</p></div>';
  function openFullFile(e, opener) {
    const dialog = window.document.createElement("dialog");
    dialog.className = "briefing-full-file";
    dialog.classList.toggle("briefing-wrap", codeView.wrap === "wrap");
    dialog.setAttribute("aria-labelledby", `briefing-file-title-${readerId}`);
    dialog.innerHTML = `<header><div><h2 id="briefing-file-title-${readerId}">${esc(e.path.split("/").at(-1))}</h2><span class="briefing-source-label">${esc(e.path)} · ${sourceVersion(e)} · ${lineRange(e.startLine, e.endLine)}</span></div><button type="button" class="button secondary" autofocus>Back to briefing</button></header>${fileBody}`;
    dialog.querySelector("button").onclick = () => dialog.close();
    dialog.setAttribute("closedby", "any");
    if (!("closedBy" in dialog)) {
      const onBackdrop = event => {
        if (event.target !== dialog) return false;
        const { left, right, top, bottom } = dialog.getBoundingClientRect();
        return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
      };
      let pressedOutside = false;
      dialog.addEventListener("pointerdown", event => { pressedOutside = event.button === 0 && onBackdrop(event); });
      dialog.addEventListener("pointercancel", () => { pressedOutside = false; });
      dialog.addEventListener("click", event => {
        if (pressedOutside && onBackdrop(event)) dialog.close();
        pressedOutside = false;
      });
    }
    dialog.addEventListener("close", () => {
      codeRenderer?.clear(dialog);
      dialog.remove();
      if (opener.isConnected) opener.focus({ preventScroll: true });
    }, { once: true });
    window.document.body.append(dialog);
    dialog.showModal();
    void loadFile(dialog.querySelector(".briefing-file-body"), e, () => dialog.close());
  }
  async function loadFile(body, e, close) {
    const documentId = document.id;
    const status = body.querySelector("[role=status]");
    try {
      const monaco = codeRenderer?.wantsMonaco();
      const file = await options.loadFullSource(documentId, e.id, !monaco);
      if (!body.isConnected) return;
      if (!monaco) { renderHighlightedFile(body, e, file); return; }
      body.classList.add("briefing-file-monaco");
      codeRenderer.openFile(body, e, file.text, {
        ready() { status.remove(); },
        close,
        async failed() {
          if (!body.isConnected) return;
          status.className = "briefing-code-notice";
          status.textContent = "Monaco is unavailable. Showing the saved file.";
          body.before(status);
          const highlighted = await options.loadFullSource(documentId, e.id, true).catch(() => file);
          if (!body.isConnected) return;
          body.classList.remove("briefing-file-monaco");
          renderHighlightedFile(body, e, highlighted);
        },
      });
    } catch (error) {
      if (body.isConnected) status.textContent = error.message;
    }
  }
  function evidenceHtml(e, reason) {
    if (!e) return `<p class="muted">${esc(reason ?? "No verified source binding is available for this element.")}</p>`;
    return `<div class="briefing-source" data-evidence-id="${esc(e.id)}"><div class="briefing-source-label">${sourceLabel(e)}</div>${sourceCodeHtml(e, pane)}${e.available ? action("Open in Changes", `data-briefing-source="${esc(e.id)}"`) : ""}</div>`;
  }
  function inspectorHeader(eyebrow, title, actions = "") {
    const collapsed = toolsCollapsed();
    pane.classList.toggle("briefing-pane-collapsed", collapsed);
    const label = `${collapsed ? "Expand" : "Collapse"} evidence pane`;
    return `<header><div><span class="eyebrow">${esc(eyebrow)}</span><h2>${esc(title)}</h2></div>${actions}${options.closeTools ? `<button type="button" class="briefing-pane-toggle" data-briefing-toggle-tools aria-expanded="${!collapsed}" aria-label="${label}" title="${label}">${collapsed ? "‹" : "›"}</button>` : ""}</header>`;
  }
  function syncRevisionLinks() {
    const revisions = inspection?.revisions;
    const visible = revisions && !toolsCollapsed() && pane.getClientRects().length;
    const selector = revisions ? "[data-briefing-revision]" : '[data-briefing-revision][aria-expanded="true"]';
    for (const link of view.querySelectorAll(selector)) {
      const current = visible && inspection.excerptId === link.closest(".briefing-excerpt").dataset.briefingBlock;
      link.setAttribute("aria-expanded", String(Boolean(current && Object.values(revisions).includes(link.dataset.briefingRevision))));
    }
  }
  function loadVisibleRevisions() {
    if (!active || !inspection?.revisions) return;
    for (const card of pane.querySelectorAll(".briefing-revision[data-pending]")) {
      const side = card.dataset.revisionSide;
      const body = card.querySelector(".briefing-file-body");
      if (!body.clientHeight || inspection.revisions[side] !== card.dataset.revisionId) continue;
      delete card.dataset.pending;
      const e = document.evidence.find(item => item.id === card.dataset.revisionId);
      void loadFile(body, e, () => closeRevision(side));
    }
  }
  function preserveFileCitation(card) {
    const body = card.querySelector(".briefing-file-body");
    const cited = body.querySelector(".briefing-cited-lines");
    if (!cited) return codeRenderer?.preserveFileCitation(body);
    const offset = () => cited.getBoundingClientRect().top - body.getBoundingClientRect().top;
    if (offset() < 0 || offset() >= body.clientHeight) return;
    return () => {
      const top = offset(), height = cited.offsetHeight;
      if (top < 0 || top + height > body.clientHeight) {
        body.scrollTop += top - Math.max(0, (body.clientHeight - height) / 2);
      }
    };
  }
  function renderRevisionPane() {
    const { excerptId, revisions } = inspection;
    const pair = comparisons.get(excerptId)?.passage;
    const other = pair && [pair.before.e, pair.after.e].find(e => !revisions[e.side]);
    const showOther = other ? action(other.side === "old" ? "Show Before" : "Show After", `data-briefing-revision="${esc(other.id)}"`) : "";
    const header = inspectorHeader("Evidence", "File revisions", showOther);
    let stack = pane.querySelector(".briefing-revisions");
    if (!stack) {
      codeRenderer?.clear(pane);
      pane.innerHTML = header + '<div class="briefing-revisions"></div>';
      stack = pane.querySelector(".briefing-revisions");
    } else {
      pane.firstElementChild.outerHTML = header;
    }
    // A short file can fit in the full pane with its citation near the bottom.
    // Keep that citation visible when the pane halves, unless the reader scrolled away.
    const keepCitation = stack.children.length === 1 && revisions.old && revisions.new
      ? preserveFileCitation(stack.firstElementChild) : null;
    const renderer = codeRenderer?.wantsMonaco() ? "monaco" : "current";
    for (const side of ["old", "new"]) {
      const id = revisions[side];
      const current = stack.querySelector(`[data-revision-side="${side}"]`);
      if (current && current.dataset.revisionId === id && current.dataset.renderer === renderer) continue;
      if (current) { codeRenderer?.clear(current); current.remove(); }
      if (!id) continue;
      const e = document.evidence.find(item => item.id === id);
      const version = side === "old" ? "Before" : "After";
      const card = window.document.createElement("section");
      card.className = "briefing-revision";
      card.dataset.revisionSide = side;
      card.dataset.revisionId = id;
      card.dataset.renderer = renderer;
      card.dataset.pending = "";
      card.setAttribute("aria-label", `${version} · ${e.path}`);
      card.innerHTML = `<header>
        <h3>${version} <span>${lineRange(e.startLine, e.endLine)}</span></h3>
        ${action("Open full file", `data-briefing-file="${esc(id)}" aria-label="Open full file · ${version}"`)}
        <button type="button" class="briefing-revision-close" data-briefing-close-revision="${side}" aria-label="Close ${version} revision" title="Close ${version} revision">×</button>
        <span class="briefing-source-label" title="${esc(e.path)}">${esc(e.path)}</span>
      </header>${fileBody}`;
      // Insert only the new side. Moving the other iframe would reload its editor.
      if (side === "old") stack.prepend(card); else stack.append(card);
    }
    keepCitation?.();
    loadVisibleRevisions();
    syncRevisionLinks();
  }
  function closeRevision(side) {
    if (!inspection?.revisions?.[side]) return;
    const { excerptId, revisions } = inspection;
    const excerpt = view.querySelector(`.briefing-excerpt[data-briefing-block="${CSS.escape(excerptId)}"]`);
    const link = excerpt?.querySelector(`[data-briefing-revision="${CSS.escape(revisions[side])}"]`);
    delete revisions[side];
    if (!revisions.old && !revisions.new) inspection = null;
    renderInspector();
    saveReadingState();
    if (pane.closest("dialog[open]")) {
      if (inspection) pane.querySelector("[data-briefing-close-revision]")?.focus({ preventScroll: true });
      else options.closeTools?.();
    } else link?.focus({ preventScroll: true });
  }
  function inspectRevision(e, el) {
    const excerptId = el.closest(".briefing-excerpt")?.dataset.briefingBlock ?? inspection?.excerptId;
    if (!excerptId) return;
    const inPane = pane.contains(el);
    if (inspection?.excerptId !== excerptId) inspection = { excerptId, revisions: {} };
    if (inspection.revisions[e.side] === e.id && !toolsCollapsed() && pane.querySelector(".briefing-revisions")?.getClientRects().length) {
      closeRevision(e.side); return;
    }
    inspection.revisions[e.side] = e.id;
    selected = null;
    if (toolsCollapsed()) rememberAnchor();
    openTools();
    renderRevisionPane();
    highlight();
    if (inPane) pane.querySelector(`[data-briefing-close-revision="${e.side}"]`)?.focus({ preventScroll: true });
    saveReadingState();
  }
  function diagramEvidenceHtml(element) {
    if (!element.evidenceIds.length) return evidenceHtml(null, element.sourceReview?.reason);
    const sources = element.evidenceIds.map(id => evidenceHtml(document.evidence.find(e => e.id === id))).join("");
    return sources + (element.sourceReview?.status === "limit" ? evidenceHtml(null, element.sourceReview.reason) : "");
  }
  function renderInspector() {
    if (inspection?.revisions) { renderRevisionPane(); return; }
    syncRevisionLinks();
    codeRenderer?.clear(pane);
    if (!inspection) { pane.innerHTML = inspectorHeader("Evidence", "Explore this change") + '<div class="briefing-evidence-scroll"><p class="muted">Inspect a passage, diagram, or source citation to see its evidence here.</p></div>'; return; }
    if (inspection.frozen) {
      const i = inspection.frozen;
      pane.innerHTML = inspectorHeader("Saved question context", i.label) + `<div class="briefing-evidence-scroll"><p class="briefing-quotation">${esc(i.text)}</p>${inspectorEvidence().map(evidenceHtml).join("")}</div>`; renderCode(); return;
    }
    const b = inspection.evidenceId ? { kind: "source", evidenceId: inspection.evidenceId } : blockFor(inspection.blockId);
    const d = diagramFor(b);
    if (!b) { pane.innerHTML = inspectorHeader("Evidence", "Saved inspection") + '<p>This inspected item belongs to an earlier Briefing. Attached question context is retained.</p>'; return; }
    const title = d?.title ?? (b.kind === "source" ? "Source citation" : "Selected passage");
    let content;
    if (d) content = d.elements.map((e, index) => `<article class="briefing-evidence-card" data-evidence-element="${esc(e.id)}" data-block-id="${esc(b.id)}"><button class="briefing-card-title" type="button" data-briefing-element="${esc(e.id)}" data-block-id="${esc(b.id)}">${d.family === "sequence" ? `${index + 1}. ` : ""}${esc(e.label)}</button>${diagramEvidenceHtml(e)}${action(`Ask about ${d.family === "sequence" ? "message" : e.kind === "components" ? "component" : "element"}`, `data-briefing-ask="${esc(b.id)}" data-element-id="${esc(e.id)}"`)}</article>`).join("");
    else content = b.kind === "source" ? evidenceHtml(document.evidence.find(e => e.id === b.evidenceId)) : `${b.basis ? `<span class="briefing-basis">${esc({ stated: "Stated intent", observed: "Observed behavior", inferred: "Inference" }[b.basis])}</span>` : ""}<p class="briefing-quotation">${esc(inspection.quote ?? b.text)}</p>${action("Ask about passage", `data-briefing-ask="${esc(b.id)}"` )}`;
    pane.innerHTML = inspectorHeader(d?.family ?? "Evidence", title) + `<div class="briefing-evidence-scroll">${content}<details class="briefing-review-details"><summary>Review details</summary><p>${esc(session.comparison.repositoryName)} · ${esc(session.comparison.branch)}<br>Saved ${esc(document.createdAt)}${document.outdated ? " · outdated source or intent" : ""}</p></details></div>`;
    highlight(); renderCode();
  }
  function inspectorEvidence() {
    return inspection?.frozen?.evidence.map(e => e.kind === "code" && e.available && !e.diff ? focusedExcerpt([e]) : e) ?? document?.evidence ?? [];
  }
  function renderCode(root = pane, evidence = inspectorEvidence()) {
    void highlightEvidence(root, evidence);
    codeRenderer?.sync(root, evidence);
  }
  async function highlightEvidence(root = pane, evidence = inspectorEvidence()) {
    const captured = document;
    const sources = [...new Map(evidence.map(e => [e.id, e])).values()].filter(e => e.available && (e.excerptRows || e.kind !== "code" || e.diff?.available));
    const targets = sources.flatMap(e => [...root.querySelectorAll(`[data-evidence-id="${CSS.escape(e.id)}"] code`)].map(code => ({ e, code })));
    // Tokenize each quotation independently across omitted lines.
    const requests = new Map();
    const keys = new Map();
    for (const { e } of targets) {
      for (const part of e.excerptRanges ?? [e]) {
        const lines = e.excerptRanges ? part.quote.split("\n") : sourceLines(part);
        const key = JSON.stringify([part.path, lines]);
        keys.set(part, key);
        if (!syntaxCache.has(key) && !requests.has(key)) requests.set(key, { id: String(requests.size), path: part.path, lines });
      }
    }
    if (requests.size && options.highlight) {
      try {
        const entries = [...requests];
        const groups = await options.highlight(entries.map(([, group]) => group));
        for (const group of groups) if (group.lines) syntaxCache.set(entries[Number(group.id)][0], group.lines);
      } catch { /* Layout still works with the plain captured lines. */ }
    }
    if (captured !== document) return;
    for (const { e, code } of targets) {
      if (!code.isConnected) continue;
      let tokens = syntaxCache.get(keys.get(e)), oldTokens;
      if (e.excerptRanges) {
        const bySide = { old: new Map(), new: new Map() };
        for (const part of e.excerptRanges) syntaxCache.get(keys.get(part))?.forEach((line, i) => bySide[part.side].set(part.startLine + i, line));
        if (e.excerptRows) tokens = e.excerptRows.map(row => bySide[e.side].get(row.line));
        else {
          oldTokens = e.diff.rows.map(row => bySide.old.get(row.oldLine));
          tokens = e.diff.rows.map((row, i) => row.kind === "deletion" ? oldTokens[i] : bySide.new.get(row.newLine));
        }
      }
      code.innerHTML = codeRowsHtml(e, layoutFor(root), tokens, oldTokens);
    }
    // Token spans can change wrapped row heights after the maps have rendered.
    if (root === view) restoreAnchor();
  }
  function inspect(blockId, elementId, { quote, reveal = true } = {}) {
    const same = inspection?.blockId === blockId && !inspection.frozen;
    inspection = { blockId, elementId, quote }; selected = elementId ? { blockId, elementId } : null;
    if (!same || !elementId) renderInspector();
    highlight(); openTools();
    // Diagram selections reveal their evidence; clicks inside the evidence pane
    // only change selection, leaving the card at the reader's scroll position.
    if (reveal) revealSelectedEvidence();
    saveReadingState();
  }
  function revealSelectedEvidence() {
    if (!selected) return;
    const canvas = view.querySelector(`[data-briefing-block="${CSS.escape(selected.blockId)}"] .briefing-canvas`);
    const element = canvas?.querySelector(`[data-briefing-element="${CSS.escape(selected.elementId)}"]`);
    if (element) {
      const target = element.getBoundingClientRect(), bounds = canvas.getBoundingClientRect();
      if (target.left < bounds.left || target.right > bounds.right) canvas.scrollLeft += target.left - bounds.left - (bounds.width - target.width) / 2;
    }
    const card = pane.querySelector(`[data-evidence-element="${CSS.escape(selected.elementId)}"]`);
    const container = pane.querySelector(".briefing-evidence-scroll");
    if (card && container) container.scrollTop += card.getBoundingClientRect().top - container.getBoundingClientRect().top - 12;
  }
  function inspectEvidence(evidenceId) {
    if (!document?.evidence.some(e => e.id === evidenceId)) return;
    inspection = { evidenceId };
    selected = null;
    renderInspector();
    openTools();
    saveReadingState();
  }
  function highlight() {
    for (const label of view.querySelectorAll(".briefing-selection")) {
      const blockId = label.closest("figure").dataset.briefingBlock;
      const element = blockId === selected?.blockId
        ? diagramFor(blockFor(selected.blockId))?.elements.find(e => e.id === selected.elementId) : null;
      label.textContent = element ? " · Selected — " + element.label : "";
    }
    for (const el of view.querySelectorAll("[data-briefing-element]")) { const current = el.dataset.blockId === selected?.blockId && el.dataset.briefingElement === selected?.elementId; el.classList.toggle("briefing-selected", current); el.setAttribute("aria-pressed", String(current)); }
    for (const el of pane.querySelectorAll("[data-evidence-element]")) {
      const current = el.dataset.evidenceElement === selected?.elementId;
      el.classList.toggle("briefing-selected", current);
      el.querySelector(".briefing-card-title")?.setAttribute("aria-pressed", String(current));
    }
    for (const frame of view.querySelectorAll("[data-briefing-diagram]")) syncDiagram(frame);
  }
  function syncDiagram(frame) {
    frame.contentWindow?.postMessage({ type: "diffcompass-briefing-diagram-select", elementId: frame.dataset.briefingDiagram === selected?.blockId ? selected.elementId : null }, "*");
  }
  window.addEventListener("message", event => {
    const frame = [...view.querySelectorAll("[data-briefing-diagram]")].find(frame => frame.contentWindow === event.source);
    if (!frame) return;
    if (event.data?.type === "diffcompass-briefing-diagram-ready") { syncDiagram(frame); return; }
    if (!active || !frame.getClientRects().length) return;
    if (event.data?.type === "diffcompass-map-scroll" && Number.isFinite(event.data.deltaY)) {
      userNavigation();
      const container = paged() ? frame.closest(".briefing-section") : scroll;
      container?.scrollBy({ top: Math.max(-2000, Math.min(2000, event.data.deltaY)), behavior: "instant" });
    }
    if (event.data?.type !== "diffcompass-briefing-diagram-select") return;
    const blockId = frame.dataset.briefingDiagram, elementId = event.data.elementId;
    if (!diagramFor(blockFor(blockId))?.elements.some(element => element.id === elementId)) return;
    presentation()?.showPane(frame, pane);
    if (selected?.blockId === blockId && selected.elementId === elementId) { openTools(); return; }
    inspect(blockId, elementId);
  });
  function attach(blockId, elementId, { quote, reveal = true, withBlockId } = {}) {
    const b = blockFor(blockId), d = diagramFor(b), e = d?.elements.find(e => e.id === elementId);
    if (!b) return;
    const additions = [];
    for (const block of withBlockId ? [b, blockFor(withBlockId)] : [b]) {
      if (!block) return;
      const key = JSON.stringify([document.id, block.id, elementId, quote]);
      if (attachments.some(a => a.key === key)) continue;
      const evidence = document.evidence.filter(source => (e?.evidenceIds ?? (block.kind === "source" ? [block.evidenceId] : [])).includes(source.id));
      const citation = block.kind === "source" ? evidence[0] : undefined;
      const label = citation ? `${citation.path.split("/").at(-1)} · ${sourceVersion(citation)} · ${lineRange(citation.startLine, citation.endLine)}` : e?.label ?? d?.title ?? quote?.slice(0, 80) ?? block.text?.slice(0, 80) ?? "Passage";
      additions.push({ key, documentId: document.id, blockId: block.id, ...(elementId ? { elementId } : {}), ...(quote ? { quote } : {}), label, snapshot: { label, text: quote ?? block.text ?? e?.label ?? d?.title ?? "", evidence: citation ? evidence.map(({ diff, ...source }) => source) : evidence } });
    }
    if (attachments.length + additions.length > 8) return options.notify?.("Attach at most eight items to a question.");
    attachments.push(...additions);
    presentation()?.closePane(pane);
    // Inline code already shows its evidence. Asking attaches that excerpt
    // without replacing the inspector with a duplicate of it.
    if (b.kind === "source") openTools();
    else inspect(blockId, elementId, { quote, reveal });
    options.onAsk?.(); renderChips();
  }
  function renderChips() {
    const frozen = options.getThreadContext?.();
    if (options.hasThread?.() && !frozen) { chips.innerHTML = '<span class="muted">This conversation keeps its original context. Start a new question to attach Briefing items.</span>'; return; }
    const items = frozen?.items ?? attachments;
    chips.innerHTML = items.length ? `<span class="eyebrow">Question context${frozen ? " · saved" : ""}</span><div class="briefing-chip-list">${items.map((a, i) => `<span class="briefing-chip">${action(a.label, `data-briefing-chip="${i}"`)}${!frozen ? `<button type="button" data-briefing-remove="${i}" aria-label="Remove ${esc(a.label)}">×</button>` : ""}</span>`).join("")}</div>` : '<span class="muted">No Briefing items attached. Use Ask beside a passage or element.</span>';
  }
  function click(event) {
    const el = event.target.closest("[data-briefing-element]") ?? event.target.closest("button");
    if (!el) {
      // Leave code selection, links and embedded editors to their own controls.
      if (event.target.closest("pre, code, iframe, .briefing-code-slot, a, input, select, textarea, [contenteditable]")) return;
      if (window.getSelection()?.toString()) return;
      const card = event.target.closest(".briefing-evidence-card");
      if (card) return inspect(card.dataset.blockId, card.dataset.evidenceElement, { reveal: false });
      return;
    }
    if (el.hasAttribute("data-briefing-generate")) return void options.onGenerate?.();
    if (el.hasAttribute("data-briefing-retry")) return void Promise.resolve(options.onRetry?.()).catch(error => options.notify?.(error.message));
    if (el.hasAttribute("data-briefing-tour")) return void Promise.resolve(options.onTour?.()).catch(error => options.notify?.(error.message));
    if (el.dataset.briefingLayout || el.dataset.briefingWrap) {
      rememberAnchor();
      const next = { layout: el.dataset.briefingLayout ?? codeView.layout, wrap: el.dataset.briefingWrap ?? codeView.wrap };
      if (options.onDiffView) { options.onDiffView(next); syncDiffView(); }
      else { try { localStorage.setItem(codeViewKey(), JSON.stringify(next)); } catch { /* Keep the view for this reader. */ } syncDiffView(next); }
      restoreAnchor(); return;
    }
    if (el.hasAttribute("data-briefing-wide")) {
      rememberAnchor(); wide = !wide; syncWidth();
      try { localStorage.setItem(widePreferenceKey, String(wide)); } catch { /* Keep the choice for this reader. */ }
      restoreAnchor(); return;
    }
    if (el.hasAttribute("data-briefing-toggle-tools")) {
      if (toolsCollapsed()) openTools();
      else if (presentation()?.paneCollapsed(pane) !== undefined) presentation().setPaneCollapsed(pane, true);
      else { options.closeTools?.(); syncTools(); }
      if (pane.getClientRects().length) el.focus({ preventScroll: true });
      return;
    }
    if (el.hasAttribute("data-briefing-mode")) {
      if (!paged()) {
        const current = outline.querySelector("[aria-current]")?.dataset.briefingSection;
        showPage(scroll.scrollTop && current ? "briefing-section-" + current : "summary");
      } else {
        userNavigation();
        const target = pageId;
        finishSlide?.();
        pageId = null;
        view.classList.remove("briefing-paged", "briefing-at-start");
        el.textContent = "Pages";
        goToSection(target);
        updateOutline();
        rememberAnchor();
        saveReadingState();
      }
      return;
    }
    if (el.hasAttribute("data-page-back") || el.hasAttribute("data-page-next")) {
      const ids = ["summary", ...document.sections.map(section => "briefing-section-" + section.id)];
      const index = ids.indexOf(pageId) + (el.hasAttribute("data-page-back") ? -1 : 1);
      showPage(ids[index] ?? "summary");
      if (el.hidden) view.querySelector("[data-page-next]").focus({ preventScroll: true });
      return;
    }
    if (el.hasAttribute("data-briefing-peek")) {
      const scene = el.closest(".briefing-scene");
      const showCode = scene.classList.toggle("show-code");
      scene.querySelector(".briefing-summary").inert = showCode;
      scene.querySelector(".briefing-preview").inert = !showCode;
      el.setAttribute("aria-expanded", String(showCode));
      el.textContent = showCode ? "Show summary" : "Show code";
      return;
    }
    if (el.hasAttribute("data-briefing-read")) {
      userNavigation();
      const tools = view.querySelector(".briefing-reader-tools");
      scroll.scrollBy({ top: tools.getBoundingClientRect().top - scroll.getBoundingClientRect().top,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      view.querySelector(".briefing-opening h2")?.focus({ preventScroll: true });
      return;
    }
    if (el.hasAttribute("data-briefing-summary")) return goToSection("summary");
    if (el.dataset.briefingSection) return goToSection("briefing-section-" + el.dataset.briefingSection);
    if (el.dataset.briefingElement) { event.stopPropagation(); return inspect(el.dataset.blockId, el.dataset.briefingElement, { reveal: !pane.contains(el) }); }
    if (el.dataset.briefingInspect) return inspect(el.dataset.briefingInspect);
    if (el.dataset.briefingAsk) {
      const selection = window.getSelection(), text = selection?.toString();
      const block = view.querySelector(`[data-briefing-block="${CSS.escape(el.dataset.briefingAsk)}"]`);
      const quote = text && block?.contains(selection.anchorNode) && block?.contains(selection.focusNode) && (blockFor(el.dataset.briefingAsk)?.text ?? "").includes(text) ? text : undefined;
      return attach(el.dataset.briefingAsk, el.dataset.elementId, { quote, reveal: !pane.contains(el), withBlockId: el.dataset.briefingAskWith });
    }
    if (el.dataset.briefingRevisit || el.dataset.briefingCitation) {
      userNavigation();
      const target = el.dataset.briefingCitation
        ? view.querySelector(`.briefing-excerpt[data-evidence-id="${CSS.escape(el.dataset.briefingCitation)}"]`)
        : view.querySelector(`[data-briefing-block="${CSS.escape(el.dataset.briefingRevisit)}"]`)?.closest(".briefing-excerpt");
      if (target) {
        if (paged()) showPage(target.closest(".briefing-section").id);
        target.scrollIntoView({ block: "center" });
        target.focus({ preventScroll: true });
      }
      return;
    }
    if (el.dataset.briefingCloseRevision) { closeRevision(el.dataset.briefingCloseRevision); return; }
    if (el.dataset.briefingRevision) {
      const e = document?.evidence.find(item => item.id === el.dataset.briefingRevision);
      if (e?.available) inspectRevision(e, el);
      return;
    }
    if (el.dataset.briefingFile) {
      const e = document.evidence.find(e => e.id === el.dataset.briefingFile);
      if (e?.available) openFullFile(e, el);
      return;
    }
    if (el.dataset.briefingSource) {
      const e = document?.evidence.find(e => e.id === el.dataset.briefingSource) ?? inspection?.frozen?.evidence.find(e => e.id === el.dataset.briefingSource);
      presentation()?.closePane(pane);
      if (e) Promise.resolve(options.onChanges?.(e, document?.comparisonId)).catch(error => options.notify?.(error.message)); return;
    }
    if (el.hasAttribute("data-briefing-remove")) { attachments.splice(Number(el.dataset.briefingRemove), 1); renderChips(); return; }
    if (el.hasAttribute("data-briefing-chip")) {
      const i = Number(el.dataset.briefingChip), frozen = options.getThreadContext?.();
      inspection = { frozen: frozen?.items[i] ?? attachments[i]?.snapshot }; renderInspector(); openTools();
    }
  }
  [view, outline, pane, chips].forEach(el => el.addEventListener("click", click));
  pane.addEventListener("keydown", event => {
    const card = event.target.closest("[data-revision-side]");
    if (event.key === "Escape" && card && !event.defaultPrevented) {
      event.preventDefault();
      closeRevision(card.dataset.revisionSide);
    }
  });
  return {
    render, renderChips, rememberAnchor, restoreAnchor, inspectEvidence, syncTools, syncDiffView,
    setActive(value) {
      const activated = value && !active;
      if (active && !value) { presentation()?.closePane(pane); rememberAnchor(); saveReadingState(); }
      active = value;
      codeRenderer?.setActive(active);
      if (activated && inspection?.revisions) renderRevisionPane();
      if (active) { restoreWidthPreference(); syncDiffView(); syncTools(); restoreAnchor(); revealSelectedEvidence(); }
    },
    context() {
      if (!attachments.length || !document) return undefined;
      if (attachments.some(a => a.documentId !== document.id)) throw new Error("Attached context belongs to an earlier Briefing. Remove it before starting a new question; existing conversations retain their saved context.");
      return { documentId: document.id, items: attachments.map(({ blockId, elementId, quote }) => ({ blockId, ...(elementId ? { elementId } : {}), ...(quote ? { quote } : {}) })) };
    },
  };
}
