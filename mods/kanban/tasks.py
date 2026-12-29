"""Local task and project commands for Herdr agents."""

import argparse
import json
import sqlite3
import sys
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from preview import preview
from projects import (
    delete_project, project_details, register, registry, rename, resolve, update_brief,
)


DATABASE = Path(__file__).resolve().parents[2] / "data" / "kanban.sqlite3"
FIELDS = (
    "project", "title", "goal", "status", "agent",
    "progress", "next_step", "request", "evidence", "priority",
)


def validate(changes, current):
    if not isinstance(changes, dict) or not changes:
        raise ValueError("Expected a non-empty JSON object.")
    for key, value in changes.items():
        if key not in FIELDS or not isinstance(value, str):
            raise ValueError(f"Invalid field or value: {key}")
        if len(value) > 4000 or "\0" in value:
            raise ValueError(f"Invalid text in {key}")

    task = {key: current.get(key, "") for key in FIELDS}
    task["priority"] = current.get("priority", "low")
    task.update({key: value.strip() for key, value in changes.items()})
    if task["priority"] not in ("low", "medium", "high"):
        raise ValueError("Priority must be low, medium or high.")

    status = task["status"]
    if status not in ("todo", "doing", "review", "done"):
        raise ValueError("Status must be todo, doing, review or done.")

    required = ["project", "title", "goal"]
    if status != "todo":
        required.extend(["agent", "progress"])
    if status == "done":
        required.append("evidence")
        task["next_step"] = ""
    else:
        required.append("next_step")
    if status == "review":
        required.append("request")
    else:
        task["request"] = ""

    for key in required:
        if not task[key]:
            raise ValueError(f"Required for {status}: {key}")
    return task


def task_from_row(row):
    task = {"priority": "low", **dict(row)}
    task.pop("terminal", None)
    return task


def get(db, task_id):
    row = db.execute(
        """
        SELECT *
        FROM tasks
        WHERE id = ?
        """,
        (task_id,),
    ).fetchone()
    if row is None:
        raise ValueError(f"Task {task_id} not found.")
    return task_from_row(row)


def read(command, task_id=None, path=None):
    if not DATABASE.exists():
        if command in ("get", "preview"):
            raise ValueError(f"Task {task_id} not found.")
        if command == "board":
            return {"projects": [], "tasks": []}
        if command in ("resolve", "brief"):
            return resolve([], path)
        return 0 if command == "count" else []

    with closing(sqlite3.connect(f"{DATABASE.as_uri()}?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        if command == "projects":
            return registry(db)
        if command == "project-details":
            return project_details(db, registry(db))
        if command == "brief":
            project = resolve(registry(db), path)
            return project_details(db, [project])[0] if project else None
        if command == "resolve":
            return resolve(registry(db), path)
        if command == "get":
            return get(db, task_id)
        if command == "preview":
            task = get(db, task_id)
            project = require_project(db, task["project"])
            return preview(project["root"], path)
        if command == "count":
            return db.execute(
                """
                SELECT COUNT(*)
                FROM tasks
                WHERE status = 'review'
                """
            ).fetchone()[0]
        rows = db.execute(
            """
            SELECT *
            FROM tasks
            ORDER BY updated_at DESC, id DESC
            """
        )
        tasks = [task_from_row(row) for row in rows]
        if command == "board":
            return {"projects": registry(db), "tasks": tasks}
        return tasks


def ensure_priority(db):
    columns = db.execute("PRAGMA table_info(tasks)")
    if not any(column["name"] == "priority" for column in columns):
        db.execute(
            """
            ALTER TABLE tasks
            ADD COLUMN priority TEXT NOT NULL DEFAULT 'low'
            """
        )


def create_tasks_table(db):
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            revision INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL,
            project TEXT NOT NULL,
            title TEXT NOT NULL,
            goal TEXT NOT NULL,
            status TEXT NOT NULL,
            priority TEXT NOT NULL DEFAULT 'low',
            agent TEXT NOT NULL,
            terminal TEXT NOT NULL,
            progress TEXT NOT NULL,
            next_step TEXT NOT NULL,
            request TEXT NOT NULL,
            evidence TEXT NOT NULL
        )
        """
    )


def initialize(db):
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS projects (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL UNIQUE COLLATE NOCASE,
            root TEXT NOT NULL UNIQUE
        )
        """
    )
    create_tasks_table(db)
    ensure_priority(db)


def ensure_task_sequence(db):
    schema = db.execute(
        """
        SELECT sql
        FROM sqlite_master
        WHERE type = 'table' AND name = 'tasks'
        """
    ).fetchone()["sql"]
    if "AUTOINCREMENT" in schema.upper():
        return

    # Copy IDs before deletion so SQLite records the old maximum in sqlite_sequence.
    db.execute("ALTER TABLE tasks RENAME TO tasks_legacy")
    create_tasks_table(db)
    db.execute(
        """
        INSERT INTO tasks (
            id, revision, updated_at, project, title, goal, status, priority,
            agent, terminal, progress, next_step, request, evidence
        )
        SELECT
            id, revision, updated_at, project, title, goal, status, priority,
            agent, terminal, progress, next_step, request, evidence
        FROM tasks_legacy
        """
    )
    db.execute("DROP TABLE tasks_legacy")


def require_project(db, name):
    for project in registry(db):
        if project["name"] == name:
            return project
    raise ValueError(f"Unknown project: {name}. Register its root first.")


def write(args):
    if args.command == "create":
        task = validate(args.fields, {})
    if args.command != "register" and not DATABASE.exists():
        raise ValueError("Register a project first.")
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(DATABASE)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN IMMEDIATE")
        if args.command in ("set-brief", "clear-brief"):
            return update_brief(db, args.id, args.revision, getattr(args, "brief", None))
        initialize(db)
        if args.command in ("create", "delete-task", "delete-project"):
            ensure_task_sequence(db)
        if args.command == "delete-task":
            return delete_task(db, args.id, args.revision)
        if args.command == "delete-project":
            return delete_project(db, args.id, args.name, args.root, args.brief_revision, args.task)
        if args.command == "register":
            return register(db, args.name, args.root, args.from_name)
        if args.command == "rename":
            return rename(db, args.id, args.name)
        if args.command == "update":
            return update(db, args.id, args.revision, args.fields)
        require_project(db, task["project"])
        task["updated_at"] = datetime.now(timezone.utc).isoformat()
        result = db.execute(
            """
            INSERT INTO tasks (
                updated_at, project, title, goal, status, priority,
                agent, terminal, progress, next_step, request, evidence
            )
            VALUES (
                :updated_at, :project, :title, :goal, :status, :priority,
                :agent, '', :progress, :next_step, :request, :evidence
            )
            """,
            task,
        )
        return get(db, result.lastrowid)


def require_revision(db, task_id, revision):
    current = get(db, task_id)
    if current["revision"] != revision:
        raise ValueError(f"Stale revision. Read task {task_id} again.")
    return current


def delete_task(db, task_id, revision):
    require_revision(db, task_id, revision)
    db.execute(
        """
        DELETE FROM tasks
        WHERE id = ? AND revision = ?
        """,
        (task_id, revision),
    )
    return {"deleted_task": task_id}


def update(db, task_id, revision, changes):
    current = require_revision(db, task_id, revision)
    task = validate(changes, current)
    require_project(db, task["project"])
    task.update(id=task_id, revision=revision)
    task["updated_at"] = datetime.now(timezone.utc).isoformat()
    db.execute(
        """
        UPDATE tasks
        SET revision = revision + 1,
            updated_at = :updated_at,
            project = :project,
            title = :title,
            goal = :goal,
            status = :status,
            priority = :priority,
            agent = :agent,
            progress = :progress,
            next_step = :next_step,
            request = :request,
            evidence = :evidence
        WHERE id = :id AND revision = :revision
        """,
        task,
    )
    return get(db, task_id)


def main():
    parser = argparse.ArgumentParser(description="Manage local Herdr Kanban tasks.")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("list")
    commands.add_parser("board")
    commands.add_parser("projects")
    commands.add_parser("resolve").add_argument("path")
    commands.add_parser("project-details")
    commands.add_parser("brief").add_argument("path")
    for name in ("set-brief", "clear-brief"):
        change_brief = commands.add_parser(name)
        change_brief.add_argument("id", type=int)
        change_brief.add_argument("revision", type=int)
        if name == "set-brief":
            change_brief.add_argument("brief")
    show = commands.add_parser("preview")
    show.add_argument("id", type=int)
    show.add_argument("path")
    add = commands.add_parser("register")
    add.add_argument("name")
    add.add_argument("root")
    add.add_argument("--from-name")
    change = commands.add_parser("rename")
    change.add_argument("id", type=int)
    change.add_argument("name")
    remove = commands.add_parser("delete-project")
    remove.add_argument("id", type=int)
    remove.add_argument("--name")
    remove.add_argument("--root")
    remove.add_argument("--brief-revision", type=int, default=0)
    remove.add_argument("--task", nargs=2, type=int, action="append", default=[],
                        metavar=("ID", "REVISION"))
    commands.add_parser("count")
    commands.add_parser("get").add_argument("id", type=int)
    delete = commands.add_parser("delete-task")
    delete.add_argument("id", type=int)
    delete.add_argument("revision", type=int)
    commands.add_parser("create").add_argument("fields", type=json.loads)
    edit = commands.add_parser("update")
    edit.add_argument("id", type=int)
    edit.add_argument("revision", type=int)
    edit.add_argument("fields", type=json.loads)
    args = parser.parse_args()

    try:
        if args.command in ("create", "update", "delete-task", "register", "rename",
                            "delete-project", "set-brief", "clear-brief"):
            result = write(args)
        else:
            result = read(args.command, getattr(args, "id", None), getattr(args, "path", None))
        # Herdr reads UTF-8 even when the Windows console uses a different code page.
        sys.stdout.buffer.write((json.dumps(result) + "\n").encode("utf-8"))
    except (ValueError, OSError, sqlite3.Error) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
