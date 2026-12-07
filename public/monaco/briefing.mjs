import { installSyntaxThemes } from "./themes.mjs";
import { syntaxThemes } from "./theme-data.mjs";

const id = new URLSearchParams(location.search).get("id");
const host = parent !== window && parent.location.origin === location.origin ? parent.diffCompassBriefingCodeHost?.forFrame(id, window) : null;
const models = [], editors = [];
let disposed = false, resize, paint;
function dispose() {
  if (disposed) return;
  disposed = true; resize?.disconnect(); cancelAnimationFrame(paint);
  for (const { editor } of editors) editor.dispose();
  for (const model of models) model.dispose();
}

async function start() {
  if (!host) return;
  const payload = host.payload();
  window.require.config({ paths: { vs: "/vendor/vs" } });
  await new Promise((resolve, reject) => window.require(["vs/editor/editor.main"], resolve, reject));
  if (disposed) return;
  const monaco = window.monaco;
  const applyTheme = installSyntaxThemes(monaco, syntaxThemes, document.documentElement);
  applyTheme(payload.theme.syntax, payload.theme.light);
  const languageFor = path => monaco.languages.getLanguages().find(item => item.extensions?.some(extension => path.endsWith(extension)) || item.filenames?.includes(path.split("/").at(-1)))?.id || "plaintext";
  const root = document.getElementById("excerpts");
  let currentView = payload.view;
  const readingOptions = {
    readOnly: true, domReadOnly: true, editContext: false,
    fontSize: 12, lineHeight: 20, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    minimap: { enabled: false }, scrollBeyondLastLine: false, glyphMargin: false,
    renderLineHighlight: "none", padding: { top: 8, bottom: 8 },
  };
  if (payload.fullFile) {
    const { text, startLine, endLine } = payload.fullFile;
    root.className = "full-file-editor";
    const model = monaco.editor.createModel(text, languageFor(payload.path));
    models.push(model);
    const editor = monaco.editor.create(root, { ...readingOptions, model, ariaLabel: `Full file: ${payload.path}`,
      automaticLayout: true, folding: false, wordWrap: currentView.wrap === "wrap" ? "on" : "off" });
    editors.push({ editor });
    const range = new monaco.Range(startLine, 1, endLine, model.getLineMaxColumn(endLine));
    editor.createDecorationsCollection([{ range, options: { isWholeLine: true, className: "cited-file-line", linesDecorationsClassName: "cited-file-gutter" } }]);
    editor.addCommand(monaco.KeyCode.Escape, () => host.close(), "!findWidgetVisible");
    host.ready({ dispose, theme(value) { applyTheme(value.syntax, value.light); },
      view(value) { editor.updateOptions({ wordWrap: value.wrap === "wrap" ? "on" : "off" }); } });
    if (!disposed) {
      // The parent reveals the iframe on ready. Measure its visible viewport before scrolling.
      editor.layout();
      editor.setPosition(range.getStartPosition());
      editor.revealRangeInCenter(range, monaco.editor.ScrollType.Immediate);
    }
    return;
  }
  function viewOptions() {
    const wrap = currentView.wrap === "wrap" ? "on" : "off";
    // Monaco disables wrapping on the hidden original editor in Unified.
    // Reset that override when switching back to Split, as the Changes tab does.
    return { renderSideBySide: currentView.layout === "split", wordWrap: wrap, diffWordWrap: wrap, wordWrapOverride2: "inherit" };
  }
  let rows = [];
  function layout() {
    cancelAnimationFrame(paint);
    paint = requestAnimationFrame(() => {
      if (disposed) return;
      for (const { editor, panes } of editors) {
        const height = Math.max(32, ...panes.map(pane => pane.getContentHeight()));
        editor.getContainerDomNode().style.height = `${height}px`;
        editor.layout({ width: root.clientWidth, height });
      }
      host.height(root.getBoundingClientRect().height);
    });
  }
  function segment() {
    if (!rows.length) return;
    const container = document.createElement("div"); container.className = "excerpt-editor";
    container.style.height = `${Math.max(1, rows.length) * 20 + 16}px`; root.append(container);
    const index = editors.length;
    function model(lines, suffix, path = payload.path) {
      const result = monaco.editor.createModel(lines.map(row => row.content).join("\n"), languageFor(path), monaco.Uri.parse(`inmemory://briefing/${id}/${index}/${suffix}`));
      models.push(result);
      return result;
    }
    const options = {
      ...readingOptions, ...viewOptions(), renderOverviewRuler: false, overviewRulerLanes: 0,
      folding: false, lineDecorationsWidth: 12,
      scrollbar: { vertical: "hidden", horizontal: "auto", alwaysConsumeMouseWheel: false },
      contextmenu: false, automaticLayout: false,
    };
    let editor, panes;
    if (rows[0].kind === "source") {
      const first = rows[0].line;
      editor = monaco.editor.create(container, { ...options, model: model(rows, "source"), ariaLabel: "Cited source",
        lineNumbers: line => String(first + line - 1), lineNumbersMinChars: Math.max(3, String(rows.at(-1).line).length + 1) });
      panes = [editor];
    } else {
      const before = rows.filter(row => row.kind !== "addition"), after = rows.filter(row => row.kind !== "deletion");
      const numberWidth = Math.max(3, ...rows.flatMap(row => [String(row.oldLine ?? "").length + 1, String(row.newLine ?? "").length + 1]));
      editor = monaco.editor.createDiffEditor(container, { ...options, lineNumbersMinChars: numberWidth, lineDecorationsWidth: 24,
        originalEditable: false, ignoreTrimWhitespace: false, useInlineViewWhenSpaceIsLimited: false, renderSideBySideInlineBreakpoint: 0,
        originalAriaLabel: "Before source", modifiedAriaLabel: "After source", hideUnchangedRegions: { enabled: false }, renderIndicators: true, renderMarginRevertIcon: false });
      panes = [editor.getOriginalEditor(), editor.getModifiedEditor()];
      panes[0].updateOptions({ lineNumbers: line => String(before[line - 1]?.oldLine ?? "") });
      panes[1].updateOptions({ lineNumbers: line => String(after[line - 1]?.newLine ?? "") });
      editor.setModel({ original: model(before, "before", payload.oldPath ?? payload.path), modified: model(after, "after", payload.newPath ?? payload.path) });
      editor.onDidUpdateDiff(layout);
    }
    for (const pane of panes) pane.onDidContentSizeChange(layout);
    editors.push({ editor, panes }); rows = [];
  }
  for (const row of payload.rows) {
    if (row.kind !== "meta") { rows.push(row); continue; }
    segment();
    const gap = document.createElement("div"); gap.className = "excerpt-gap"; gap.textContent = row.content; root.append(gap);
  }
  segment();
  resize = new ResizeObserver(layout); resize.observe(root);
  host.ready({ dispose, theme(value) { applyTheme(value.syntax, value.light); }, view(value) {
    if (value.layout === currentView.layout && value.wrap === currentView.wrap) return;
    currentView = value;
    for (const { editor } of editors) editor.updateOptions(viewOptions());
    layout();
  } });
  layout();
}
start().catch(() => { dispose(); host?.failed(); });
window.addEventListener("pagehide", dispose, { once: true });
