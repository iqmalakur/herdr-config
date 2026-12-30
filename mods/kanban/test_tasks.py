import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


class Tasks(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.script = self.root / "mods" / "kanban" / "tasks.py"
        self.script.parent.mkdir(parents=True)
        for filename in ("tasks.py", "projects.py", "preview.py"):
            shutil.copyfile(Path(__file__).with_name(filename), self.script.with_name(filename))
        self.a = self.root / "A"
        self.b = self.root / "B"
        self.a.mkdir()
        self.b.mkdir()
        self.todo = dict(
            project="A", title="Perbaiki filter", goal="Sertakan hari terakhir",
            status="todo", next_step="Periksa kueri",
        )

    def command(self, *args, error=None):
        result = subprocess.run(
            [sys.executable, "-B", self.script, *map(str, args)],
            capture_output=True, text=True,
        )
        if error:
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(error, result.stderr)
            return
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def register_projects(self):
        self.command("register", "A", self.a)
        self.command("register", "B", self.b)

    def remove_task_references(self):
        with sqlite3.connect(self.root / "data" / "kanban.sqlite3") as db:
            db.execute("DROP INDEX task_reference")
            db.execute("ALTER TABLE tasks DROP COLUMN project_code")
            db.execute("ALTER TABLE tasks DROP COLUMN project_number")

    def use_legacy_tasks(self):
        self.remove_task_references()
        with sqlite3.connect(self.root / "data" / "kanban.sqlite3") as db:
            schema = db.execute(
                """
                SELECT sql
                FROM sqlite_master
                WHERE name = 'tasks'
                """
            ).fetchone()[0]
            db.execute("ALTER TABLE tasks RENAME TO original_tasks")
            db.execute(schema.replace(" AUTOINCREMENT", ""))
            db.execute(
                """
                INSERT INTO tasks
                SELECT *
                FROM original_tasks
                """
            )
            db.execute("DROP TABLE original_tasks")

    def test_lifecycle(self):
        self.assertEqual(self.command("list"), [])
        self.assertEqual(self.command("count"), 0)
        self.command("create", "{}", error="non-empty")
        self.command("create", '{"status":"unknown"}', error="Status")
        self.command("create", '{"status":"todo"}', error="project")
        self.assertFalse((self.root / "data").exists())
        self.register_projects()

        first = self.command("create", json.dumps(self.todo))
        second = self.command("create", json.dumps(dict(self.todo, project="B")))
        self.assertEqual(self.command("list"), [second, first])
        self.assertEqual(first["source"], "Boss")
        self.assertEqual(first["task_type"], "")
        self.assertTrue(first["updated_at"].endswith("+00:00"))
        self.command("update", 1, 1, '{"status":"doing"}', error="agent")
        self.command("update", 1, 1, json.dumps(dict(
            status="doing", agent="Codex", progress="Uji filter",
        )))
        self.command("update", 1, 2, '{"status":"review"}', error="request")
        self.command("update", 1, 2, '{"status":"review","request":"Tinjau hasil"}')
        self.assertEqual(self.command("count"), 1)
        self.command("update", 1, 3, '{"status":"done"}', error="evidence")
        done = self.command("update", 1, 3, '{"status":"done","evidence":"Tes lulus"}')

        self.assertEqual(done["request"], "")
        self.assertEqual(done["next_step"], "")
        self.assertEqual(self.command("count"), 0)
        self.assertEqual(self.command("list"), [done, second])
        self.assertEqual(self.command("get", 1), done)

    def test_optional_task_fields(self):
        self.register_projects()
        fields = dict(
            source="permintaan penambahan fitur dari PM di Slack",
            task_type="feature",
            background="Hari terakhir hilang",
            scope="Filter tanggal",
            references="Setelah #b-1\n[Kueri](query.sql:4)",
            acceptance_criteria="Hari terakhir muncul",
        )

        created = self.command("create", json.dumps(dict(self.todo, **fields)))
        self.command("update", "#a-1", 1, '{"scope":null}', error="Invalid field")
        self.command("update", "#a-1", 1, '{"background":""}')
        done = self.command("update", "#a-1", 2, json.dumps(dict(
            status="done", agent="Codex", progress="Filter diperbaiki", evidence="Tes lulus",
        )))

        for key, value in fields.items():
            self.assertEqual(created[key], value)
            self.assertEqual(done[key], "" if key == "background" else value)

        self.assertEqual(self.command("board")["tasks"], [done])
        self.assertEqual(self.command("get", "#a-1"), done)

    def test_task_metadata_can_be_cleared(self):
        self.register_projects()
        self.command("create", json.dumps(dict(self.todo, task_type="invalid")), error="task_type")
        created = self.command("create", json.dumps(dict(self.todo, source="", task_type="bug")))

        self.command("update", 1, 1, '{"task_type":"invalid"}', error="task_type")
        updated = self.command("update", 1, 1, '{"source":"PM","task_type":"refactor"}')
        cleared = self.command("update", 1, 2, '{"source":"","task_type":""}')

        self.assertEqual(created["source"], "")
        self.assertEqual(created["task_type"], "bug")
        self.assertEqual(updated["source"], "PM")
        self.assertEqual(updated["task_type"], "refactor")
        self.assertEqual(cleared["source"], "")
        self.assertEqual(cleared["task_type"], "")
        self.assertEqual(self.command("get", 1), cleared)

    def test_priority(self):
        self.register_projects()
        first = self.command("create", json.dumps(self.todo))
        second = self.command("create", json.dumps(dict(self.todo, priority="medium")))
        self.assertEqual(first["priority"], "low")
        self.assertEqual(second["priority"], "medium")

        self.command("update", 1, 1, '{"priority":"high"}')
        self.command("update", 1, 2, '{"priority":"urgent"}', error="Priority")
        task = self.command("update", 1, 2, '{"title":"Filter tanggal"}')

        self.assertEqual(task["priority"], "high")
        self.assertEqual(self.command("get", 1), task)
        self.assertEqual(self.command("list"), [task, second])

    def test_legacy_task_columns(self):
        self.register_projects()
        first = self.command("create", json.dumps(dict(self.todo, source="", task_type="")))
        with sqlite3.connect(self.root / "data" / "kanban.sqlite3") as db:
            for field in ("priority", "source", "task_type", "background", "scope", "references", "acceptance_criteria"):
                db.execute(f'ALTER TABLE tasks DROP COLUMN "{field}"')

        self.assertEqual(self.command("list"), [first])
        self.assertEqual(self.command("get", 1), first)
        updated = self.command("update", 1, 1, json.dumps(dict(
            priority="medium", scope="Filter", status="doing", agent="Codex", progress="Uji filter",
        )))
        self.assertEqual(updated["source"], "")
        self.assertEqual(updated["task_type"], "")
        self.assertEqual(updated["priority"], "medium")
        self.assertEqual(updated["scope"], "Filter")
        self.assertEqual(self.command("get", 1), updated)

    def test_delete_task_keeps_sequence(self):
        self.register_projects()
        first = self.command("create", json.dumps(self.todo))
        latest = self.command("create", json.dumps(self.todo))
        self.command("update", latest["id"], 1, '{"title":"Updated"}')

        self.command("delete-task", latest["id"], 1, error="Stale revision")
        self.assertEqual(self.command("get", latest["id"])["title"], "Updated")
        self.command("delete-task", latest["id"], 2)
        self.command("delete-task", latest["id"], 2, error="not found")
        next_task = self.command("create", json.dumps(self.todo))
        self.assertEqual(next_task["id"], 3)
        self.command("delete-task", first["id"], first["revision"])
        self.command("delete-task", next_task["id"], next_task["revision"])
        self.assertEqual(self.command("board")["tasks"], [])

        with ThreadPoolExecutor(max_workers=3) as pool:
            created = list(pool.map(lambda _: self.command("create", json.dumps(self.todo)), range(3)))

        self.assertEqual(sorted(task["id"] for task in created), [4, 5, 6])
        self.assertEqual(sorted(task["task_ref"] for task in created), ["#a-4", "#a-5", "#a-6"])

    def test_legacy_sequence_migration(self):
        self.register_projects()
        self.command("create", json.dumps(dict(
            self.todo, priority="high", scope="Filter", source="Tiket Jira dari PM", task_type="bug",
        )))
        self.command("update", 1, 1, '{"title":"Updated"}')
        self.command("create", json.dumps(dict(self.todo, project="B")))
        self.use_legacy_tasks()
        with sqlite3.connect(self.root / "data" / "kanban.sqlite3") as db:
            db.execute("UPDATE tasks SET terminal = 't7' WHERE id = 1")
            db.execute("UPDATE tasks SET id = 24 WHERE id = 2")
        previous = self.command("get", 1)

        self.command("delete-task", 24, 1)
        self.assertEqual(self.command("get", 1), previous)
        with sqlite3.connect(self.root / "data" / "kanban.sqlite3") as db:
            self.assertEqual(db.execute("SELECT terminal FROM tasks").fetchone()[0], "t7")
        created = self.command("create", json.dumps(self.todo))
        self.assertEqual(created["id"], 25)
        self.assertEqual(created["task_ref"], "#a-25")

    def test_failed_migration_rolls_back(self):
        self.register_projects()
        self.command("create", json.dumps(self.todo))
        self.use_legacy_tasks()
        with sqlite3.connect(self.root / "data" / "kanban.sqlite3") as db:
            db.execute("ALTER TABLE tasks DROP COLUMN priority")
            db.execute("ALTER TABLE tasks DROP COLUMN terminal")
        before = self.command("board")
        database = self.root / "data" / "kanban.sqlite3"
        snapshot = database.read_bytes()

        self.command("delete-task", 1, 1, error="terminal")

        self.assertEqual(self.command("board"), before)
        self.assertEqual(database.read_bytes(), snapshot)

    def test_concurrent_updates(self):
        self.register_projects()
        for project in ("A", "B"):
            self.command("create", json.dumps(dict(self.todo, project=project)))

        def update(task_id, title):
            return subprocess.run(
                [sys.executable, "-B", self.script, "update", str(task_id), "1",
                 json.dumps({"title": title})],
                capture_output=True, text=True,
            )

        with ThreadPoolExecutor(max_workers=3) as pool:
            results = list(pool.map(update, [1, 1, 2], ["Satu", "Dua", "Tiga"]))

        self.assertEqual(results[2].returncode, 0)
        self.assertEqual(sorted(result.returncode for result in results), [0, 0, 1])
        self.assertIn("Stale revision", "".join(result.stderr for result in results))
        self.assertEqual([task["revision"] for task in self.command("list")], [2, 2])

    def test_projects(self):
        nested = self.a / "sub folder"
        nested.mkdir()
        sibling = self.root / "AB"
        sibling.mkdir()
        with ThreadPoolExecutor(max_workers=3) as pool:
            results = list(pool.map(lambda _: self.command("register", "A", self.a), range(3)))
        project = results[0]
        self.assertEqual(results, [project] * 3)
        self.assertEqual(self.command("projects"), [project])
        self.assertEqual(self.command("resolve", nested), project)
        if os.name == "nt":
            self.assertEqual(self.command("resolve", str(nested).swapcase()), project)
        self.assertIsNone(self.command("resolve", sibling))
        self.command("register", "a", self.b, error="already registered")
        self.command("register", "B", self.a, error="already registered")
        self.command("create", json.dumps(dict(self.todo, project="B")), error="Unknown project")
        self.assertEqual(self.command("projects"), [project])

        child = self.command("register", "Nested", nested)
        self.assertEqual(self.command("resolve", nested), child)
        task = self.command("create", json.dumps(self.todo))
        renamed = self.command("rename", project["id"], "New name")
        self.assertEqual(renamed["id"], project["id"])
        self.assertEqual(self.command("get", task["id"]), dict(task, project="New name"))
        self.assertEqual(self.command("board")["projects"], [child, renamed])

    def test_project_codes(self):
        project = self.command("register", "Herdr Config", self.a, "--code", "hc")
        self.assertEqual(project["code"], "hc")
        self.assertEqual(self.command("register", "Herdr Config", self.a), project)
        self.command("register", "Herdr Config", self.a, "--code", "other", error="cannot change")
        self.command("register", "Other", self.b, "--code", "hc", error="already reserved")
        self.command("register", "Other", self.b, "--code", "HC", error="lowercase")
        self.command("register", "Other", self.b, "--code", "a-b", error="lowercase")
        self.assertEqual(self.command("projects"), [project])

        nested = self.a / "nested"
        nested.mkdir()
        child = self.command("register", "PWA FE", nested, "--code", "pwa")
        renamed = self.command("rename", project["id"], "New name")

        self.assertEqual(renamed["code"], "hc")
        self.assertEqual(self.command("resolve", nested), child)
        self.assertEqual(self.command("resolve", self.a), renamed)

    def test_migrate_project_ids(self):
        self.register_projects()
        self.command("register", "C", self.root)
        self.command("set-brief", 1, 0, "Local A")
        self.command("create", json.dumps(self.todo))
        self.command("create", json.dumps(dict(self.todo, project="B")))
        self.command("create", json.dumps(self.todo))
        self.command("delete-task", 2, 1)
        self.command("create", json.dumps(dict(self.todo, project="B")))
        self.command("create", json.dumps(self.todo))
        self.command("delete-task", 5, 1)
        self.remove_task_references()
        database = self.root / "data" / "kanban.sqlite3"
        with sqlite3.connect(database) as db:
            db.execute("DROP TABLE project_codes")
        before = database.read_bytes()
        board = self.command("board")
        details = self.command("project-details")
        self.assertEqual(database.read_bytes(), before)
        migration = ["migrate-ids", "--project", 1, "hc", "--project", 2, "pwa",
                     "--project", 3, "pbsb"]

        projects = self.command(*migration)
        after = self.command("board")

        self.assertEqual([project["code"] for project in projects], ["hc", "pwa", "pbsb"])
        self.assertEqual(after["tasks"], [
            dict(task, task_ref=f"#{'hc' if task['project'] == 'A' else 'pwa'}-{task['id']}")
            for task in board["tasks"]
        ])
        self.assertEqual(self.command("project-details"), [
            dict(item, code=project["code"]) for item, project in zip(details, projects)
        ])
        with sqlite3.connect(database) as db:
            counters = db.execute(
                """
                SELECT code, last_number
                FROM project_codes
                ORDER BY code
                """
            ).fetchall()
        self.assertEqual(counters, [("hc", 5), ("pbsb", 0), ("pwa", 5)])
        self.assertEqual(self.command(*migration), projects)
        self.assertEqual(self.command("board"), after)

    def test_migration_rejects_conflicting_mappings(self):
        self.register_projects()
        self.command("create", json.dumps(self.todo))
        self.remove_task_references()
        database = self.root / "data" / "kanban.sqlite3"
        with sqlite3.connect(database) as db:
            db.execute("DROP TABLE project_codes")
        before = database.read_bytes()

        self.command("migrate-ids", "--project", 1, "hc", error="every unassigned")
        self.command("migrate-ids", "--project", 1, "hc", "--project", 2, "hc",
                     error="already reserved")
        self.command("migrate-ids", "--project", 1, "hc", "--project", 1, "pwa",
                     error="Duplicate project")
        self.command("migrate-ids", "--project", 1, "hc", "--project", 3, "pwa",
                     error="Project not found")

        self.assertEqual(database.read_bytes(), before)
        self.assertNotIn("code", self.command("resolve", self.a))
        self.assertNotIn("task_ref", self.command("get", 1))

    def test_independent_task_references(self):
        self.command("register", "A", self.a, "--code", "hc")
        self.command("register", "B", self.b, "--code", "pwa")
        self.command("register", "C", self.root, "--code", "pbsb")
        (self.a / "file.md").write_text("First")
        (self.b / "file.md").write_text("Second")

        tasks = [
            self.command("create", json.dumps(dict(self.todo, project=name)))
            for name in ("A", "B", "C", "B", "A")
        ]

        self.assertEqual([task["task_ref"] for task in tasks],
                         ["#hc-1", "#pwa-1", "#pbsb-1", "#pwa-2", "#hc-2"])
        self.assertEqual(self.command("get", "#pwa-1"), tasks[1])
        self.assertEqual(self.command("get", "pbsb-1"), tasks[2])
        self.assertEqual(self.command("get", 1), tasks[0])
        self.assertEqual(self.command("preview", "pwa-1", "file.md")["lines"], ["Second"])
        self.assertEqual(self.command("preview", "#hc-1", "file.md")["lines"], ["First"])
        for reference in ("#pwa-0", "pwa-01", "#pwa-", "pwa-1-2", "##pwa-1"):
            self.command("get", reference, error="Expected a task reference")
        self.command("get", "other-1", error="not found")
        self.command("update", "pwa-1", 1, '{"project":"A"}', error="Cannot move")
        updated = self.command("update", "#pwa-1", 1, '{"title":"New title"}')
        self.assertEqual(updated["task_ref"], "#pwa-1")
        self.command("rename", 2, "Updated project")
        self.assertEqual(self.command("get", "pwa-1"), dict(updated, project="Updated project"))
        self.command("delete-task", "pwa-1", 1, error="Stale revision")
        self.command("delete-task", "#pwa-1", 2)
        self.assertEqual(self.command("get", "#hc-1"), tasks[0])
        self.assertEqual(self.command("get", "#pbsb-1"), tasks[2])
        self.command("get", "#pwa-1", error="not found")

    def test_failed_create_preserves_project_counter(self):
        self.register_projects()
        self.command("create", json.dumps(self.todo))
        with sqlite3.connect(self.root / "data" / "kanban.sqlite3") as db:
            db.execute(
                """
                CREATE TRIGGER reject_task
                BEFORE INSERT ON tasks
                WHEN NEW.title = 'Reject'
                BEGIN
                    SELECT RAISE(ABORT, 'Rejected');
                END
                """
            )

        self.command("create", json.dumps(dict(self.todo, title="Reject")), error="Rejected")
        created = self.command("create", json.dumps(self.todo))

        self.assertEqual(created["task_ref"], "#a-2")

    def test_optional_briefs(self):
        self.assertIsNone(self.command("brief", self.a))
        self.assertEqual(self.command("project-details"), [])
        self.assertFalse((self.root / "data").exists())
        self.register_projects()
        task = self.command("create", json.dumps(self.todo))
        board = self.command("board")
        database = self.root / "data" / "kanban.sqlite3"
        before = database.read_bytes()
        project = self.command("resolve", self.a)

        self.assertEqual(self.command("brief", self.a), dict(project, brief=None, revision=0))
        self.assertEqual(database.read_bytes(), before)
        self.command("set-brief", 99, 0, "Unknown", error="Project not found")
        self.command("set-brief", 1, 0, "  ", error="non-empty")
        text = "Gunakan Python lokal.\nPeriksa konfigurasi α."
        created = self.command("set-brief", 1, 0, text)

        self.assertEqual(created, dict(project, brief=text, revision=1))
        self.assertEqual(self.command("project-details")[0], created)
        self.assertEqual(self.command("board"), board)
        self.assertEqual(self.command("projects"), board["projects"])
        self.assertEqual(self.command("resolve", self.a), project)
        self.assertEqual(self.command("get", task["id"]), task)
        self.assertEqual(self.command("count"), 0)

        updated = self.command("set-brief", 1, 1, "Preferensi baru")
        self.command("clear-brief", 1, 1, error="Stale revision")
        self.assertEqual(self.command("brief", self.a), updated)
        cleared = self.command("clear-brief", 1, 2)
        self.command("set-brief", 1, 0, "Lama", error="Stale revision")

        self.assertEqual(cleared, dict(project, brief=None, revision=3))
        self.assertEqual(self.command("brief", self.a), cleared)

    def test_project_brief_isolation(self):
        self.register_projects()
        nested = self.a / "Nested folder"
        nested.mkdir()
        sibling = self.root / "AB"
        sibling.mkdir()
        parent = self.command("set-brief", 1, 0, "Parent")

        self.assertEqual(self.command("brief", nested), parent)
        self.assertIsNone(self.command("brief", sibling))
        self.assertIsNone(self.command("brief", self.b)["brief"])

        child = self.command("register", "Nested", nested)
        self.assertIsNone(self.command("brief", nested)["brief"])
        brief = self.command("set-brief", child["id"], 0, "Child")
        renamed = self.command("rename", 1, "New name")

        self.assertEqual(self.command("brief", nested), brief)
        self.assertEqual(self.command("brief", self.a), dict(renamed, brief="Parent", revision=1))
        self.assertEqual(self.command("list"), [])

    def test_delete_empty_project(self):
        self.register_projects()
        self.command("delete-project", 1, "--name", "Old", error="Project changed")
        self.command("delete-project", 1, "--root", self.b, error="Project changed")
        self.command("delete-project", 1)

        self.assertIsNone(self.command("resolve", self.a))
        self.assertTrue(self.a.is_dir())
        self.assertEqual(self.command("projects"), [self.command("resolve", self.b)])
        self.command("delete-project", 1, error="Project not found")

    def test_delete_project_requires_exact_approval(self):
        self.register_projects()
        self.command("set-brief", 1, 0, "Local A")
        other = self.command("set-brief", 2, 0, "Local B")
        sibling = self.command("create", json.dumps(dict(self.todo, project="B")))
        self.command("create", json.dumps(self.todo))
        self.command("create", json.dumps(self.todo))
        self.command("update", 3, 1, '{"title":"Changed"}')
        before = self.command("board")
        details = self.command("project-details")
        delete = ["delete-project", 1, "--name", "A", "--root", details[0]["root"]]
        approved = ["--task", "#a-2", 2, "--task", "a-1", 1]

        self.command(*delete, *approved, error="Brief revision")
        self.command(*delete, "--brief-revision", 1, error="Task list")
        self.command(*delete, "--brief-revision", 1, "--task", 2, 1, error="Task list")
        self.command(*delete, "--brief-revision", 1, "--task", 2, 1, "--task", 3, 1,
                     error="Task list")
        self.command(*delete, "--brief-revision", 1, *approved, "--task", "b-1", 1, error="Task list")
        self.assertEqual(self.command("board"), before)
        self.assertEqual(self.command("project-details"), details)

        result = self.command(*delete, "--brief-revision", 1, *approved)

        self.assertEqual(result, {"deleted_project": 1, "deleted_tasks": [2, 3]})
        self.assertEqual(self.command("project-details"), [other])
        self.assertEqual(self.command("list"), [sibling])
        next_task = self.command("create", json.dumps(dict(self.todo, project="B")))
        self.assertEqual(next_task["id"], 4)
        self.assertEqual(next_task["task_ref"], "#b-2")
        self.command("register", "New name", self.a)
        restored = self.command("create", json.dumps(dict(self.todo, project="New name")))
        self.assertEqual(restored["task_ref"], "#a-3")

    def test_delete_project_rolls_back_on_failure(self):
        self.register_projects()
        self.command("set-brief", 2, 0, "Local B")
        self.command("create", json.dumps(dict(self.todo, project="B")))
        before = self.command("board")
        details = self.command("project-details")
        with sqlite3.connect(self.root / "data" / "kanban.sqlite3") as db:
            db.execute(
                """
                CREATE TRIGGER prevent_deletion
                BEFORE DELETE ON projects
                BEGIN
                    SELECT RAISE(ABORT, 'Deletion failed');
                END
                """
            )

        self.command("delete-project", 2, "--brief-revision", 1, "--task", 1, 1,
                     error="Deletion failed")

        self.assertEqual(self.command("board"), before)
        self.assertEqual(self.command("project-details"), details)

    def test_legacy_mapping_and_terminal(self):
        self.register_projects()
        task = self.command("create", json.dumps(self.todo))
        self.assertNotIn("terminal", task)
        self.command("create", json.dumps(dict(self.todo, terminal="t7")), error="terminal")
        self.command("update", 1, 1, '{"terminal":"t7"}', error="terminal")

        with sqlite3.connect(self.root / "data" / "kanban.sqlite3") as db:
            db.execute("DROP TABLE projects")
            db.execute("UPDATE tasks SET terminal = 't7' WHERE id = 1")

        self.assertEqual(self.command("list"), [task])
        self.command("register", "New", self.a, "--from-name", "A")
        self.assertEqual(self.command("get", 1), dict(task, project="New"))
        self.assertEqual(self.command("board")["tasks"], [dict(task, project="New")])
        changed = self.command("update", 1, 1, json.dumps(dict(
            status="doing", agent="Codex", progress="Mulai memeriksa",
        )))
        self.assertNotIn("terminal", changed)

    def test_preview(self):
        self.register_projects()
        self.command("create", json.dumps(self.todo))
        self.command("create", json.dumps(dict(self.todo, project="B")))
        (self.a / "code.js").write_text("Satu\nDua")
        (self.b / "code.js").write_text("Tiga")
        (self.a / "sub folder").mkdir()
        (self.a / "sub folder" / "α.js").write_bytes("Satu\r\nDua".encode("utf-8"))
        (self.a / "binary.js").write_bytes(b"\0")
        (self.a / "large.md").write_bytes(b"x" * (1024 * 1024 + 1))

        self.assertEqual(self.command("preview", 1, "code.js:2"), {
            "path": str((self.a / "code.js").resolve()), "line": 2, "lines": ["Satu", "Dua"],
        })
        self.assertEqual(self.command("preview", 2, "code.js")["lines"], ["Tiga"])
        preview = self.command("preview", 1, "sub folder/α.js:2")
        self.assertEqual(preview["line"], 2)
        self.assertEqual(preview["lines"], ["Satu", "Dua"])
        self.command("preview", 1, "../B/code.js", error="relatif")
        self.command("preview", 1, "..\\B\\code.js", error="relatif")
        self.command("preview", 1, "C:/B/code.js", error="valid")
        self.command("preview", 1, "https://example.test/code.js", error="valid")
        self.command("preview", 1, "code.js:3", error="baris")
        self.command("preview", 1, "code.js:0", error="valid")
        self.command("preview", 1, "missing.js", error="missing.js")
        self.command("preview", 1, "binary.js", error="biner")
        self.command("preview", 1, "large.md", error="1 MiB")
        self.command("preview", 1, ".env", error="Jalur")
        self.command("preview", 1, "credentials.json", error="Jalur")

    def test_preview_rejects_links(self):
        self.register_projects()
        self.command("create", json.dumps(self.todo))
        (self.b / "code.js").write_text("Tiga")
        try:
            (self.a / "outside.js").symlink_to(self.b / "code.js")
            (self.a / "outside").symlink_to(self.b, target_is_directory=True)
        except OSError as error:
            if os.name == "nt" and error.winerror == 1314:
                self.skipTest("Windows symlink permission unavailable")
            raise

        self.command("preview", 1, "outside.js", error="outside.js")
        self.command("preview", 1, "outside/code.js", error="outside")

    @unittest.skipUnless(os.name == "nt", "Windows junctions require native Windows")
    def test_preview_rejects_windows_junction(self):
        self.register_projects()
        self.command("create", json.dumps(self.todo))
        (self.b / "code.js").write_text("Tiga")
        junction = self.a / "junction"
        subprocess.run(["cmd.exe", "/c", "mklink", "/J", junction, self.b], check=True)
        self.addCleanup(junction.rmdir)

        self.command("preview", 1, "junction/code.js", error="junction")
