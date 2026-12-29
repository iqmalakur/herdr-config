# Herdr Config

Personal Herdr configuration with an Indonesian Kanban board for tracking work across projects.
Agents create tasks only on request. Ask an agent to track work in Kanban or
resume an existing task by ID. Agents manage cards through a local Python CLI.
You can review progress and send task context from the board.

## Install

Launch Herdr once to create its configuration directory and built-in mods.
This layout and its tab bar are based on Herdr App 0.1.21.
The examples use `~/.config/herdr-app`. Substitute your Herdr configuration directory if it differs.

From a separate checkout, copy the custom layout, mods and agent guide.
Back up any existing files with the same names first.

```sh
mkdir -p ~/.config/herdr-app/layouts ~/.config/herdr-app/mods ~/.config/herdr-app/features
cp layouts/kanban.json ~/.config/herdr-app/layouts/
cp -R mods/kanban mods/kanban-tabs ~/.config/herdr-app/mods/
cp features/KANBAN.md ~/.config/herdr-app/features/
```

The [settings](settings.json) and [keyboard shortcuts](keys.json) are optional.
Review the `Cmd` bindings before copying them. Keep your own keymap if you use different shortcuts.

With Herdr running, select the **Kanban** layout in Settings or run this command.

```sh
herdr-app do layout.switch '{"name":"kanban"}'
```

## Set up Kanban

The mods use these executable paths. If your tools are installed elsewhere, update the paths in the linked files.

| Feature | Executable | Configuration |
| --- | --- | --- |
| Board, task count and file preview | `/usr/bin/python3` with SQLite | [Kanban](mods/kanban/main.js) and [tab bar](mods/kanban-tabs/main.js) |
| Send context to an agent | `~/.local/bin/hc` | [Session delivery](mods/kanban/context.js) |
| Open a file in VS Code | `/usr/local/bin/code` | [Kanban](mods/kanban/main.js) |

Register each project once with a unique name and an absolute root directory.
This example registers the Herdr configuration itself.

```sh
cd ~/.config/herdr-app
python3 -B mods/kanban/tasks.py register "Herdr Config" "$PWD"
python3 -B mods/kanban/tasks.py projects
```

Add this line to your global agent instructions, such as `~/.codex/AGENTS.md`.

> Read and follow `~/.config/herdr-app/features/KANBAN.md` before starting work.

The [Kanban guide](features/KANBAN.md) defines the task template, project mapping and status changes.
The first registration creates `data/kanban.sqlite3`. Git ignores this database, including tasks and project paths.
Register your projects again on each new machine.

## Use the board

Select **Kanban** next to **Files** and **Changes**. The count shows how many tasks need your attention.
Filter by project and select a card to see the latest work, review request and next step.

| Column | Meaning |
| --- | --- |
| Belum dikerjakan | Planned work |
| Sedang dikerjakan | Work in progress |
| Perlu tindakan Anda | Waiting for your review or decision |
| Selesai | Completed work |

- Select a file link in the detail panel to preview it. Choose **Buka di VS Code** to open it in the editor.
- **Kirim ke sesi saat ini** targets the agent active when you opened Kanban.
  The agent must be idle and in the same project. If delivery is unavailable, choose **Salin konteks**.
- On narrow windows, scroll horizontally to see more columns. Detail and file preview open as overlays.

## Check the configuration

Run these commands from the config directory. The JavaScript tests require Node.js.

```sh
herdr-app check mods/kanban
herdr-app check mods/kanban-tabs
python3 -B -m unittest discover -s mods/kanban
node --test mods/kanban/test_context.mjs mods/kanban/test_layout.mjs
```

See [AGENTS.local.md](AGENTS.local.md) for repository rules. Git ignores Herdr's generated files, runtime state and built-in mods.
