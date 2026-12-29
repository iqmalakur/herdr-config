"""Local agent commands for Codex usage."""

import argparse
import json
import os
import sqlite3
import sys
from contextlib import closing
from datetime import date, datetime, timezone
from pathlib import Path

from codex import header, read_events


DATABASE = Path(__file__).resolve().parents[2] / "data" / "usage.sqlite3"


def status(db):
    result = dict(active=False, started_at=None, last_sync=None, added=0, warnings=[], excluded=0)
    if db is None or not db.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tracking'"
    ).fetchone():
        return result
    row = db.execute("SELECT started_at, last_sync, excluded FROM tracking").fetchone()
    if row:
        result.update(active=True, started_at=row[0], last_sync=row[1], excluded=row[2])
        result["warnings"] = sorted({
            warning for (data,) in db.execute("SELECT context FROM cursors")
            for warning in json.loads(data).get("warnings", [])
        })
    return result


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS tracking (
            started_at TEXT NOT NULL,
            last_sync TEXT NOT NULL,
            excluded INTEGER NOT NULL
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS cursors (
            session TEXT PRIMARY KEY,
            identity TEXT NOT NULL,
            context TEXT NOT NULL
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS events (
            session TEXT NOT NULL,
            position INTEGER NOT NULL,
            timestamp TEXT NOT NULL,
            cwd TEXT,
            model TEXT NOT NULL,
            effort TEXT NOT NULL,
            input INTEGER NOT NULL,
            cached_input INTEGER,
            cache_write_input INTEGER,
            output INTEGER NOT NULL,
            reasoning INTEGER,
            total INTEGER NOT NULL,
            PRIMARY KEY (session, position, timestamp)
        )
    """)


def scan(db, path, action, started_at):
    with path.open("rb") as stream:
        meta = header(stream)
        if not meta:
            return None
        stat = os.fstat(stream.fileno())
        identity = f"{stat.st_dev}:{stat.st_ino}"
        offset = stream.tell()
    session = meta["session"]
    saved = db.execute(
        "SELECT identity, context FROM cursors WHERE session = ?", (session,)
    ).fetchone()
    context = dict(meta, offset=offset)
    if saved and saved[0] == identity and action != "import":
        previous = json.loads(saved[1])
        if previous["offset"] <= stat.st_size:
            context = previous
    if context["offset"] == stat.st_size and saved and saved[0] == identity:
        return 0

    added = 0
    for event in read_events(path, context["offset"], context):
        if action == "start" or (action == "sync" and event["timestamp"] < started_at):
            continue
        added += db.execute("""
            INSERT INTO events (
                session, position, timestamp, cwd, model, effort,
                input, cached_input, cache_write_input, output, reasoning, total
            )
            VALUES (
                :session, :position, :timestamp, :cwd, :model, :effort,
                :input, :cached_input, :cache_write_input, :output, :reasoning, :total
            )
            ON CONFLICT(session, position, timestamp) DO NOTHING
        """, event).rowcount
    db.execute("""
        INSERT INTO cursors (session, identity, context)
        VALUES (?, ?, ?)
        ON CONFLICT(session) DO UPDATE
        SET identity = excluded.identity,
            context = excluded.context
    """, (session, identity, json.dumps(context)))
    return added


def collect(db: sqlite3.Connection, home: Path, action: str) -> dict:
    if action == "status":
        return status(db)
    if action not in {"start", "import", "sync"}:
        raise ValueError("Invalid action")
    with db:
        db.execute("BEGIN IMMEDIATE")
        state = status(db)
        if action == "start" and state["active"]:
            return state
        if action == "sync" and not state["active"]:
            raise ValueError("Tracking is inactive")
        initialize(db)
        now = datetime.now(timezone.utc).isoformat(timespec="microseconds")
        started_at = state["started_at"] or now
        added = excluded = 0
        for folder in ("sessions", "archived_sessions"):
            for path in (home / folder).rglob("rollout-*.jsonl"):
                if path.is_symlink() or not path.is_file():
                    continue
                try:
                    count = scan(db, path, action, started_at)
                except FileNotFoundError:
                    continue
                if count is None:
                    excluded += 1
                else:
                    added += count
        db.execute("DELETE FROM tracking")
        db.execute(
            "INSERT INTO tracking (started_at, last_sync, excluded) VALUES (?, ?, ?)",
            (started_at, now, excluded),
        )
        return dict(status(db), added=added)


def read_report(db, args):
    from report import report
    from tasks import read

    if db is not None:
        db.execute("BEGIN")
    filters = dict(project=args.project, model=args.model, effort=args.effort)
    return report(db, read("projects"), args.period, args.anchor, filters, selected=args.selected)


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="action", required=True)
    for command in ("start", "import", "sync", "status"):
        commands.add_parser(command)
    query = commands.add_parser("report")
    query.add_argument("period", choices=("week", "month"))
    query.add_argument("anchor", type=date.fromisoformat)
    query.add_argument("--selected", type=date.fromisoformat)
    for name in ("project", "model", "effort"):
        query.add_argument("--" + name)
    args = parser.parse_args()
    home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex").resolve()
    readonly = args.action in ("status", "report")
    if readonly and not DATABASE.exists():
        return read_report(None, args) if args.action == "report" else dict(status(None), home=str(home))
    if args.action in ("start", "import"):
        DATABASE.parent.mkdir(parents=True, exist_ok=True)
    if not DATABASE.exists() and args.action == "sync":
        raise ValueError("Tracking is inactive")
    path = DATABASE.as_uri() + "?mode=ro" if readonly else DATABASE
    with closing(sqlite3.connect(path, uri=readonly, timeout=15)) as db:
        if args.action == "report":
            return read_report(db, args)
        return dict(collect(db, home, args.action), home=str(home))


if __name__ == "__main__":
    try:
        print(json.dumps(main()))
    except (OSError, ValueError, sqlite3.Error) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
