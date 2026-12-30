/* Connect the native Archify node/relationship focus to the saved Briefing.
   IDs come from captured IR, never captions or renderer-generated DOM IDs. */
window.installBriefingDiagram = function (elements) {
  function install() {
    const svg = document.querySelector('.diagram-container > svg');
    const focus = window.Archify?.focus;
    // Narrow Briefing panes scale node and edge labels down to fractional pixels.
    svg?.setAttribute('text-rendering', 'geometricPrecision');
    if (!svg || !focus) return;
    // Enlarge short, single-line labels only when they fit the existing node.
    function sizeLabels() {
      if (!svg.getBoundingClientRect().width) return;
      // Small architecture maps can have a full-height background grid below
      // a single row of content. Fit the actual drawing with its original inset.
      const box = svg.viewBox.baseVal;
      const children = [...svg.children].filter(el => el instanceof SVGGraphicsElement && !el.matches("defs"));
      const [grid, ...drawing] = children;
      if (elements.some(el => el.kind === "components") && grid?.matches("rect") && grid.height.baseVal.value === box.height && !box.y &&
          drawing.length && drawing.every(el => !el.hasAttribute("transform"))) {
        const bottom = Math.max(...drawing.map(el => { const bounds = el.getBBox(); return bounds.y + bounds.height; }));
        if (bottom > 0 && bottom + 50 < box.height * .6) {
          box.height = bottom + 50;
          svg.style.height = box.height + 'px';
          window.Archify.view?.reset();
        }
      }
      for (const label of svg.querySelectorAll('text[data-node-label][text-anchor="middle"]')) {
        const box = label.parentElement.querySelector(':scope > rect:not(.c-mask)');
        if (!box || label.children.length || !label.getComputedTextLength()) continue;
        const size = parseFloat(getComputedStyle(label).fontSize);
        const room = box.width.baseVal.value - 24;
        const larger = Math.min(14, Math.floor(size * room / label.getComputedTextLength()));
        if (larger > size && box.height.baseVal.value >= 64) label.style.fontSize = larger + 'px';
      }
      sizing.disconnect();
    }
    const sizing = new ResizeObserver(sizeLabels);
    sizing.observe(svg);
    const nodes = new Set(elements.filter(e => ['components', 'states', 'nodes'].includes(e.kind)).map(e => e.id));
    const edges = new Set(elements.filter(e => !nodes.has(e.id)).map(e => e.id));
    // Keep the evidence selection visible independently of Archify hover and camera focus.
    const style = document.createElement('style');
    style.textContent = `
      svg [data-node-id].briefing-active > :is(rect, ellipse, circle, polygon, path):not(.c-mask) {
        stroke: #b2a5ff !important; stroke-width: 3px !important;
        vector-effect: non-scaling-stroke;
        fill: #413573 !important;
      }
      svg [data-node-id].briefing-active > text { fill: #fff !important; }
      svg [data-relationship-id].briefing-active .relationship-hit-rail {
        stroke: #a79aff !important; stroke-opacity: .65 !important;
      }
    `;
    document.head.append(style);
    function markEvidence(id) {
      for (const target of svg.querySelectorAll('[data-node-id], [data-relationship-id]')) {
        target.classList.toggle('briefing-active', (target.dataset.relationshipId ?? target.dataset.nodeId) === id);
      }
    }
    let selected = null;
    function publish(id, reactivate = false) {
      if (id !== null && !nodes.has(id) && !edges.has(id)) return;
      if (selected === id && !reactivate) return;
      selected = id;
      if (id !== null) markEvidence(id);
      window.parent.postMessage({ type: 'diffcompass-briefing-diagram-select', elementId: id }, '*');
    }
    function select(id, notify = true, reactivate = false) {
      if (nodes.has(id)) focus.set(id, { toggle: false, updateUrl: false });
      else if (edges.has(id)) focus.inspectRelationshipById(id, { toggle: false, updateUrl: false });
      else return;
      if (notify) publish(id, reactivate);
      else selected = id;
    }
    function sync() {
      const relationship = focus.relationship()?.id;
      const node = focus.active();
      publish(relationship ?? (typeof node === 'string' ? node : null));
    }
    // Covers native search, keyboard navigation, relationship selection and clear.
    const observer = new MutationObserver(sync);
    observer.observe(svg, { attributes: true, attributeFilter: ['data-focus-active', 'data-relationship-pin-active'] });
    let selectionVersion = 0;
    function directSelection(event) {
      if (event.type === 'keydown' && !['Enter', ' '].includes(event.key)) return;
      const target = event.target.closest?.('[data-relationship-id], [data-node-id]');
      const id = target?.getAttribute('data-relationship-id') ?? target?.getAttribute('data-node-id');
      // Native relationship targets stop click propagation. Observe capture,
      // then restore/reveal the selection after their toggle handler finishes.
      if (!id) return;
      const version = ++selectionVersion;
      const reactivate = selected === id;
      // Native focus may already have published this click. A newer selection
      // in the evidence pane also takes precedence over the deferred handler.
      setTimeout(() => {
        if (version === selectionVersion) select(id, true, reactivate);
      }, 0);
    }
    function receive(event) {
      if (event.source !== window.parent || event.data?.type !== 'diffcompass-briefing-diagram-select') return;
      const id = event.data.elementId;
      markEvidence(id);
      if (id === selected) return;
      selectionVersion++;
      // Host commands acknowledge its selection. Echoing them can replay stale
      // selections when user clicks and iframe messages cross in flight.
      if (id === null) { focus.clear({ updateUrl: false }); selected = null; }
      else select(id, false);
    }
    svg.addEventListener('click', directSelection, true);
    svg.addEventListener('keydown', directSelection, true);
    window.addEventListener('message', receive);
    window.parent.postMessage({ type: 'diffcompass-briefing-diagram-ready' }, '*');
    window.addEventListener('pagehide', () => { observer.disconnect(); window.removeEventListener('message', receive); }, { once: true });
  }
  if (document.readyState === 'loading') window.addEventListener('load', install, { once: true });
  else install();
};
