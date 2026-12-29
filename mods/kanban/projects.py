"""Project names and roots for the local Kanban board."""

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
    return [dict(row) for row in rows]


def resolve(projects, path):
    folder = Path(path).expanduser().resolve(strict=True)
    if not folder.is_dir():
        raise ValueError("Expected a project directory.")
    by_root = {Path(project["root"]): project for project in projects}
    for parent in (folder, *folder.parents):
        if parent in by_root:
            return by_root[parent]
    return None


def project_name(value):
    name = value.strip()
    if not name or len(name) > 120 or not name.isprintable():
        raise ValueError("Invalid project name.")
    return name


def register(db, name, root, previous=None):
    name = project_name(name)
    path = Path(root).expanduser()
    if not path.is_absolute() or not path.is_dir():
        raise ValueError("Expected an absolute project directory.")
    root = str(path.resolve(strict=True))
    projects = registry(db)
    for project in projects:
        same_root = Path(project["root"]) == Path(root)
        if same_root and project["name"] == name:
            return project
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
    return {"id": row.lastrowid, "name": name, "root": root}


def rename(db, project_id, name):
    name = project_name(name)
    projects = registry(db)
    current = next((item for item in projects if item["id"] == project_id), None)
    if current is None:
        raise ValueError("Project not found.")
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
