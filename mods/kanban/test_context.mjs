import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

// Herdr supplies the imports at runtime. Keep the terminal and clipboard out of tests.
const source = ["context.js", "main.js"].map(name =>
  readFileSync(new URL(name, import.meta.url), "utf8")
    .replace(/^import [^;]+;$/gm, "")
    .replace(/^export (default )?/gm, "")
).join("\n");

test("Send only to the original idle agent and offer copying only on refusal", async () => {
  const origin = { space: "s1", tab: "tab1", pane: "p1", terminal: "t7", app: "codex" };
  const agent = { ...origin, address: "t7", status: "idle" };
  const pane = { ...origin, cwd: "/project/src" };
  const task = { id: 1, project: "A", title: "Uji", goal: "Periksa hasil" };
  const board = { projects: [{ name: "A", root: "/project" }], tasks: [task] };
  const sends = [], alerts = [], notices = [];
  let result = { code: 0, stdout: '{"turn":3,"started":true}' };
  const Kanban = runInNewContext(source + "\nKanban", {
    View: class {},
    agents: () => [agent],
    panes: () => [pane],
    spaces: () => [{ id: "s1", tabs: [{ id: "tab1" }] }],
    home: () => "/home",
    appHome: () => "/app",
    props: () => ({ overlay: "board" }),
    closeOverlay: () => {},
    openOverlay: spec => alerts.push(spec.props.alert),
    notify: notice => notices.push(notice),
    exec: async (command, args) => {
      if (args[2] === "board") return { code: 0, stdout: JSON.stringify(board) };
      sends.push([...args]);
      return result;
    },
  });
  const view = new Kanban();
  view.origin = origin;
  view.selected = task.id;
  let pending;
  const cx = { notify() {}, spawn: action => { pending = action(cx); } };
  const click = () => view.sendContext(task, cx);

  click();
  click();
  await pending;
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0].slice(0, 5), ["send", "--if", "idle", "--json", "t7"]);
  assert.match(sends[0][5], /Tugas #1 · A · Uji\nTujuan: Periksa hasil/);
  assert.equal(alerts.length, 0);
  assert.equal(notices.at(-1).level, "success");

  board.tasks[0] = { ...task, terminal: "t9" };
  click();
  await pending;

  assert.equal(sends.length, 2);
  assert.deepEqual(sends[1], sends[0]);
  view.origin = null;
  click();
  await pending;

  assert.equal(sends.length, 2);
  assert.equal(alerts.length, 1);
  view.origin = origin;
  agent.status = "working";
  click();
  await pending;

  assert.equal(sends.length, 2);
  assert.equal(alerts.length, 2);

  agent.status = "idle";
  result = { code: 10, stderr: '{"error":{"kind":"status_mismatch"}}' };
  click();
  await pending;
  assert.equal(alerts.length, 3);

  result = { code: 1, stderr: "Connection lost" };
  click();
  await pending;
  assert.equal(sends.length, 4);
  assert.equal(alerts.length, 3);
  assert.equal(notices.at(-1).level, "warning");
});
