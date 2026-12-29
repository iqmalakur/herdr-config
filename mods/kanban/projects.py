"""Local project names, roots and optional agent briefs."""

import re
from pathlib import Path


def registry(db):
    exists = db.execute(
        """
        SELECT 1
        FROM sqlite_master
        WHERE type = 'table' AND name = 'projects'
        """
    ).fetchone()
    if not exists:
        return []
    rows = db.execute(
        """
        SELECT id, name, root
        FROM projects
        ORDER BY name COLLATE NOCASE
        """
    )
    projects = [dict(row) for row in rows]
    if not db.execute(
        """
        SELECT 1
        FROM sqlite_master
        WHERE type = 'table' AND name = 'project_codes'
        """
    ).fetchone():
        return projects
    codes = {
        row["root"]: row["code"]
        for row in db.execute("SELECT root, code FROM project_codes")
    }
    for project in projects:
        if project["root"] in codes:
            project["code"] = codes[project["root"]]
    return projects


def resolve(projects, path):
    folder = Path(path).expanduser().resolve(strict=True)
    if not folder.is_dir():
        raise ValueError("Expected a project directory.")
    by_root = {Path(project["root"]): project for project in projects}
    for parent in (folder, *folder.parents):
        if parent in by_root:
            return by_root[parent]
    return None


def project_details(db, projects):
    exists = db.execute(
        """
        SELECT 1
        FROM sqlite_master
        WHERE type = 'table' AND name = 'project_briefs'
        """
    ).fetchone()
    details = []
    for project in projects:
        row = None
        if exists:
            row = db.execute(
                """
                SELECT brief, revision
                FROM project_briefs
                WHERE project_id = ?
                """,
                (project["id"],),
            ).fetchone()
        details.append(dict(project, brief=row["brief"] if row else None,
                            revision=row["revision"] if row else 0))
    return details


def require_project_id(projects, project_id):
    project = next((item for item in projects if item["id"] == project_id), None)
    if project is None:
        raise ValueError("Project not found.")
    return project


def update_brief(db, project_id, revision, brief):
    project = require_project_id(registry(db), project_id)
    if brief is not None:
        brief = brief.strip()
        if not brief or "\0" in brief:
            raise ValueError("Expected a non-empty brief. Use clear-brief to remove it.")

    current = project_details(db, [project])[0]
    if current["revision"] != revision:
        raise ValueError("Stale revision. Read the project brief again.")
    if current["brief"] == brief:
        return current

    db.execute(
        """
        CREATE TABLE IF NOT EXISTS project_briefs (
            project_id INTEGER PRIMARY KEY REFERENCES projects(id),
            brief TEXT,
            revision INTEGER NOT NULL
        )
        """
    )
    db.execute(
        """
        INSERT INTO project_briefs (project_id, brief, revision)
        VALUES (?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE
        SET brief = excluded.brief,
            revision = excluded.revision
        """,
        (project_id, brief, revision + 1),
    )
    return dict(project, brief=brief, revision=revision + 1)


def project_name(value):
    name = value.strip()
    if not name or len(name) > 120 or not name.isprintable():
        raise ValueError("Invalid project name.")
    return name


def assign_code(db, project, code=None):
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS project_codes (
            root TEXT PRIMARY KEY,
            code TEXT NOT NULL UNIQUE,
            last_number INTEGER NOT NULL DEFAULT 0
        )
        """
    )
    root = project["root"]
    existing = db.execute(
        """
        SELECT code
        FROM project_codes
        WHERE root = ?
        """,
        (root,),
    ).fetchone()
    if existing:
        if code is not None and code != existing["code"]:
            raise ValueError("Project code cannot change.")
        return dict(project, code=existing["code"])

    if code is None:
        words = re.findall(r"[a-z0-9]+", project["name"].lower())
        code = words[0] if len(words) == 1 else "".join(word[0] for word in words)
    if not re.fullmatch(r"[a-z][a-z0-9]*", code):
        raise ValueError("Use a lowercase project code starting with a letter.")
    if db.execute("SELECT 1 FROM project_codes WHERE code = ?", (code,)).fetchone():
        raise ValueError("Project code already reserved. Choose a unique code.")
    db.execute(
        """
        INSERT INTO project_codes (root, code)
        VALUES (?, ?)
        """,
        (root, code),
    )
    return dict(project, code=code)


def register(db, name, root, previous=None, code=None):
    name = project_name(name)
    path = Path(root).expanduser()
    if not path.is_absolute() or not path.is_dir():
        raise ValueError("Expected an absolute project directory.")
    root = str(path.resolve(strict=True))
    projects = registry(db)
    for project in projects:
        same_root = Path(project["root"]) == Path(root)
        if same_root and project["name"] == name:
            return assign_code(db, project, code)
        if same_root or project["name"].casefold() == name.casefold():
            raise ValueError("Project name or root already registered.")
        if previous and project["name"] == previous:
            raise ValueError("Cannot reassign a registered project.")

    if previous:
        db.execute(
            """
            UPDATE tasks
            SET project = ?
            WHERE project = ?
            """,
            (name, previous),
        )
    row = db.execute(
        """
        INSERT INTO projects (name, root)
        VALUES (?, ?)
        """,
        (name, root),
    )
    return assign_code(db, {"id": row.lastrowid, "name": name, "root": root}, code)


def rename(db, project_id, name):
    name = project_name(name)
    projects = registry(db)
    current = require_project_id(projects, project_id)
    if any(item["name"].casefold() == name.casefold() for item in projects
           if item["id"] != project_id):
        raise ValueError("Project name already registered.")
    db.execute(
        """
        UPDATE projects
        SET name = ?
        WHERE id = ?
        """,
        (name, project_id),
    )
    db.execute(
        """
        UPDATE tasks
        SET project = ?
        WHERE project = ?
        """,
        (name, current["name"]),
    )
    return dict(current, name=name)


def delete_project(db, project_id, name, root, brief_revision, approved_tasks):
    project = require_project_id(registry(db), project_id)
    if (name is not None and name != project["name"]) or (
        root is not None and root != project["root"]
    ):
        raise ValueError("Project changed. Read project-details again.")
    details = project_details(db, [project])[0]
    if details["revision"] != brief_revision:
        raise ValueError("Brief revision changed. Read project-details again.")

    rows = db.execute(
        """
        SELECT id, revision
        FROM tasks
        WHERE project = ?
        ORDER BY id
        """,
        (project["name"],),
    )
    tasks = [[row["id"], row["revision"]] for row in rows]
    if tasks != sorted(approved_tasks):
        raise ValueError("Task list changed or incomplete. Specify each approved --task ID REVISION.")

    if tasks:
        db.execute(
            """
            DELETE FROM tasks
            WHERE project = ?
            """,
            (project["name"],),
        )
    if details["revision"]:
        db.execute(
            """
            DELETE FROM project_briefs
            WHERE project_id = ?
            """,
            (project_id,),
        )
    db.execute(
        """
        DELETE FROM projects
        WHERE id = ?
        """,
        (project_id,),
    )
    return {"deleted_project": project_id, "deleted_tasks": [task_id for task_id, _ in tasks]}
