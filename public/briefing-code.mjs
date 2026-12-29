// The parent supplies captured source to each same-origin Monaco frame.
let nextFrame = 0;
const hosts = new Map();
window.diffCompassBriefingCodeHost = {
  forFrame(id, child) {
    const entry = hosts.get(id);
    return entry?.frame?.contentWindow === child ? entry.host : null;
  },
};

export function preferredBriefingRenderer(saved) {
  if (saved === "monaco" || saved === "current") return saved;
  try { return localStorage.getItem("diffcompass-diff-renderer") === "monaco" ? "monaco" : "current"; }
  catch { return "current"; }
}

function mountFrame(slot, title, handlers) {
  const id = `briefing-code-${++nextFrame}`;
  const frame = document.createElement("iframe");
  frame.className = "briefing-code-frame";
  frame.title = title;
  frame.hidden = true;
  const connection = {
    child: null,
    dispose() {
      if (!hosts.delete(id)) return;
      clearTimeout(timer);
      connection.child?.dispose();
      connection.child = null;
      frame.remove();
    },
  };
  function failed() {
    if (!hosts.has(id)) return;
    connection.dispose();
    handlers.failed();
  }
  const host = {
    ...handlers, failed,
    ready(child) {
      if (!hosts.has(id) || !frame.isConnected) { child.dispose(); return; }
      clearTimeout(timer);
      connection.child = child;
      frame.hidden = false;
      handlers.ready(child);
    },
  };
  hosts.set(id, { frame, host });
  frame.src = `/monaco/briefing.html?id=${encodeURIComponent(id)}`;
  frame.addEventListener("error", failed);
  const timer = setTimeout(failed, 20000);
  slot.append(frame);
  return connection;
}

export function createBriefingCodeRenderer(onPreferenceChange) {
  const entries = new Map();
  const offscreen = new Set();
  const offscreenLimit = 6;
  let active = false;
  const fullFiles = new Map();
  let view = { layout: "unified", wrap: "scroll" };
  const theme = () => ({ syntax: document.documentElement.dataset.syntaxTheme || "diffcompass", light: document.documentElement.dataset.theme === "light" });
  const wantsMonaco = () => (document.getElementById("diff-renderer")?.value || preferredBriefingRenderer()) === "monaco";
  function present(entry) {
    const monaco = wantsMonaco() && !entry.failed;
    if (monaco && !entry.height) entry.height = Math.ceil(entry.pre.getBoundingClientRect().height) || Math.max(32, entry.rows.length * 20 + 16);
    entry.pre.hidden = monaco;
    entry.loading.hidden = !monaco || Boolean(entry.connection?.child);
    entry.slot.setAttribute("aria-busy", String(monaco && !entry.connection?.child));
    entry.slot.style.height = monaco ? `${entry.height}px` : "";
  }
  function unload(entry) {
    offscreen.delete(entry);
    entry.connection?.dispose();
    entry.connection = null;
    // Eviction reserves the measured Monaco height, never swaps back to Shiki.
    present(entry);
  }
  function fallback(entry) {
    entry.failed = true;
    unload(entry);
    if (!entry.notice) {
      entry.notice = document.createElement("div");
      entry.notice.className = "briefing-code-notice";
      entry.notice.textContent = "Monaco is unavailable. Showing the saved code with Shiki.";
      entry.slot.before(entry.notice);
    }
  }
  const entryView = entry => entry.slot.closest(".briefing-compact") ? { ...view, layout: "unified" } : view;
  function mount(entry) {
    if (!active || !entry.visible || entry.failed || entry.connection || !wantsMonaco() || !entry.slot.isConnected) return;
    const title = `Saved ${entry.evidence.excerptRows ? "excerpt" : "diff"}: ${entry.evidence.path}`;
    entry.connection = mountFrame(entry.slot, title, {
      payload: () => ({ path: entry.evidence.path, oldPath: entry.evidence.diff?.oldPath, newPath: entry.evidence.diff?.newPath, rows: structuredClone(entry.rows), theme: theme(), view: entryView(entry) }),
      ready(child) {
        present(entry);
        child.theme(theme());
        child.view(entryView(entry));
      },
      height(value) {
        if (!Number.isFinite(value) || value <= 0 || value > 30000) return;
        entry.height = Math.ceil(value);
        entry.slot.style.height = `${entry.height}px`;
      },
      failed() { fallback(entry); },
    });
  }
  const visibility = new IntersectionObserver(changes => {
    for (const change of changes) {
      const entry = entries.get(change.target);
      if (!entry) continue;
      entry.visible = change.isIntersecting;
      if (entry.visible) { offscreen.delete(entry); mount(entry); }
      else if (entry.connection) { offscreen.delete(entry); offscreen.add(entry); }
    }
    // Keep a small working set ready for rapid scroll reversals in either pane.
    while (offscreen.size > offscreenLimit) unload(offscreen.values().next().value);
  }, { rootMargin: "300px" });
  function refreshPreference() {
    for (const entry of entries.values()) {
      entry.failed = false; entry.notice?.remove(); entry.notice = null;
      present(entry);
      if (wantsMonaco()) mount(entry); else unload(entry);
    }
    onPreferenceChange?.();
  }
  document.addEventListener("change", event => { if (event.target.id === "diff-renderer") refreshPreference(); });
  window.addEventListener("storage", event => { if (event.key === "diffcompass-diff-renderer") refreshPreference(); });
  const themes = new MutationObserver(() => {
    for (const entry of entries.values()) entry.connection?.child?.theme(theme());
    for (const file of fullFiles.values()) file.child?.theme(theme());
  });
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-syntax-theme"] });
  return {
    wantsMonaco,
    preserveFileCitation(slot) { return fullFiles.get(slot)?.child?.preserveCitation(); },
    openFile(slot, evidence, text, handlers) {
      const { path, startLine, endLine } = evidence;
      const connection = mountFrame(slot, `Full file: ${path}`, {
        ...handlers,
        payload: () => ({ path, fullFile: { text, startLine, endLine }, theme: theme(), view }),
        ready(child) { child.theme(theme()); child.view(view); handlers.ready(); },
        failed() { fullFiles.delete(slot); handlers.failed(); },
      });
      fullFiles.set(slot, connection);
    },
    sync(root, evidence) {
      for (const source of root.querySelectorAll(".briefing-source[data-evidence-id]")) {
        const pre = source.querySelector("pre.briefing-diff");
        const captured = evidence.find(item => item.id === source.dataset.evidenceId);
        const rows = captured?.excerptRows ?? (captured?.diff?.available ? captured.diff.rows : undefined);
        if (!pre || !rows?.length || pre.closest(".briefing-code-slot")) continue;
        const slot = document.createElement("div"); slot.className = "briefing-code-slot";
        pre.before(slot); slot.append(pre);
        const loading = document.createElement("div"); loading.className = "briefing-code-loading";
        loading.textContent = "Loading code…"; slot.append(loading);
        const entry = { slot, pre, loading, evidence: captured, rows, visible: false };
        present(entry);
        entries.set(slot, entry); visibility.observe(slot);
      }
    },
    clear(root) {
      for (const [slot, file] of fullFiles) {
        if (root.contains(slot)) { file.dispose(); fullFiles.delete(slot); }
      }
      for (const [slot, entry] of entries) {
        if (!root.contains(slot)) continue;
        visibility.unobserve(slot); unload(entry); entry.notice?.remove(); entries.delete(slot);
      }
    },
    setActive(value) {
      active = value;
      for (const entry of entries.values()) {
        if (active) mount(entry); else unload(entry);
      }
    },
    setView(value) {
      view = value;
      for (const entry of entries.values()) entry.connection?.child?.view(entryView(entry));
      for (const file of fullFiles.values()) file.child?.view(view);
    },
  };
}
