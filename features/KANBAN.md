# Herdr Kanban

## When to track work

By default, do the work without using Kanban. Create a task only when the
user explicitly asks for a new task or asks to track the work in Kanban.
For ordinary work, skip all Kanban checks and leave existing cards untouched.
A matching card alone does not start tracking.

If the user asks to work on an existing task, use that card.
Treat task context sent from Kanban as a request to resume the named task.
Keep tracking that task through user review unless the user asks to stop.
If the user only asks to create a task, record it as `todo` and stop there.

## Before creating or resuming a task

The board is read-only for the user. Use the local command below.

Read `data/setup.json` in the Herdr configuration directory.
Require `ready` and `features.kanban.ready` to be true.
Check that the Python command is an array of strings with an absolute executable path.
Use the verified `features.kanban.python` command array.
If setup is missing, invalid or inactive, offer [SETUP.md](../SETUP.md).
Wait for the user's choice before continuing without requested tracking.

1. For a task ID, use `get` and verify the project and goal. Reuse that card.
2. For a new task, identify the project root. In a Git repository, run
   `git rev-parse --show-toplevel` in the target repository.
3. Resolve the root and list the cards. Register a new project if needed.
4. Reuse an unfinished card for the same project and goal. Otherwise, create
   the requested task.
5. Set the card to `doing` when work starts or resumes.
6. If requested tracking fails, report the blocker and wait for a resolution.

The examples use `kanban` for the verified Python command followed by the
absolute path to `mods/kanban/tasks.py`. Pass each argument separately.
Use the local shell's quoting rules. The command returns JSON.

```sh
kanban projects
kanban resolve "/absolute/path/to/project"
kanban list
```

## Project mapping

Projects and Kanban share the same registry. See [PROJECTS.md](PROJECTS.md) for optional briefs.
Use the exact canonical name returned by `resolve`. The nearest registered
ancestor wins for a subdirectory. Check the actual root for nested projects.
Each root and name must be unique. Keep separate worktrees distinct.

Use the known project name when registering a new root. Otherwise use its
folder name. Ask the user when the name or root is ambiguous.
Never register an alias for an existing root.
Use a unique lowercase code for each project. See [Projects](PROJECTS.md) for code rules.

```sh
kanban register "Project name" "/absolute/path/to/project" --code pn
kanban rename 1 "New project name"
```

Use the project ID from `projects` for a rename. Renaming updates its cards.
When a legacy project has a verified root, use `register` with
`--from-name "Old name"` to link those cards. Never merge unrelated projects.
The mapping and tasks live in the local SQLite database. Do not edit it directly.

## Task references

Use the full `task_ref` from the CLI, such as `#hc-20`, in messages and commands.
Quote references containing `#` in the shell. The CLI also accepts `hc-20`.
An old numeric ID refers to the original global task ID.
Never interpret a bare number as a project number.

Each project has its own sequence. Deletion leaves the number unused.
Renaming a project keeps the reference. An update cannot move a task between projects.
If an existing installation lacks project codes, follow [SETUP.md](../SETUP.md).

## Send task context

Record the agent name in `agent`. Omit `terminal` when creating or updating cards.
Kanban ignores terminal addresses on older cards.
**Kirim ke sesi saat ini** checks the session active when Kanban opened.
The board resolves the session directory against the project registry before sending.
It checks the agent again and sends the latest context with `hc send --if idle`.
For WSL sessions or missing `hc`, use **Salin konteks**.
Herdr can wait up to 60 seconds after the last key on an unfinished draft.
The message may arrive after a tab switch. Never clear the draft automatically.
If delivery is unavailable or refused, the board shows an alert.
Choose **Salin konteks** to copy the latest card details or **Batal** to cancel.
If delivery is uncertain, check the session before trying again.
Never retry automatically.
Check the destination space, tab, agent and terminal in Herdr before pasting.
If the session is unavailable, choose the correct destination manually.
Review any unfinished draft before using the terminal's paste shortcut.
Copying leaves the card unchanged.
Update the card only when work starts or resumes.

## Task template

Write card text in Indonesian. Omit credentials and sensitive information.
Use a short title, a concrete goal and the registered project name.
Set `priority` to `low`, `medium` or `high`. The default is `low`.
Include the latest outcome, the next action and any decision the user needs.

For new tasks, use `source` to describe who requested the work and where it
came from. Choose a name, role or short description in Indonesian.
For example, use `permintaan penambahan fitur dari PM di Slack`.
Keep links in `references`. The CLI uses `Boss` when you omit `source` on creation.

Use `task_type` for the main outcome. Choose `bug`, `feature`, `refactor`, `docs`,
`test`, `chore`, `investigation` or `other`. Leave it empty if the outcome is unclear.
The board shows the type on the card. The detail panel and both context actions
include each populated field.

Both fields are optional. Use an empty string to leave either field blank.
Existing cards keep empty values unless you set them explicitly.

Use these optional text fields when they help an agent resume work.
Each field accepts up to 4,000 characters. Use an empty string to clear a field.
The detail panel and both context actions include only populated fields.

| Field | Content |
| --- | --- |
| `background` | The original problem and why the work matters. |
| `scope` | What the task covers and any explicit exclusions. |
| `references` | Related task IDs, prerequisites, [file links](#file-references) and [web links](#web-references). |
| `acceptance_criteria` | Expected results and how to verify them before completion. |

For a requested plan, use separate cards for outcomes the user can review independently.
State the order in `references` when one task depends on another.
Check prerequisite cards before starting. Kanban does not enforce the order.
Keep the criteria on the card and record actual results in `evidence`.

| Status | When to use it | Required fields beyond project, title and goal |
| --- | --- | --- |
| todo | Work is planned | next_step |
| doing | Work starts, resumes or reaches a milestone | agent, progress, next_step |
| review | The user needs to decide, grant access or review work | agent, progress, next_step, request |
| done | The user explicitly asks to mark the task as complete | agent, progress, evidence |

## Completion and user review

When tracked work is complete, set the card to `review` (Perlu tindakan Anda).
Summarize the result in `progress` and record checks performed and skipped in `evidence`.
Use `request` (Tindakan Anda) to ask the user to review the result.
Set `next_step` to the follow-up after the review.

Keep the card in `review` while waiting for the user's decision.
If the user requests changes, return to `doing` when work resumes.
After the changes, send the card back to `review`.

Set `done` (Selesai) only when the user explicitly instructs you to mark that task as complete.
Approval of the result, a request to commit or a successful check alone does not authorize closure.
Leaving `review` clears `request`. Setting `done` also clears `next_step`.

Use `get` before each update. Replace the example ID and revision with
the latest values. Omitted fields retain their values.
On a conflict, reread the card and reconcile the changes.
Keep the same task ID when changing sessions.

```sh
kanban create '{
  "project": "Herdr Config",
  "title": "Periksa tampilan kartu",
  "source": "Tiket Jira dari PM",
  "task_type": "bug",
  "background": "ID tugas hanya terlihat di detail.",
  "goal": "Pastikan identitas tugas terlihat di papan.",
  "scope": "Tampilkan ID di kartu tanpa mengubah format ID.",
  "references": "[Tampilan kartu](mods/kanban/main.js)",
  "acceptance_criteria": "Buka Kanban dan periksa ID lengkap di kartu serta detail.",
  "status": "doing",
  "agent": "Codex",
  "progress": "Memulai pemeriksaan tampilan.",
  "next_step": "Periksa posisi ID pada kartu."
}'
kanban get '#hc-1'
kanban update '#hc-1' 1 '{
  "status": "review",
  "progress": "ID sudah tampil di samping nama proyek.",
  "request": "Tinjau hasilnya dan periksa keterbacaan ID pada jendela sempit.",
  "next_step": "Tindak lanjuti hasil tinjauan.",
  "evidence": "Pemeriksaan [mod Kanban](mods/kanban/main.js:34) lulus."
}'
```

Run the next update only after an explicit instruction such as “Pindahkan #hc-1 ke Selesai.”

```sh
kanban get '#hc-1'
kanban update '#hc-1' 2 '{
  "status": "done",
  "progress": "Pengguna meminta tugas ditandai selesai.",
  "evidence": "Pemeriksaan Herdr dan tinjauan pengguna selesai."
}'
```

For tracked work, update the card at each milestone.
Use `kanban count` to count all tasks awaiting the user.

## Delete a task

Delete a task only on explicit user request. Read it first and verify the project,
title and revision. Use the current ID and revision in place of the example values.

```sh
kanban get '#hc-12'
kanban delete-task '#hc-12' 3
```

If the revision changed, review the latest task before proceeding.
Deletion removes the card and its history. Task IDs keep increasing even when
the board is empty. See [Projects](PROJECTS.md) for project removal.

## File references

Use explicit Markdown links in task text. Write the path relative to the
registered root. Add a positive line number when it helps the user.
For example, use `[tampilan kartu](mods/kanban/main.js:34)`.
The user can preview the file in Kanban and choose **Buka di VS Code**.
Only reference verified, non-sensitive text files inside the project.
Use forward slashes in references on all platforms.
Avoid hidden paths, symlinks, junctions and absolute paths.
The preview supports UTF-8 text up to 1 MiB.

## Web references

Use a full HTTP or HTTPS URL in task text. Paste the URL directly or use a
Markdown label such as `[Jira PROJ-123](https://jira.example.com/browse/PROJ-123)`.
Select the link in the detail panel to open it in the system browser.
Copied and sent task context includes the full URL. Omit sensitive links.
