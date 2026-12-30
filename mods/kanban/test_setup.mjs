import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const ready = {
  ready: true,
  features: { kanban: { ready: true, python: ["/tools/python", "-B"] } },
};

function fixture(name, props = {}) {
  const modules = name === "Tabs" ? ["../kanban-tabs/sidebar.js", "../kanban-tabs/usage.js", "../kanban-tabs/main.js"]
    : ["ui.js", "files.js", "project-view.js", "context.js", "main.js"];
  const source = modules.map(path =>
    readFileSync(new URL(path, import.meta.url), "utf8")
      .replace(/^import [^;]+;$/gm, "")
      .replace(/^export (default )?/gm, "")
  ).join("\n");
  const elements = new Map();
  const commands = [];
  const copies = [];
  const state = { text: null, reads: 0, commands, elements, copies };
  const task = {
    id: 1, task_ref: "#hc-20", title: "Uji", project: "A", status: "todo", priority: "low",
    source: "Boss", task_type: "bug",
    references: "https://slack.example.test/archives/C123/p456?thread_ts=123.45",
    next_step: "Tinjau", updated_at: "2026-12-29", acceptance_criteria: "Filter bekerja",
  };

  function element() {
    const node = new Proxy({}, {
      get(target, method) {
        return (...args) => {
          if (method === "when" && args[0]) args[1](node);
          if (method === "id") elements.set(args[0], target);
          target[method] = args[0];
          return node;
        };
      },
    });
    return node;
  }

  const ViewClass = runInNewContext(source + "\n" + name, {
    View: class {},
    div: element, h_flex: element, v_flex: element, svg: element,
    Button: { new: id => element().id(id) },
    Popover: { new: id => element().id(id) },
    PathBuilder: { fill: element },
    ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
    VirtualListScrollHandle: { new: () => ({}) },
    checking: () => false,
    props: () => props,
    theme: () => ({}),
    settings: () => ({ zoom: 1 }),
    window: () => ({ visible: state.visible ?? true, platform: "linux" }),
    spaces: () => [{ active: true, tabs: [{ id: "one", active: true }] }],
    focused: () => null,
    agents: () => [],
    panes: () => [],
    layout: () => ({}),
    layoutOptions: () => ({}),
    shared: key => state.shared?.[key] ?? null,
    setShared: (key, value) => { state.shared = { ...state.shared, [key]: value }; },
    watchFolder: path => {
      const watch = new Promise(resolve => { state.watches.set(path, resolve); });
      watch.cancel = () => state.watches.get(path)?.([]);
      return watch;
    },
    appHome: () => "/app",
    closeOverlay: id => { state.closed = id; },
    openOverlay: spec => { state.overlay = spec; },
    notify() {},
    readTextFile: async path => {
      assert.equal(path, "/app/data/setup.json");
      state.reads++;
      if (state.text instanceof Error) throw state.text;
      return state.text;
    },
    exec: async (command, args) => {
      commands.push([command, ...args]);
      const action = args.at(-1);
      if (action === "status" || action === "sync") {
        return { code: 0, stdout: JSON.stringify({
          active: state.active, home: "/codex", added: 1, warnings: [], last_sync: "2026-12-29T01:00:00Z",
        }) };
      }
      if (action === "project-details") {
        return { code: 0, stdout: JSON.stringify([{ id: 1, name: "A", root: "/project" }]) };
      }
      const result = action === "count" ? 1 : { projects: [], tasks: [task] };
      return { code: 0, stdout: JSON.stringify(result) };
    },
  });
  const view = new ViewClass();
  const cx = {
    timer: {
      every(_delay, tick) { state.tick = () => tick(cx); },
      after(delay, tick) { if (delay >= 200) tick(cx); },
    },
    notify() {},
    write_to_clipboard: text => copies.push(text),
    spawn(action) { state.pending = action(cx); },
  };
  view.init({}, cx);
  state.view = view;
  state.watches = new Map();
  state.render = () => {
    elements.clear();
    view.render(cx);
  };
  state.refresh = async text => {
    state.text = text;
    state.tick();
    await state.pending;
    state.render();
  };
  state.click = id => elements.get(id).on_click({}, cx);
  return state;
}

for (const name of ["Tabs", "Kanban"]) {
  test(name + " skips inactive setup and refreshes without restarting", async () => {
    const state = fixture(name);
    const id = name === "Tabs" ? "kanban" : "kanban-board";
    await state.pending;
    state.render();
    assert.equal(state.elements.has(id), false);
    const invalid = [
      new Error("Unreadable"), "{", "null", "{}",
      JSON.stringify({ ...ready, ready: false }),
      ...[{ ready: false }, { python: [] }, { python: ["python"] }, { hc: "hc" }]
        .map(changes => JSON.stringify({
          ready: true, features: { kanban: { ...ready.features.kanban, ...changes } },
        })),
    ];

    for (const text of invalid) {
      await state.refresh(text);
      assert.equal(state.elements.has(id), false);
      assert.equal(state.commands.length, 0);
    }

    state.view.rowWidth = 640;
    state.render();
    const inactiveWidth = state.elements.get("tab-one")?.max_w;
    await state.refresh(JSON.stringify(ready));

    assert.equal(state.elements.has(id), true);
    const action = name === "Tabs" ? "count" : "board";
    assert.deepEqual(state.commands, [["/tools/python", "-B", "/app/mods/kanban/tasks.py", action]]);
    if (name === "Tabs") {
      assert.equal(inactiveWidth - state.elements.get("tab-one").max_w, 116);
    } else {
      const reads = state.reads;
      state.click("task-1");
      state.render();
      assert.equal(state.view.selected, 1);
      assert.equal(state.reads, reads);
      assert.equal(state.commands.length, 1);
    }

    await state.refresh(null);
    assert.equal(state.elements.has(id), false);
    assert.equal(state.commands.length, 1);
    assert.equal(state.elements.get("tab-one")?.max_w, inactiveWidth);
    assert.equal(state.view.selected, name === "Tabs" ? "one" : null);
  });
}

test("Direct alerts require setup and copy the latest task without hc", async () => {
  const state = fixture("Kanban", { alert: { taskId: 1, reason: "hc" }, overlay: "alert" });
  await state.pending;
  state.render();
  assert.equal(state.elements.has("copy-context"), false);

  await state.refresh(JSON.stringify(ready));
  state.click("copy-context");
  await state.pending;

  assert.deepEqual(state.copies, [
    "Tugas #hc-20 · A · Uji\nSumber: Boss\nJenis tugas: bug\n" +
      "Referensi: https://slack.example.test/archives/C123/p456?thread_ts=123.45\n" +
      "Kriteria selesai: Filter bekerja\nLangkah berikutnya: Tinjau",
  ]);
  assert.equal(state.commands.length, 1);
  assert.equal(state.commands[0].at(-1), "board");
});

test("Projects can open independently without polling tasks", async () => {
  const tabs = fixture("Tabs");
  const modal = fixture("Kanban", { view: "projects" });
  const projects = { ready: true, python: ["/projects/python", "-B"] };
  const state = JSON.stringify({ ready: true, features: { projects } });
  await Promise.all([tabs.pending, modal.pending]);
  tabs.view.rowWidth = 640;
  await tabs.refresh(JSON.stringify(ready));
  await modal.refresh(JSON.stringify(ready));
  assert.equal(tabs.elements.has("projects"), false);
  assert.equal(modal.elements.has("projects-view"), false);
  assert.deepEqual(modal.commands, []);
  const kanbanOnlyWidth = tabs.elements.get("tab-one").max_w;

  await tabs.refresh(JSON.stringify({ ready: true, features: { ...ready.features, projects } }));
  assert.equal(kanbanOnlyWidth - tabs.elements.get("tab-one").max_w, 86);
  tabs.click("kanban");
  assert.equal(tabs.overlay.kind, "dialog");
  assert.equal(tabs.overlay.modal, false);
  await tabs.refresh(state);
  tabs.click("projects");
  await modal.refresh(state);

  assert.equal(tabs.overlay.props.view, "projects");
  assert.equal(tabs.overlay.kind, "dialog");
  assert.equal(tabs.overlay.modal, false);
  assert.equal(tabs.elements.has("kanban"), false);
  assert.equal(tabs.commands.length, 2);
  assert.equal(modal.elements.has("projects-view"), true);
  assert.equal(modal.elements.has("kanban-board"), false);
  assert.deepEqual(modal.commands, [["/projects/python", "-B", "/app/mods/kanban/tasks.py",
    "project-details"]]);

  await modal.refresh(null);
  assert.equal(modal.elements.has("projects-view"), false);
  assert.equal(modal.view.projects.length, 0);
  assert.equal(modal.commands.length, 1);
});

test("Close buttons target their own dialog and the copy alert stays modal", async () => {
  const setup = JSON.stringify({
    ready: true, features: { ...ready.features, projects: ready.features.kanban },
  });
  for (const view of ["kanban", "projects"]) {
    const state = fixture("Kanban", { view, overlay: view });
    await state.pending;
    await state.refresh(setup);

    if (view === "kanban") {
      state.view.showContextAlert(1, "hc");
      assert.equal(state.overlay.modal, true);
      assert.equal(state.overlay.props.alert.taskId, 1);
    }
    state.click("close");
    assert.equal(state.closed, view);
  }
});

test("Usage reserves tab space independently and opens without importing", async () => {
  const tabs = fixture("Tabs");
  const usage = ready.features.kanban;
  tabs.view.rowWidth = 640;
  await tabs.refresh(JSON.stringify({ ready: true, features: { usage: { ...usage, python: ["python"] } } }));
  const initial = tabs.elements.get("tab-one").max_w;
  assert.equal(tabs.elements.has("usage"), false);
  await tabs.refresh(JSON.stringify({ ready: true, features: { usage } }));
  assert.equal(initial - tabs.elements.get("tab-one").max_w, 76);
  tabs.click("usage");
  assert.equal(tabs.overlay.mod, "usage");
  assert.equal(tabs.overlay.kind, "dialog");
  assert.deepEqual(tabs.commands.map(args => args.at(-1)), ["status"]);

  await tabs.refresh(JSON.stringify({ ready: true, features: { usage, projects: usage, kanban: usage } }));
  assert.equal(tabs.elements.get("usage").w, 76);
  tabs.view.rowWidth = 380;
  tabs.render();
  assert.equal(tabs.elements.get("usage").w, 32);
  assert.ok(tabs.elements.has("projects") && tabs.elements.has("kanban"));
});

test("Active Usage syncs changed rollouts with the dialog closed", async () => {
  const tabs = fixture("Tabs");
  await tabs.pending;
  tabs.active = true;
  tabs.visible = false;
  await tabs.refresh(JSON.stringify({ ready: true, features: { usage: ready.features.kanban } }));
  await new Promise(resolve => setImmediate(resolve));
  const folder = "/codex/sessions";
  assert.deepEqual(tabs.commands.map(args => args.at(-1)), ["status", "sync"]);
  assert.ok(tabs.watches.has(folder));
  tabs.watches.get(folder)([folder + "/rollout-one.jsonl"]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(tabs.commands.map(args => args.at(-1)), ["status", "sync", "sync"]);
  assert.equal(tabs.overlay, undefined);
  await tabs.refresh(null);
  assert.equal(tabs.elements.has("usage"), false);
});

test("A covered window still reserves space for all enabled panels", async () => {
  const tabs = fixture("Tabs");
  await tabs.pending;
  tabs.visible = false;
  const feature = ready.features.kanban;
  await tabs.refresh(JSON.stringify({ ready: true, features: { usage: feature, kanban: feature, projects: feature } }));
  assert.ok(["kanban", "projects", "usage"].every(id => tabs.elements.has(id)));
  assert.deepEqual(tabs.commands.map(args => args.at(-1)), ["status"]);
});

test("Inactive tracking waits for activation instead of polling Python", async () => {
  const tabs = fixture("Tabs");
  await tabs.pending;
  const setup = JSON.stringify({ ready: true, features: { usage: ready.features.kanban } });
  await tabs.refresh(setup);
  await tabs.refresh(setup);
  assert.deepEqual(tabs.commands.map(args => args.at(-1)), ["status"]);
  tabs.active = true;
  tabs.watches.get("/app/data")(["/app/data/usage.sqlite3"]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(tabs.commands.map(args => args.at(-1)), ["status", "status", "sync"]);
});
