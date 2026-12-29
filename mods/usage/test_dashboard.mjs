import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";


function fixture() {
  const source = readFileSync(new URL("main.js", import.meta.url), "utf8")
    .replace(/^import [^;]+;$/gm, "").replace("export default class", "class");
  const elements = new Map();
  const state = { elements, actions: [], zoom: 1, active: true, total: 125 };
  const project = { key: "/root", name: "Long project ".repeat(20), total: 125, share: 100 };
  class TestDate extends Date {
    constructor(value = "2026-12-29T12:00:00Z") {
      super(value);
    }
  }

  function element() {
    const data = {};
    const node = new Proxy(data, {
      get(_data, name) {
        return (...args) => {
          if (name === "when" && args[0]) args[1](node);
          if (name === "id") elements.set(args[0], data);
          data[name] = args[0] ?? true;
          return node;
        };
      },
    });
    return node;
  }

  const Usage = runInNewContext(source + "\nUsage", {
    Date: TestDate,
    View: class {}, div: element, h_flex: element, v_flex: element, svg: element,
    Button: { new: id => element().id(id) }, Popover: { new: id => element().id(id) },
    checking: () => false, appHome: () => "/app", props: () => ({ overlay: "dialog" }),
    shared: () => state.stamp, theme: () => ({}), settings: () => ({ zoom: state.zoom }),
    window: () => ({ visible: state.visible ?? true }), closeOverlay: id => { state.closed = id; },
    readTextFile: async () => JSON.stringify({
      ready: true, features: { usage: { ready: true, python: ["/python", "-B"] } },
    }),
    exec: async (_command, args) => {
      state.actions.push(args.slice(2));
      if (state.error) return { code: 1 };
      const total = state.total;
      const periods = state.periods ?? [{ start: "2026-12-01", end: "2027-01-01", total }];
      const selection = args.indexOf("--selected");
      return { code: 0, stdout: JSON.stringify({
        active: state.active, last_sync: "2026-12-29T00:00:00Z", warnings: [],
        periods, previous: state.previous, next: state.next,
        selected: selection < 0 ? periods.at(-1).start
          : periods.find(item => item.start <= args[selection + 1] && args[selection + 1] < item.end).start,
        summary: { total, input: 100, cached_input: 40, output: 25, reasoning: 5 },
        projects: total ? [project] : [],
        models: total ? [{ model: "example", effort: "unknown", total, reasoning: 5,
          requests: null, median_tokens: null }] : [],
        options: { projects: [project], models: ["example"], efforts: ["unknown"] },
      }) };
    },
  });
  const view = new Usage();
  const cx = {
    notify() {},
    spawn(action) { state.pending = action(cx); },
    timer: { every(_delay, tick) { state.tick = () => tick(cx); } },
  };
  state.render = () => { elements.clear(); view.render(cx); };
  state.click = async id => {
    elements.get(id).on_click({}, cx);
    await state.pending;
    state.render();
  };
  state.select = async name => {
    state.elements.get("options-" + name).on_open_change(true, cx);
    state.render();
    assert.equal(state.elements.get("options-" + name).open, true);
    await state.click("filter-" + name + "-0");
    assert.equal(state.elements.get("options-" + name).open, false);
  };
  state.resize = width => {
    elements.get("usage-dashboard").on_size_change({ width }, cx);
    state.render();
  };
  view.init({}, cx);
  return state;
}

test("Usage displays exact totals and filters by project, model and effort", async () => {
  const state = fixture();
  await state.pending;
  state.render();
  assert.equal(state.elements.get("total").child, "125");
  assert.equal(state.elements.get("project-0").tooltip, "/root");
  assert.equal(state.elements.get("period-0").tooltip, "1 – 31 Des 2026 · 125 token");
  assert.equal(state.elements.get("period-0").h_full, true);
  state.resize(1000);
  assert.equal(state.elements.get("bar-0").h, 95);
  assert.ok(state.elements.has("model-0"));
  assert.equal(state.elements.has("median-0"), false);
  await state.click("week");
  await state.select("project");
  await state.select("model");
  await state.select("effort");
  const args = state.actions.at(-1);
  assert.equal(args[1], "week");
  assert.deepEqual([...args.slice(3)], ["--project", "/root", "--model", "example", "--effort", "unknown"]);
  await state.click("filter-model");
  assert.deepEqual([...state.actions.at(-1).slice(3)], ["--project", "/root", "--effort", "unknown"]);
  assert.ok(state.actions.every(args => args[0] !== "import" && args[0] !== "start"));
});

test("Usage adapts to zoom and preserves the last report on a failed refresh", async () => {
  const state = fixture();
  await state.pending;
  state.render();
  state.resize(1000);
  assert.equal(state.elements.get("breakdown").flex_row, true);
  state.zoom = 2;
  state.render();
  assert.equal(state.elements.get("breakdown").flex_col, true);
  state.error = true;
  await state.click("refresh");
  assert.ok(state.elements.has("warning"));
  assert.equal(state.elements.get("total").child, "125");
  await state.click("close");
  assert.equal(state.closed, "dialog");
});

test("An inactive dashboard stays read-only and follows new usage", async () => {
  const state = fixture();
  state.active = false;
  await state.pending;
  state.render();
  assert.ok(state.elements.has("inactive"));
  assert.equal(state.actions.some(args => args[0] === "sync"), false);
  state.active = true;
  state.total = 0;
  state.stamp = "new";
  state.visible = false;
  state.tick();
  await state.pending;
  state.render();
  assert.equal(state.elements.get("total").child, "0");
  assert.equal(state.elements.get("bar-0").h, 0);
});

test("Arrows page by 12 months or weeks, preserve filters and stop at usage bounds", async () => {
  const state = fixture();
  const december = { start: "2026-12-01", end: "2027-01-01", total: 125 };
  state.previous = "2025-12-01";
  await state.pending;
  state.render();
  await state.select("project");
  assert.equal(state.elements.get("next").disabled, true);
  assert.equal(state.elements.get("next").on_click, undefined);

  state.periods = [{ start: "2025-12-01", end: "2026-01-01", total: 20 }];
  state.previous = null;
  state.next = "2026-12-01";
  await state.click("previous");
  assert.deepEqual([...state.actions.at(-1)], ["report", "month", "2025-12-01", "--project", "/root"]);
  assert.equal(state.elements.get("previous").disabled, true);
  assert.equal(state.elements.get("previous").on_click, undefined);

  state.periods = [december];
  state.next = null;
  await state.click("next");
  assert.equal(state.actions.at(-1)[2], "2026-12-01");
  assert.equal(state.elements.get("next").disabled, true);

  state.periods = [{ start: "2026-12-28", end: "2027-01-04", total: 125 }];
  state.previous = "2026-10-05";
  await state.click("week");
  assert.equal(state.elements.get("next").disabled, true);
  state.periods = [{ start: "2026-10-05", end: "2026-10-12", total: 40 }];
  state.previous = null;
  state.next = "2026-12-28";
  await state.click("previous");
  assert.equal(state.actions.at(-1)[2], "2026-10-05");
  assert.equal(state.elements.get("previous").disabled, true);
  await state.click("next");
  assert.equal(state.actions.at(-1)[2], "2026-12-28");
});

test("Repeated clicks on a bar keep the chart range and selection stable", async () => {
  const state = fixture();
  state.periods = [
    { start: "2026-10-01", end: "2026-11-01", total: 5 },
    { start: "2026-11-01", end: "2026-12-01", total: 20 },
    { start: "2026-12-01", end: "2027-01-01", total: 125 },
  ];
  await state.pending;
  state.render();
  const original = state.actions.at(-1)[2];

  await state.click("period-1");
  await state.click("period-1");
  assert.equal(state.actions.at(-1)[2], original);
  assert.equal(state.elements.get("period-1").selected, true);
  assert.equal(state.elements.get("period-2").selected, false);
  await state.select("project");
  assert.equal(state.actions.at(-1)[4], "2026-11-01");
  await state.click("period-0");
  assert.equal(state.actions.at(-1)[2], original);
  assert.equal(state.elements.get("previous").disabled, true);
  assert.equal(state.elements.get("next").disabled, true);
});
