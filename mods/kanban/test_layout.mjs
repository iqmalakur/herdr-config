import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const source = ["ui.js", "files.js", "project-view.js", "context.js", "main.js"].map(name =>
  readFileSync(new URL(name, import.meta.url), "utf8")
    .replace(/^import [^;]+;$/gm, "")
    .replace(/^export (default )?/gm, "")
).join("\n");

// Record the layout and event handlers without a running Herdr window.
function fixture(zoom = 1) {
  const elements = new Map();
  const revealed = [];
  const opened = [];
  const text = [];
  const boardScroll = {
    offset: () => ({ x: 108 }),
    scroll_to_item: index => revealed.push(index),
  };
  const cx = {
    notify() {},
    stop_propagation() {},
    open_url: url => opened.push(url),
    timer: {
      after(_delay, callback) {
        cx.measure = callback;
        return {};
      },
    },
  };

  function element(id) {
    const state = {};
    const node = new Proxy(state, {
      get(target, method) {
        if (method === "state") return target;
        return (...args) => {
          if (method === "when" && args[0]) args[1](node);
          if (method === "id") elements.set(args[0], target);
          if (method === "child" && typeof args[0] === "string") text.push(args[0]);
          target[method] = args[0] ?? true;
          return node;
        };
      },
    });
    if (id) elements.set(id, state);
    return node;
  }

  const Kanban = runInNewContext(source + "\nKanban", {
    View: class {},
    div: () => element(),
    h_flex: () => element(),
    v_flex: () => element(),
    svg: () => element(),
    Button: { new: element },
    Popover: { new: element },
    v_virtual_list: element,
    Scrollbar: { vertical: () => element() },
    ScrollHandle: { new: () => boardScroll },
    VirtualListScrollHandle: { new: () => ({}) },
    checking: () => true,
    props: () => ({}),
    settings: () => ({ zoom }),
    theme: () => ({}),
  });
  const view = new Kanban();
  view.init({}, cx);
  view.setup = { python: ["/python", "-B"], code: ["/code"] };
  view.projects = [{ id: 1, name: "A" }];
  view.tasks = ["todo", "doing", "review", "done"].map((status, index) => ({
    id: index + 1, task_ref: "#pbsb-" + (index + 1), project: "A", status, priority: "low", title: "Uji",
    goal: "Periksa", next_step: "Tinjau", updated_at: "2026-12-28",
  }));

  function render() {
    elements.clear();
    text.length = 0;
    view.render();
  }

  function resize(width) {
    elements.get("kanban-modal").on_size_change({ width }, cx);
    render();
  }

  function click(id) {
    elements.get(id).on_click({}, cx);
    render();
  }

  render();
  return { view, cx, elements, revealed, opened, text, render, resize, click, setZoom: value => { zoom = value; } };
}

test("Zoom reveals column shortcuts and the project filter clears unrelated details", () => {
  const { view, elements, revealed, render, resize, click, setZoom } = fixture();
  view.projects.push({ id: 2, name: "B" });
  view.tasks[2].request = "Periksa hasil.";
  resize(960);
  assert.equal(elements.has("column-navigation"), false);

  setZoom(1.5);
  render();
  click("jump-review");
  assert.deepEqual(revealed, [2]);
  click("task-3");
  assert.ok(elements.has("review-request"));
  elements.get("project-filters").on_open_change(true, { notify() {} });
  render();
  assert.equal(elements.get("project-filters").open, true);

  click("project-2");
  assert.equal(elements.get("project-filters").open, false);
  assert.equal(view.selected, null);
  assert.equal(elements.has("task-3"), false);
  click("project-null");
  assert.ok(elements.has("task-3"));
});

test("Keep four columns and restore the visible column after widening", () => {
  const { view, elements, revealed, resize, cx } = fixture();
  resize(903);
  const board = elements.get("kanban-board");
  assert.equal(board.overflow_x_scrollbar, true);
  assert.equal(board.gap, 12);
  assert.equal(board.p, 14);
  assert.equal(board.children.length, 4);
  assert.ok(board.children.every(column => column.state.min_w === 240));
  assert.ok(board.children.every(column => column.state.w === 240));
  assert.equal(4 * board.children[0].state.min_w + 3 * board.gap + 2 * board.p, 1024);
  assert.equal(elements.get("task-ref-1").child, "#pbsb-1");

  resize(650);
  view.rememberColumn(cx);
  cx.measure();
  resize(904);
  assert.equal(elements.get("kanban-board").overflow_x_scrollbar, undefined);
  assert.equal(elements.has("column-navigation"), false);
  assert.ok(elements.get("kanban-board").children.every(column => column.state.min_w === 210));
  assert.deepEqual(revealed, []);
  resize(650);
  assert.deepEqual(revealed, [2]);
});

test("Switch detail and preview between layouts without losing selection", () => {
  const { view, elements, resize, click, render } = fixture(2);
  resize(2828);
  click("project-1");
  click("task-3");
  assert.equal(elements.get("detail-ref-3").child, "#pbsb-3 · A");
  const file = { reference: "a.js:2", line: 2, lines: ["A", "B"] };
  view.preview = file;
  render();
  const scroll = elements.get("file-preview").track_scroll;
  assert.equal(elements.has("edit-file"), true);
  delete view.setup.code;
  render();
  assert.equal(elements.has("edit-file"), false);
  assert.equal(elements.get("detail-sidebar").w, 390);
  assert.ok(elements.get("detail-sidebar").transition);
  assert.equal(elements.get("preview-panel").h, "42%");

  resize(2826);
  assert.equal(elements.get("detail-sidebar").absolute, true);
  assert.equal(elements.get("detail-sidebar").w, 1413);
  assert.equal(elements.get("preview-panel").absolute, true);
  assert.equal(view.preview, file);
  assert.equal(elements.get("file-preview").track_scroll, scroll);
  click("task-1");
  assert.equal(view.selected, 3);

  resize(2828);
  assert.equal(elements.get("detail-sidebar").w, 390);
  assert.equal(view.preview, file);
  assert.equal(view.projectId, 1);
  resize(1400);
  assert.equal(elements.get("preview-panel").absolute, true);
  click("close-preview");
  assert.equal(view.selected, 3);
  assert.equal(view.preview, null);
  assert.equal(elements.get("detail-sidebar").w, 700);
  click("close-detail");
  assert.equal(view.selected, null);
  assert.equal(view.projectId, 1);
});

test("Show references only in detail and allow file previews", () => {
  const { view, elements, click, render } = fixture();
  view.tasks[0].references = "[Filter](filter.js:4)";
  render();

  assert.equal(elements.has("detail-link-2-0-0"), false);
  click("task-1");

  const link = elements.get("detail-link-2-0-0");
  assert.equal(link.child, "Filter");
  assert.equal(link.tooltip, "filter.js:4");
  assert.equal(link.cursor_pointer, true);
});

test("Route file and web links separately and reject unsupported schemes", () => {
  const { view, elements, opened, click } = fixture();
  const jira = "https://jira.example.test/browse/PROJ-123";
  const slack = "https://slack.example.test/archives/C123/p456?thread_ts=123.45&cid=C123";
  view.tasks[0].references = [
    "[Filter](filter.js:4)", "[Jira](" + jira + ")", "Slack (" + slack + ").",
    "[Local](file:///tmp/a.js)", "[Other](javascript:alert(1))", "[Invalid](https:///bad)",
  ].join("\n");
  const files = [];
  view.openFile = (task, path) => files.push([task.id, path]);

  click("task-1");
  click("detail-link-2-0-0");
  click("detail-link-2-1-0");
  click("detail-link-2-2-7");

  assert.deepEqual(files, [[1, "filter.js:4"]]);
  assert.deepEqual(opened, [jira, slack]);
  assert.equal(elements.get("detail-link-2-1-0").tooltip, jira);
  assert.equal(elements.has("detail-link-2-3-0"), false);
  assert.equal(elements.has("detail-link-2-4-0"), false);
  assert.equal(elements.has("detail-link-2-5-0"), false);
});

test("Show the type on the card and both optional fields in details", () => {
  const { view, text, click, render } = fixture();
  view.tasks[0].source = "Tiket Jira dari PM";
  view.tasks[0].task_type = "bug";
  render();

  assert.ok(text.includes("bug"));
  assert.ok(!text.includes("Tiket Jira dari PM"));
  click("task-1");
  assert.ok(text.includes("Sumber"));
  assert.ok(text.includes("Tiket Jira dari PM"));
  assert.ok(text.includes("Jenis tugas"));
  assert.equal(text.filter(value => value === "bug").length, 2);

  click("close-detail");
  click("task-2");
  assert.ok(!text.includes("Sumber"));
  assert.ok(!text.includes("Jenis tugas"));
});

test("Cards and details show Indonesian dates and local time", () => {
  const { view, text, click } = fixture();
  view.tasks[0].updated_at = new Date(2026, 11, 30, 9, 5).toISOString();
  view.tasks[1].updated_at = new Date(2026, 0, 5, 14, 30).toISOString();

  click("task-1");

  assert.equal(text.filter(value => value === "30 Desember 2026 · 09:05").length, 2);
  assert.ok(text.includes("5 Januari 2026 · 14:30"));
});

test("A failed preview can be closed in narrow mode", () => {
  const { view, elements, resize, click, render } = fixture();
  resize(360);
  click("task-2");
  view.preview = { reference: "missing.js", error: "File tidak tersedia." };
  render();

  assert.equal(elements.has("edit-file"), false);
  assert.equal(elements.get("preview-panel").absolute, true);
  click("close-preview");
  assert.equal(view.selected, 2);
  assert.equal(view.preview, null);
});

test("Projects displays optional briefs as text and keeps selection on resize", () => {
  const { view, elements, resize, click, render } = fixture();
  view.showProjects = true;
  view.projects = [];
  render();
  assert.equal(elements.has("empty-projects"), true);
  const brief = "Gunakan Python lokal.\n[Catatan](notes.md)";
  const root = "/work/" + "folder/".repeat(20);
  view.projects = [
    { id: 1, name: "A", root: "/a", brief: null },
    { id: 2, name: "B", root, brief, code: "pbsb" },
  ];

  resize(900);
  assert.equal(elements.get("project-list").w, 240);
  assert.equal(elements.get("project-brief").child, "Belum ada brief");
  click("project-2");
  assert.equal(elements.get("project-code").child, "pbsb");
  const segments = elements.get("project-root").children;
  assert.equal(segments.map(segment => segment.state.child).join(""), root);
  assert.equal(elements.get("project-brief").child, brief);
  assert.equal(elements.has("edit-file"), false);
  assert.equal(elements.has("send-context"), false);
  assert.equal(elements.has("kanban-board"), false);

  resize(480);
  assert.equal(elements.get("project-list").max_h, "30%");
  assert.equal(elements.get("project-brief").child, brief);
  assert.equal(view.projectId, 2);
});
