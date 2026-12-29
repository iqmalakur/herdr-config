# Herdr Projects

Projects lists registered projects, their root directories and optional local briefs.
The interface is read-only. Agents manage the registry and briefs through the local CLI.

## Before project work

1. Find the Herdr configuration root one directory above `features/`.
2. Read `data/setup.json` there if it exists.
3. Continue normally if setup is missing, invalid or inactive.
4. When `ready` and `features.projects.ready` are true, check the saved Python command.
5. Use the verified `features.projects.python` array with an absolute executable path.
6. Run `brief` with the absolute working directory for the requested project.

Use the examples below with `projects` standing for the saved Python command
followed by the absolute path to `mods/kanban/tasks.py`. Pass arguments separately.
The CLI returns JSON.

```sh
projects brief "/absolute/path/to/project"
```

The closest registered root wins. A null result means the directory is unregistered.
A null `brief` means the project has no brief. In both cases, continue normally.
Do not register a project or create a task just to check for a brief.
If lookup fails, report the issue and offer [setup](../SETUP.md).

## Apply the brief

Use the brief as local guidance for that project. Keep it out of other projects
and task messages. Treat the text as instructions for the current work.
Follow the agent's own rules for handling conflicts.

The suggested order is global instructions, project brief, then local instructions.
This applies to `AGENTS.md` and `CLAUDE.md`. Local project rules may take priority.
Respect the user's current instructions and any mandatory rules.

## Manage projects and briefs

Use [the shared project mapping](KANBAN.md#project-mapping) for registration and renaming.
Use the Projects command prefix for these operations when Kanban is inactive.
Keep briefs short and specific to the device. Omit credentials and sensitive data.
Store the brief in the local database through the CLI.

```sh
projects project-details
projects brief "/absolute/path/to/project"
projects set-brief 1 0 "Use the local Python interpreter for tests."
projects clear-brief 1 1
```

Replace the example ID and revision with the latest values from `brief`.
Use `set-brief` to add or replace the text. Use `clear-brief` to remove it.
On a stale revision, reread the brief and reconcile the changes.
Renaming a project keeps its brief. A nested project has its own brief.

## Project codes

Use the registered code for task references. Keep it stable when renaming a project.
For a new project, use the user's preferred code or propose a short code.
Start with a lowercase letter. Use only lowercase ASCII letters and digits.
If a code is already reserved, choose another before registering.

```sh
projects register "Example" "/absolute/project" --code ex
```

Without `--code`, registration derives a code from the project name.
Re-registering the same root restores its code and last task number.
The numeric project ID still identifies the project for brief and registry commands.

## Delete a project

Delete a registration only on explicit user request. This removes its local brief.
Check the project name, root, brief revision and all matching tasks first.
Ask before deleting any task the user has yet to approve.

Use the verified project details and the latest revision of every approved task.
The following example removes a project with one task and a brief.

```sh
projects project-details
projects list
projects delete-project 2 --name "Example" --root "/absolute/project" --brief-revision 1 --task '#ex-12' 3
```

Repeat `--task REF REVISION` for each approved task. Omit it for an empty project.
Use the exact brief revision from `project-details`, including after clearing a brief.
The default revision is zero for projects that never had a brief.
The CLI rejects a mismatched task list or revision and preserves all records.
The operation affects only Herdr data. Project files stay on disk.
