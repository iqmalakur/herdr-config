# Set up Herdr Config with a local agent

Ask your agent to follow this file. Tell it which features you want.
For an existing installation, ask it to verify the current setup first.

## Find the installation

1. Identify the operating system, shell and active Herdr configuration directory.
2. Check `herdr-app --help` and the active `HERDR_APP_HOME` override.
3. Confirm the target with the user if several installations match.
4. Launch Herdr once if the target is new.
5. Check the layout and errors with `herdr-app status`.

Use the desktop operating system for mod commands. On Windows, verify native
paths and executables. Check Windows Subsystem for Linux (WSL) separately.
If a terminal path cannot resolve locally, use the copy fallback.

## Install or update

1. Read [features/README.md](features/README.md) and the requested feature guides.
2. Inspect existing custom files and local setup state.
3. Preserve user changes and ask before replacing conflicting files.
4. Copy this guide and the feature index into the active configuration.
5. Keep existing settings, shortcuts, project mappings and task history.

For Projects or Kanban, install both feature guides, `layouts/kanban.json`
and the custom mod folders `mods/kanban` and `mods/kanban-tabs`.
Copy only tracked files. Leave generated files and shipped mods to Herdr.
For upgrades, verify the existing installation and save its state before
installing the new mod code. For fresh installs, verify the installed files first.

For Usage, install [features/USAGE.md](features/USAGE.md), `layouts/kanban.json`
and the custom folders `mods/usage`, `mods/kanban-tabs` and `mods/kanban`.
Usage reads the project registry through the Kanban scripts.
The Projects and Kanban buttons can stay disabled.

## Verify Projects and Kanban

Run these checks from the active configuration directory. Resolve each tool
once using the local shell. Pass paths and arguments separately.

1. Verify Python 3.9 or later with `import sqlite3`.
2. Run `herdr-app check mods/kanban` and `herdr-app check mods/kanban-tabs`.
3. For Projects, run the verified Python command with `mods/kanban/tasks.py project-details`.
4. Confirm that it returns a list of projects, including any optional briefs.
5. For Kanban, run the verified Python command with `mods/kanban/tasks.py board` and then `count`.
6. Confirm that the board returns projects and tasks and the count is an integer.
7. Check `hc send --help` for `--if idle` and `--json` without sending a message.
8. Check the VS Code launcher with `--version` and verify support for `--goto`.

An empty project list or board is valid. Register projects on request or when tracking needs them.
Use an absolute native executable path for each tool. Include fixed arguments
in order. On Windows, prefer a native Python executable over a shell alias.
Use a VS Code launcher that runs directly through Herdr. On Windows, avoid batch files.
Omit unavailable optional tools. Without `hc`, the board offers **Salin konteks**.
Without VS Code, the preview hides **Buka di VS Code**.

## Verify Usage

1. Verify Python 3.9 or later with SQLite and check the local Codex installation.
2. Run `herdr-app check mods/usage` and `herdr-app check mods/kanban-tabs`.
3. Run the verified Python command with `mods/usage/usage.py status`.
4. Check the JSON result and the resolved Codex home.
5. Run the same script with `report month` and today's local date in ISO format.
6. Confirm the report contains 12 periods and a summary.
7. Save `features.usage` with the verified Python command.

An inactive status is valid. Setup must never start tracking or import history.
Follow the [Usage guide](features/USAGE.md) for a separate activation request.

## Upgrade existing task IDs

For an existing database, inspect `project-details` and `board` before migration.
Confirm the code for each project without a code. Verify its name and root.
Resolve any unregistered task projects before continuing.

Run the verified Python command with `mods/kanban/tasks.py migrate-ids`.
Pass one `--project ID CODE` pair per unassigned project.
For example, use `--project 1 hc --project 2 pwa --project 3 pbsb` only
after verifying that those IDs match the intended projects.

Check that every existing task has its original number and a new `task_ref`.
Verify that project roots, briefs, revisions and task history match the original data.
The migration preserves existing codes. New installations assign codes during registration.

## Save local setup

Store verified results in `data/setup.json` in the active configuration.
Keep this file local. Git ignores it. Never copy another device's setup.
Use UTF-8 JSON. This example shows a complete Linux installation.

```json
{
  "ready": true,
  "features": {
    "projects": {
      "ready": true,
      "python": ["/usr/bin/python3", "-B"]
    },
    "usage": {
      "ready": true,
      "python": ["/usr/bin/python3", "-B"]
    },
    "kanban": {
      "ready": true,
      "python": ["/usr/bin/python3", "-B"],
      "hc": ["/home/user/.local/bin/hc"],
      "code": ["/usr/bin/code"]
    }
  }
}
```

Set the top-level `ready` flag after verifying the base installation.
Set each feature's `ready` flag only after its required checks pass.
Use `false` for incomplete setup. Keep other feature entries intact.
For Projects, Kanban and Usage, include the verified Python command with `-B` in each active entry.
Store each command as an array with the executable first.
Use the actual device paths. On Windows, escape backslashes in JSON.
For example, a Python command can be `["C:\\Python312\\python.exe", "-B"]`.

1. Create the `data` directory if needed.
2. Read any existing setup state and preserve unrelated entries.
3. Write the new state to a temporary file in the same directory.
4. Validate the JSON and check for concurrent changes.
5. Replace `setup.json` atomically using the local platform's file API.
6. Read back the saved state.

If the existing file is invalid, report the problem before replacing it.
On a tool change or command failure, offer to repeat the affected checks.
Keep tool discovery in setup. The mods read the saved state on opening
and refresh it with their existing timers.

## Verify activation

Select the **Kanban** layout. Check the active buttons beside **Files** and **Changes**.
Allow five seconds for a visible tab bar to refresh.
For Projects, check the project names, root directories and optional briefs.
For Kanban, check the project filter and task count.
For Usage, check the button beside Projects and confirm the dashboard matches the status command.
Confirm that missing optional tools have the expected fallback.
Report the active features, missing tools, changes and checks skipped.

## Connect global agent instructions

Identify the user's global agent instructions, such as `~/.codex/AGENTS.md`
or `~/.claude/CLAUDE.md`. Show the exact proposed change for each file.
Use one reference to the installed feature index. For the default location, use this line.

> Read and follow `~/.config/herdr-app/features/README.md` before starting work.

Use the actual absolute path for a custom installation.
If the reference already exists, keep it. If only the old Kanban reference
exists, propose replacing that line. Preserve all unrelated instructions.
Ask for explicit permission before creating or editing the global file.
If the user declines or gives no answer, leave it untouched.
Verified features remain available. After approval, verify that exactly one
reference exists. Repeat setup without adding duplicate instructions.
