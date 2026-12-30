# Herdr Config

Personal Herdr configuration with an Indonesian Kanban board for tracking work across projects.
Agents create tasks only on request. Ask an agent to track work in Kanban or
resume an existing task by its full ID, such as `#hc-20`. Agents manage cards through a local Python CLI.
You can review progress and send task context from the board.

## Install

Launch Herdr once. Open this checkout with your local agent and ask it to
follow [SETUP.md](SETUP.md). The guide covers macOS, Linux and native Windows.
The layout and tab bar are based on Herdr App 0.1.21.

The agent verifies the installation and saves the results in `data/setup.json`.
It asks for permission before connecting the [feature index](features/README.md)
to global `AGENTS.md` or `CLAUDE.md` instructions. The board works without that connection.

The [settings](settings.json) and [keyboard shortcuts](keys.json) are optional.
Keep your own keymap if you use different shortcuts.

## Projects and Kanban

Both features require Python 3.9 or later with SQLite. The agent verifies the
local command during setup. Context delivery needs `hc` and opening files
in VS Code needs its CLI. Both are optional.

Select the **Kanban** layout in Settings. Each button appears when the base
setup and its feature are ready. If a tool moves, ask your agent to verify setup again.

Open **Projects** to see project names, root directories and optional local briefs.
Each project has a stable code and a separate task sequence. Deleting tasks leaves gaps.
Ask your agent to register a project or update its brief. The [Projects guide](features/PROJECTS.md)
explains how agents use the brief during ordinary work.

The [Kanban guide](features/KANBAN.md) defines the task template, project mapping and status changes.
The first registration creates `data/kanban.sqlite3`. Git ignores this database.
It stores tasks, project paths and briefs on the current device.

## Codex Usage

Open **Usage** in the upper-right corner of the **Kanban** layout.
Compare weekly or monthly token use by project, model and reasoning.
Ask an agent to start tracking from now or import existing history.
The [Usage guide](features/USAGE.md) describes both choices.

The tab bar syncs active tracking while Herdr runs, even with the dialog closed.
The dashboard reads local usage from `data/usage.sqlite3`.
Setup alone leaves tracking inactive.

## Use the board

Select **Kanban** next to **Files** and **Changes**. The count shows how many tasks need your attention.
Filter by project and select a card to see the latest work, review request and next step.
Cards show the task type when set. The detail panel and shared context also
show the source, type, background, scope, references and acceptance criteria when available.

| Column | Meaning |
| --- | --- |
| Belum dikerjakan | Planned work |
| Sedang dikerjakan | Work in progress |
| Perlu tindakan Anda | Waiting for your review or decision |
| Selesai | Tasks you explicitly asked the agent to mark as complete |

- Select a file link in the detail panel to preview it. Choose **Buka di VS Code** to open it in the editor.
- **Kirim ke sesi saat ini** targets the agent active when you opened Kanban.
  The agent must be idle and in the same project. If delivery is unavailable, choose **Salin konteks**.
- On narrow windows, select a column shortcut or scroll horizontally. Detail and file preview open as overlays.

## Check the configuration

Run these commands from the config directory. The JavaScript tests require Node.js.

```sh
herdr-app check mods/kanban
herdr-app check mods/kanban-tabs
herdr-app check mods/usage
python3 -B -m unittest discover -s mods/kanban
python3 -B -m unittest discover -s mods/usage
node --test mods/kanban/test_context.mjs mods/kanban/test_layout.mjs mods/kanban/test_setup.mjs
node --test mods/usage/test_dashboard.mjs
```

See [AGENTS.local.md](AGENTS.local.md) for repository rules. Git ignores Herdr's generated files, runtime state and built-in mods.
