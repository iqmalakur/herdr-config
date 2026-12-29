# Herdr Usage

Usage shows local Codex token counts in the Kanban layout.
The user selects the reporting period and filters. An agent manages collection.

## When to use Usage

Use this guide when the user asks about Usage, tracking or historical import.
For ordinary work, leave collection settings alone.
Check [setup](../SETUP.md) if the feature is unavailable.

1. Find the configuration root above the `features` directory.
2. Read `data/setup.json` and require `ready` and `features.usage.ready` to be true.
3. Verify that `features.usage.python` is an array of strings with an absolute executable path.
4. Run the saved command with the absolute path to `mods/usage/usage.py` and the action.
5. Pass each argument separately. Read the JSON result and check the exit code.

In the examples, `usage` means the saved Python command followed by the script path.
Check the current state with `usage status`. Setup makes the dashboard available.
Collection begins only when the user requests it.

## Start or import

If the user asks to enable collection without choosing a mode, ask which mode they want.
Use the requested mode directly when the user has already chosen it.

- `usage start` records the current baseline. Existing sessions contribute only new usage.
- `usage import` imports available history and enables tracking. It also works after `start`.
- `usage sync` collects new events for active tracking. It refuses inactive tracking.
- `usage status` reports the state without creating a database.

Never run `import` during setup, normal work or a dashboard refresh.
An agent may repeat an explicit import without counting an event twice.
Run `usage status` after activation. Report the start time, added events and warnings.
The command result gives the number added by that run. Status reports the current state.

## Read reports

```sh
usage report month 2026-12-29
usage report week 2026-12-29 --project "/absolute/project" --model "example" --effort high
```

Use a date inside the requested period. Use the exact project key from the report options.
Weeks begin on Monday in the device time zone. Months follow the local calendar.
The graph shows the selected period and the previous 11. The current period is incomplete.

Project totals combine sessions under the nearest registered root.
Unregistered folders use the working directory as their key.
A missing directory stays visible. Missing effort appears as `unknown`.

The total includes cached input and reasoning output. Do not add them again.
A dash indicates an unavailable count. A token snapshot can cover part of a turn.
Report request counts and medians only when request identity is verified.

## Local collection and limits

The script reads rollout files under `sessions` and `archived_sessions` in `CODEX_HOME`.
The default Codex home is `~/.codex`. Verify that Herdr and the agent use the same home.
Usage includes top-level sessions regardless of client label, including `cli` and `vscode`.
Missing or unfamiliar labels do not prevent collection.
It excludes sessions with a parent thread or a structured subagent marker.
The dashboard uses `data/usage.sqlite3` for all usage statistics.
The database stores usage metadata and read positions. Keep these files local.

The Kanban layout watches rollout changes while Herdr runs, even with the dialog closed.
Opening Usage and choosing **Segarkan** also sync active tracking.
The next sync collects new records after a restart if the logs are still available.
Removing logs before sync can leave gaps. Previously collected totals remain in SQLite.

Inspect warnings before comparing totals. An unexplained opening balance stays out of dated totals.
A reset, invalid record or inconsistent count can also leave a gap.
The dashboard shows device usage independently of account limits.
