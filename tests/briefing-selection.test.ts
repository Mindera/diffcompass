import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

/** Exercise messages crossing in flight, with native focus observed asynchronously. */
function harness(sequence: boolean, schedule = (callback: () => void) => callback()) {
  let node: string | null = null, edge: string | null = null;
  let observe = () => {};
  const listeners = new Map<string, (event: any) => void>();
  const svgListeners = new Map<string, (event: any) => void>();
  const svgAttributes = new Set<string>();
  const messages: (string | null)[] = [];
  const parent = { postMessage(message: any) { if (message.type.endsWith("-select")) messages.push(message.elementId); } };
  const highlighted = new Set<string>();
  const targets = ["a", "b"].map(id => ({
    dataset: id === "a" ? { nodeId: id } : { relationshipId: id },
    classList: { toggle(name: string, active: boolean) {
      if (name !== "briefing-active") return;
      if (active) highlighted.add(id); else highlighted.delete(id);
    } },
  }));
  const svg = {
    setAttribute(name: string) { svgAttributes.add(name); },
    addEventListener: (type: string, listener: (event: any) => void) => svgListeners.set(type, listener),
    removeEventListener() {}, hasAttribute: (name: string) => svgAttributes.has(name),
    querySelectorAll: (selector: string) => selector === "[data-node-id], [data-relationship-id]" ? targets : [], querySelector: () => null,
  };
  const focus = {
    set(id: string) { node = id; edge = null; return true; },
    inspectRelationshipById(id: string) { edge = id; node = null; return true; },
    active: () => node, relationship: () => edge ? { id: edge } : null,
    clear() { node = edge = null; },
  };
  const window: any = {
    parent, Archify: { focus },
    addEventListener: (type: string, listener: (event: any) => void) => listeners.set(type, listener),
    removeEventListener() {},
  };
  const document = {
    createElement: () => ({}), head: { append() {} },
    readyState: "complete", documentElement: { setAttribute() {} },
    querySelector: (selector: string) => selector === ".diagram-container" ? { querySelector: () => svg } : svg,
  };
  const runtime = readFileSync(new URL(sequence ? "../public/sequence-walkthrough.js" : "../public/briefing-diagram.js", import.meta.url), "utf8");
  runInNewContext(runtime, { window, document, setTimeout: schedule, ResizeObserver: class { observe() {} disconnect() {} }, MutationObserver: class {
    constructor(callback: () => void) { observe = callback; }
    observe() {} disconnect() {}
  } });
  if (sequence) window.DiffCompassSequenceWalkthrough.installArchify([
    { id: "a", label: "Same", from: "caller", to: "service" },
    { id: "b", label: "Same", from: "service", to: "caller" },
  ], false, true);
  else window.installBriefingDiagram([{ id: "a", kind: "components" }, { id: "b", kind: "connections" }]);
  return {
    messages, highlighted,
    selected: () => edge ?? node,
    startRoutePicking() { svgAttributes.add('data-route-picking'); observe(); },
    native(id: string) { if (!sequence && id === "a") focus.set(id); else focus.inspectRelationshipById(id); observe(); },
    activate(id: string, type = "click") {
      const attribute = !sequence && id === "a" ? "data-node-id" : "data-relationship-id";
      svgListeners.get(type)!({ type, key: "Enter", target: { closest: () => ({ getAttribute: (name: string) => name === attribute ? id : null }) } });
      observe();
    },
    command(id: string | null, source: unknown = parent) {
      listeners.get("message")!({ source, data: { type: "diffcompass-briefing-diagram-select", elementId: id } });
      observe();
    },
  };
}

test('sequence route picking clears the host selection without echoing its acknowledgement', () => {
  const viewer = harness(true);
  viewer.native('b');
  viewer.startRoutePicking();
  viewer.command(null);
  expect(viewer.messages).toEqual(['b', null]);
});

for (const sequence of [false, true]) {
  test(`${sequence ? "sequence" : "map"} explicit reactivation requests evidence again without echoing host acknowledgements`, () => {
    const viewer = harness(sequence);
    viewer.native("b");
    viewer.command("b");
    expect(viewer.messages).toEqual(["b"]);
    viewer.activate("b");
    viewer.command("b");
    expect(viewer.messages).toEqual(["b", "b"]);
    viewer.activate("b", "keydown");
    viewer.command("b");
    expect(viewer.messages).toEqual(["b", "b", "b"]);
  });

  test(`${sequence ? "sequence" : "map"} host acknowledgements never replay older user selections`, () => {
    const viewer = harness(sequence);
    viewer.native("a");
    viewer.native("b");
    // The parent has already received both selections, but its earlier reply is
    // still in flight. Re-emitting either reply starts an endless feedback loop.
    viewer.command("a");
    viewer.command("b");
    expect(viewer.messages).toEqual(["a", "b"]);
    expect(viewer.selected()).toBe("b");
    viewer.command(null);
    expect(viewer.selected()).toBeNull();
    expect(viewer.messages).toEqual(["a", "b"]);
    viewer.command("a", {});
    expect(viewer.selected()).toBeNull();
  });
}

test("a deferred map click cannot repeat a native selection or override newer evidence", () => {
  const pending: (() => void)[] = [];
  const viewer = harness(false, callback => { pending.push(callback); });
  viewer.activate("a");
  viewer.native("a");
  pending.shift()!();
  expect(viewer.messages).toEqual(["a"]);

  viewer.activate("a");
  viewer.command("b");
  pending.shift()!();
  expect(viewer.selected()).toBe("b");
  expect(viewer.messages).toEqual(["a"]);
});

test("diagram highlights follow local clicks, host changes and clearing", () => {
  const viewer = harness(false);
  viewer.activate("a");
  expect([...viewer.highlighted]).toEqual(["a"]);
  viewer.command("b");
  expect([...viewer.highlighted]).toEqual(["b"]);
  viewer.command(null);
  expect(viewer.highlighted.size).toBe(0);
});
