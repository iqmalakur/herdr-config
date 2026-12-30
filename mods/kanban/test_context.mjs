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
  const task = {
    id: 1, task_ref: "#pwa-1", project: "A", title: "Uji", goal: "Periksa hasil",
    source: "permintaan penambahan fitur dari PM di Slack", task_type: "feature",
    background: "Filter gagal", scope: "Tanggal",
    references: "Setelah #pwa-2\n[Jira](https://jira.example.test/browse/PROJ-123)",
    acceptance_criteria: "Hari terakhir muncul",
  };
  const board = { projects: [{ name: "A", root: "/project" }], tasks: [task] };
  const sends = [], alerts = [], notices = [];
  const resolutions = [];
  let project = board.projects[0];
  let wsl;
  let platform = "macos";
  let moveAfterResolve = false;
  let result = { code: 0, stdout: '{"turn":3,"started":true}' };
  const Kanban = runInNewContext(source + "\nKanban", {
    View: class {},
    agents: () => [agent],
    panes: () => [pane],
    spaces: () => [{ id: "s1", tabs: [{ id: "tab1" }] }],
    settings: () => ({ wsl }),
    window: () => ({ platform }),
    appHome: () => "/app",
    props: () => ({ overlay: "board" }),
    closeOverlay: () => {},
    openOverlay: spec => alerts.push(spec.props.alert),
    notify: notice => notices.push(notice),
    exec: async (command, args, options) => {
      if (command === "/tools/python") {
        assert.deepEqual([...args.slice(0, 2)], ["-B", "/app/mods/kanban/tasks.py"]);
        if (args[2] === "board") return { code: 0, stdout: JSON.stringify(board) };
        assert.equal(args[2], "resolve");
        resolutions.push(args[4]);
        if (moveAfterResolve) pane.cwd = "/other";
        return { code: 0, stdout: JSON.stringify(project) };
      }
      assert.equal(command, "/tools/hc");
      assert.equal(options.timeout, 90000);
      sends.push([...args]);
      return result;
    },
  });
  const view = new Kanban();
  view.setup = { python: ["/tools/python", "-B"], hc: ["/tools/hc"] };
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
  assert.equal(sends[0][5], [
    "Tugas #pwa-1 · A · Uji",
    "Sumber: permintaan penambahan fitur dari PM di Slack",
    "Jenis tugas: feature",
    "Latar belakang: Filter gagal",
    "Tujuan: Periksa hasil",
    "Scope: Tanggal",
    "Referensi: Setelah #pwa-2",
    "[Jira](https://jira.example.test/browse/PROJ-123)",
    "Kriteria selesai: Hari terakhir muncul",
  ].join("\n"));
  assert.equal(alerts.length, 0);
  assert.equal(notices.at(-1).level, "success");
  assert.match(notices.at(-1).title, /#pwa-1/);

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
  assert.match(notices.at(-1).title, /#pwa-1/);

  result = { code: 0, stdout: '{"turn":4}' };
  platform = "windows";
  pane.cwd = "C:\\Projects\\A Folder\\src";
  click();
  await pending;

  assert.equal(resolutions.at(-1), pane.cwd);
  assert.equal(sends.length, 5);

  project = { name: "Nested" };
  click();
  await pending;
  project = board.projects[0];
  moveAfterResolve = true;
  click();
  await pending;
  moveAfterResolve = false;
  wsl = "Ubuntu";
  click();
  await pending;

  assert.equal(sends.length, 5);
  assert.equal(alerts.length, 6);

  wsl = undefined;
  click();
  await pending;

  assert.equal(sends.length, 5);
  assert.equal(alerts.length, 7);
  view.setup.hc = undefined;
  click();
  await pending;

  assert.equal(sends.length, 5);
  assert.match(alerts.at(-1).reason, /hc/);
});
