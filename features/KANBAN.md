# Herdr Kanban

Track every job by default. Skip tracking only when the user explicitly
requests it for that job. Do not create or update a card for skipped work.
Use the local command below. The board is read-only for the user.

## Before starting

1. Identify the project root from the requested work. For a Git project,
   run `git rev-parse --show-toplevel` in the target repository.
2. Resolve that root and read the existing cards.
3. If the project is new, register it before creating a task.
4. Look for an unfinished card for the same project and goal.
5. Resume the existing card or create one before starting the work.
6. If tracking fails, report the blocker and wait for a resolution.

Use this command prefix for the examples below. The command returns JSON.

```sh
kanban() { python3 -B ~/.config/herdr-app/mods/kanban/tasks.py "$@"; }
kanban projects
kanban resolve /Users/senja/.config/herdr-app
kanban list
```

## Project mapping

Use the exact canonical name returned by `resolve`. The nearest registered
ancestor wins for a subdirectory. Check the actual root for nested projects.
Each root and name must be unique. Keep separate worktrees distinct.

Use the known project name when registering a new root. Otherwise use its
folder name. Ask the user when the name or root is ambiguous.
Never register an alias for an existing root.

```sh
kanban register "Project name" "/absolute/path/to/project"
kanban rename 1 "New project name"
```

Use the project ID from `projects` for a rename. Renaming updates its cards.
When a legacy project has a verified root, use `register` with
`--from-name "Old name"` to link those cards. Never merge unrelated projects.
The mapping and tasks live in the local SQLite database. Do not edit it directly.

## Assign the session for Buka sesi

Leave `terminal` empty by default. Add an address only when you can
verify that the terminal belongs to the agent doing this task.
If the session is missing or uncertain, keep the card without **Buka sesi**.

1. Treat `HC_TERMINAL_ID` as a candidate. A shared daemon can inherit
   an address from another project.
2. Run `herdr-app ls` and find the matching agent, space, tab and terminal.
3. Verify the live working directory with `hc get <address> --json`.
   Read only the address and directory metadata. Never inspect terminal output.
4. Resolve the directory with `kanban resolve <directory>`.
   Confirm the result matches the task project.
5. Record the agent name and the verified address in `terminal`.
   Repeat the checks on handoff or when changing sessions.

Never guess the address or use the active tab as a fallback.
If any check fails, omit `terminal` on creation.
On an existing card, explicitly set `"terminal": ""` to clear the address.
Omitting it on update would keep the previous address.
Keep tracking work without a session link. The board checks the live
target again before navigating.

## Send task context

**Kirim ke sesi saat ini** checks the session active when Kanban opened.
The board sends the latest context with `hc send --if idle` to a verified agent.
Herdr can wait up to 60 seconds after the last key on an unfinished draft.
The message may arrive after a tab switch. Never clear the draft automatically.
If delivery is unavailable or refused, the board shows an alert.
Choose **Salin konteks** to copy the latest card details or **Batal** to cancel.
If delivery is uncertain, check the session before trying again.
Never retry automatically.
Check the displayed space, tab, agent and terminal before pasting.
If the session is unavailable, choose the correct destination manually.
Review any unfinished draft before pasting with Cmd+V.
Copying leaves the card and its recorded session unchanged.
Update the card only when work starts or resumes.

## Task template

Write card text in Indonesian. Omit credentials and sensitive information.
Use a short title, a concrete goal and the registered project name.
Set `priority` to `low`, `medium` or `high`. The default is `low`.
Include the latest outcome, the next action and any decision the user needs.

| Status | When to use it | Required fields beyond project, title and goal |
| --- | --- | --- |
| todo | Work is planned | next_step |
| doing | Work starts, resumes or reaches a milestone | agent, progress, next_step |
| review | The user needs to decide, grant access or review work | agent, progress, next_step, request |
| done | Work is complete | agent, progress, evidence |

Use `get` before each update. Replace the example ID and revision with
the latest values. Omitted fields retain their values.
On a conflict, reread the card and reconcile the changes.
Keep the same task ID when changing sessions.

```sh
kanban create '{
  "project": "Herdr Config",
  "title": "Periksa tampilan kartu",
  "goal": "Pastikan identitas tugas terlihat di papan.",
  "status": "doing",
  "agent": "Codex",
  "progress": "Memulai pemeriksaan tampilan.",
  "next_step": "Periksa posisi ID pada kartu."
}'
kanban get 1
kanban update 1 1 '{
  "status": "review",
  "progress": "ID sudah tampil di samping nama proyek.",
  "request": "Periksa keterbacaan ID pada jendela sempit.",
  "next_step": "Tindak lanjuti hasil tinjauan.",
  "evidence": "Pemeriksaan [mod Kanban](mods/kanban/main.js:34) lulus."
}'
kanban get 1
kanban update 1 2 '{
  "status": "done",
  "progress": "Tampilan kartu sudah disetujui.",
  "evidence": "Pemeriksaan Herdr dan tinjauan pengguna selesai."
}'
```

Update the card at each milestone. Keep it in `review` until the user
responds. Leaving review clears the request. Completion clears the next step.
Record the checks performed and any checks skipped.
Use `kanban count` to count all tasks awaiting the user.

## File references

Use explicit Markdown links in task text. Write the path relative to the
registered root. Add a positive line number when it helps the user.
For example, use `[tampilan kartu](mods/kanban/main.js:34)`.
The user can preview the file in Kanban and choose **Buka di VS Code**.
Only reference verified, non-sensitive text files inside the project.
Avoid hidden paths, symlinks, absolute paths and external URLs.
The preview supports UTF-8 text up to 1 MiB.
