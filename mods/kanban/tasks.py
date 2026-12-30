"""Local task and project commands for Herdr agents."""

import argparse
import json
import re
import sqlite3
import sys
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from preview import preview
from projects import (
    assign_code, delete_project, project_details, register, registry, rename,
    require_project_id, resolve, update_brief,
)


DATABASE = Path(__file__).resolve().parents[2] / "data" / "kanban.sqlite3"
TASK_TYPES = ("bug", "feature", "refactor", "docs", "test", "chore", "investigation", "other")
OPTIONAL_FIELDS = ("source", "task_type", "background", "scope", "references", "acceptance_criteria")
FIELDS = (
    "project", "title", "goal", "status", "agent",
    "progress", "next_step", "request", "evidence", "priority",
    *OPTIONAL_FIELDS,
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
    if task["task_type"] and task["task_type"] not in TASK_TYPES:
        raise ValueError("Invalid task_type.")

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
    task = dict.fromkeys(OPTIONAL_FIELDS, "")
    task.update(priority="low")
    task.update(row)
    task.pop("terminal", None)
    code = task.pop("project_code", None)
    number = task.pop("project_number", None)
    if code is not None:
        task["task_ref"] = f"#{code}-{number}"
    return task


def get(db, task_id):
    value = str(task_id).removeprefix("#")
    if re.fullmatch(r"[0-9]+", value):
        row = db.execute(
            """
            SELECT *
            FROM tasks
            WHERE id = ?
            """,
            (value,),
        ).fetchone()
    else:
        match = re.fullmatch(r"([a-z][a-z0-9]*)-([1-9][0-9]*)", value)
        if not match:
            raise ValueError("Expected a task reference such as #hc-20.")
        if not has_task_references(db):
            raise ValueError("Migrate project IDs before using task references.")
        row = db.execute(
            """
            SELECT *
            FROM tasks
            WHERE project_code = ? AND project_number = ?
            """,
            match.groups(),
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


def ensure_task_columns(db):
    columns = {row["name"] for row in db.execute("PRAGMA table_info(tasks)")}
    if "priority" not in columns:
        db.execute(
            """
            ALTER TABLE tasks
            ADD COLUMN priority TEXT NOT NULL DEFAULT 'low'
            """
        )
    for field in OPTIONAL_FIELDS:
        if field not in columns:
            db.execute(
                f"""
                ALTER TABLE tasks
                ADD COLUMN "{field}" TEXT NOT NULL DEFAULT ''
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
    ensure_task_columns(db)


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
            source, task_type, background, scope, "references", acceptance_criteria,
            agent, terminal, progress, next_step, request, evidence
        )
        SELECT
            id, revision, updated_at, project, title, goal, status, priority,
            source, task_type, background, scope, "references", acceptance_criteria,
            agent, terminal, progress, next_step, request, evidence
        FROM tasks_legacy
        """
    )
    db.execute("DROP TABLE tasks_legacy")


def has_task_references(db):
    return any(row["name"] == "project_code" for row in db.execute("PRAGMA table_info(tasks)"))


def migrate_ids(db, mappings):
    projects = registry(db)
    seen = set()
    for project_id, code in mappings:
        project_id = int(project_id)
        if project_id in seen:
            raise ValueError("Duplicate project in migration.")
        seen.add(project_id)
        assign_code(db, require_project_id(projects, project_id), code)
    projects = registry(db)
    if any("code" not in project for project in projects):
        raise ValueError("Supply a verified code for every unassigned project.")
    names = {project["name"] for project in projects}
    if any(row["project"] not in names for row in db.execute("SELECT DISTINCT project FROM tasks")):
        raise ValueError("Register every task project before migration.")

    if has_task_references(db):
        return projects

    db.execute("ALTER TABLE tasks ADD COLUMN project_code TEXT")
    db.execute("ALTER TABLE tasks ADD COLUMN project_number INTEGER")
    db.execute(
        """
        CREATE UNIQUE INDEX task_reference
        ON tasks (project_code, project_number)
        """
    )
    # Deleted legacy IDs have no project record. Preserve the global ceiling for
    # projects with history and start empty projects at zero.
    sequence = db.execute("SELECT seq FROM sqlite_sequence WHERE name = 'tasks'").fetchone()
    for project in projects:
        result = db.execute(
            """
            UPDATE tasks
            SET project_code = ?,
                project_number = id
            WHERE project = ?
            """,
            (project["code"], project["name"]),
        )
        if result.rowcount:
            db.execute(
                """
                UPDATE project_codes
                SET last_number = ?
                WHERE root = ?
                """,
                (sequence["seq"], project["root"]),
            )
    return projects


def require_project(db, name):
    for project in registry(db):
        if project["name"] == name:
            return project
    raise ValueError(f"Unknown project: {name}. Register its root first.")


def create_task(db, task):
    project = require_project(db, task["project"])
    if not has_task_references(db):
        migrate_ids(db, [])
    if "code" not in project:
        raise ValueError("Missing project code. Run migrate-ids first.")

    db.execute(
        """
        UPDATE project_codes
        SET last_number = last_number + 1
        WHERE root = ?
        """,
        (project["root"],),
    )
    task["project_code"] = project["code"]
    task["project_number"] = db.execute(
        """
        SELECT last_number
        FROM project_codes
        WHERE root = ?
        """,
        (project["root"],),
    ).fetchone()["last_number"]
    task["updated_at"] = datetime.now(timezone.utc).isoformat()
    result = db.execute(
        """
        INSERT INTO tasks (
            updated_at, project, title, goal, status, priority,
            source, task_type, background, scope, "references", acceptance_criteria,
            agent, terminal, progress, next_step, request, evidence,
            project_code, project_number
        )
        VALUES (
            :updated_at, :project, :title, :goal, :status, :priority,
            :source, :task_type, :background, :scope, :references, :acceptance_criteria,
            :agent, '', :progress, :next_step, :request, :evidence,
            :project_code, :project_number
        )
        """,
        task,
    )
    return get(db, result.lastrowid)


def write(args):
    if args.command == "create":
        task = validate(args.fields, {"source": "Boss"})
    if args.command != "register" and not DATABASE.exists():
        raise ValueError("Register a project first.")
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(DATABASE)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN IMMEDIATE")
        if args.command in ("set-brief", "clear-brief"):
            return update_brief(db, args.id, args.revision, getattr(args, "brief", None))
        initialize(db)
        if args.command in ("create", "delete-task", "delete-project", "migrate-ids"):
            ensure_task_sequence(db)
        if args.command == "migrate-ids":
            return migrate_ids(db, args.project)
        if args.command == "delete-task":
            return delete_task(db, args.id, args.revision)
        if args.command == "delete-project":
            approved = [[get(db, reference)["id"], int(revision)] for reference, revision in args.task]
            return delete_project(db, args.id, args.name, args.root, args.brief_revision, approved)
        if args.command == "register":
            return register(db, args.name, args.root, args.from_name, args.code)
        if args.command == "rename":
            return rename(db, args.id, args.name)
        if args.command == "update":
            return update(db, args.id, args.revision, args.fields)
        return create_task(db, task)


def require_revision(db, task_id, revision):
    current = get(db, task_id)
    if current["revision"] != revision:
        raise ValueError(f"Stale revision. Read task {task_id} again.")
    return current


def delete_task(db, task_id, revision):
    current = require_revision(db, task_id, revision)
    db.execute(
        """
        DELETE FROM tasks
        WHERE id = ? AND revision = ?
        """,
        (current["id"], revision),
    )
    return {"deleted_task": current["id"], "task_ref": current.get("task_ref")}


def update(db, task_id, revision, changes):
    current = require_revision(db, task_id, revision)
    task = validate(changes, current)
    if task["project"] != current["project"]:
        raise ValueError("Cannot move a task to another project.")
    require_project(db, task["project"])
    task.update(id=current["id"], revision=revision)
    task["updated_at"] = datetime.now(timezone.utc).isoformat()
    db.execute(
        """
        UPDATE tasks
        SET revision = revision + 1,
            updated_at = :updated_at,
            project = :project,
            title = :title,
            goal = :goal,
            source = :source,
            task_type = :task_type,
            background = :background,
            scope = :scope,
            "references" = :references,
            acceptance_criteria = :acceptance_criteria,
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
    return get(db, current["id"])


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
    show.add_argument("id")
    show.add_argument("path")
    add = commands.add_parser("register")
    add.add_argument("name")
    add.add_argument("root")
    add.add_argument("--from-name")
    add.add_argument("--code")
    migrate = commands.add_parser("migrate-ids")
    migrate.add_argument("--project", nargs=2, action="append", default=[], metavar=("ID", "CODE"))
    change = commands.add_parser("rename")
    change.add_argument("id", type=int)
    change.add_argument("name")
    remove = commands.add_parser("delete-project")
    remove.add_argument("id", type=int)
    remove.add_argument("--name")
    remove.add_argument("--root")
    remove.add_argument("--brief-revision", type=int, default=0)
    remove.add_argument("--task", nargs=2, action="append", default=[],
                        metavar=("ID", "REVISION"))
    commands.add_parser("count")
    commands.add_parser("get").add_argument("id")
    delete = commands.add_parser("delete-task")
    delete.add_argument("id")
    delete.add_argument("revision", type=int)
    commands.add_parser("create").add_argument("fields", type=json.loads)
    edit = commands.add_parser("update")
    edit.add_argument("id")
    edit.add_argument("revision", type=int)
    edit.add_argument("fields", type=json.loads)
    args = parser.parse_args()

    try:
        if args.command in ("create", "update", "delete-task", "register", "rename",
                            "delete-project", "set-brief", "clear-brief", "migrate-ids"):
            result = write(args)
        else:
            result = read(args.command, getattr(args, "id", None), getattr(args, "path", None))
        # Herdr reads UTF-8 even when the Windows console uses a different code page.
        sys.stdout.buffer.write((json.dumps(result) + "\n").encode("utf-8"))
    except (ValueError, OSError, sqlite3.Error) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
