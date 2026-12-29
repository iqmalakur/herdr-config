import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import date, datetime, timezone
from pathlib import Path

from usage import collect


def line(kind, payload, timestamp="2026-12-28T02:52:23.994Z"):
    return json.dumps(dict(type=kind, payload=payload, timestamp=timestamp)) + "\n"


def context(model="test-model", effort="high", cwd=None):
    return line("turn_context", dict(model=model, effort=effort, cwd=cwd))


def tokens(total, last, timestamp="2026-12-28T02:52:23.994Z"):
    def usage(value):
        return dict(input_tokens=value, output_tokens=0, total_tokens=value)

    info = dict(total_token_usage=usage(total), last_token_usage=usage(last))
    return line("event_msg", dict(type="token_count", info=info), timestamp)


class UsageTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.database = self.home / "usage.sqlite3"
        self.db = sqlite3.connect(self.database)
        self.addCleanup(self.db.close)
        self.folder = self.home / "sessions" / "2026"
        self.folder.mkdir(parents=True)

    def session(self, name, *records, source="cli", cwd=None):
        path = self.folder / f"rollout-{name}.jsonl"
        meta = dict(id=name, source=source, cwd=str(cwd or self.home))
        path.write_text(line("session_meta", meta) + "".join(records), encoding="utf-8")
        return path

    def collect(self, action):
        return collect(self.db, self.home, action)

    def total(self):
        return self.db.execute("SELECT COALESCE(SUM(total), 0) FROM events").fetchone()[0]

    def test_primary_sessions_across_sources(self):
        for name, source in [("ide", "vscode"), ("other", None), ("new", "future-client")]:
            self.session(name, tokens(100, 100), source=source)
        self.session("child", tokens(100, 100), source={"subagent": "review"})
        child = dict(id="nested", source="cli", parent_thread_id="parent")
        (self.folder / "rollout-nested.jsonl").write_text(
            line("session_meta", child) + tokens(100, 100), encoding="utf-8"
        )
        self.session(
            "cli", context(), tokens(100, 100), context("new-model", "low"), tokens(130, 30),
            line("response_item", {"text": "private conversation"}),
        )

        result = self.collect("import")

        self.assertEqual(result["added"], 5)
        self.assertEqual(result["excluded"], 2)
        self.assertEqual(self.total(), 430)
        self.assertEqual(self.db.execute(
            "SELECT model, effort, total FROM events WHERE session = ? ORDER BY position", ("cli",)
        ).fetchall(), [("test-model", "high", 100), ("new-model", "low", 30)])
        self.assertEqual(self.collect("import")["added"], 0)
        self.assertNotIn("private conversation", "".join(self.db.iterdump()))

    def test_live_start_and_backfill(self):
        path = self.session("ide", context(), tokens(100, 100), source="vscode")
        start = self.collect("start")
        self.assertEqual(self.total(), 0)
        self.assertEqual(self.collect("start")["started_at"], start["started_at"])
        new = tokens(130, 30, "2099-01-01T00:00:00Z")
        with path.open("a") as stream:
            stream.write(new + new)

        self.assertEqual(self.collect("sync")["added"], 1)
        self.assertEqual(self.total(), 30)
        self.assertEqual(self.collect("import")["added"], 1)
        self.assertEqual(self.collect("import")["added"], 0)
        archive = self.home / "archived_sessions"
        archive.mkdir()
        path.rename(archive / path.name)
        self.collect("sync")
        self.assertEqual(self.total(), 130)

    def test_partial_and_concurrent_sync(self):
        record = tokens(30, 30, "2099-01-01T00:00:00Z")
        path = self.session("cli", context(), record[:36])
        self.collect("start")
        with path.open("a") as stream:
            stream.write(record[36:])

        def sync(_):
            with closing(sqlite3.connect(self.database)) as db:
                return collect(db, self.home, "sync")["added"]

        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(sync, range(2))), 1)
        self.assertEqual(self.total(), 30)

    def test_rollback_preserves_cursor(self):
        path = self.session("cli", context())
        self.collect("start")
        with path.open("a") as stream:
            stream.write(tokens(30, 30, "2099-01-01T00:00:00Z"))
        self.db.execute("CREATE TRIGGER fail BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'test'); END")
        with self.assertRaises(sqlite3.IntegrityError):
            self.collect("sync")

        self.db.execute("DROP TRIGGER fail")
        self.collect("sync")
        self.assertEqual(self.total(), 30)

    def test_opening_balance(self):
        self.session("cli", tokens(500, 20), line("event_msg", {"type": "token_count", "info": None}),
                     tokens(10, 10), tokens(15, 5))

        result = self.collect("import")

        self.assertIn("480", str(result["warnings"]))
        self.assertEqual(self.total(), 25)
        self.assertEqual(self.db.execute("SELECT effort FROM events").fetchone()[0], "unknown")

    def test_late_discovery_and_replacement(self):
        self.collect("start")
        path = self.session("old", tokens(100, 100), tokens(130, 30, "2099-01-01T00:00:00Z"))
        self.collect("sync")
        self.assertEqual(self.total(), 30)
        path.write_text(line("session_meta", {"id": "new", "source": "cli"}) +
                        tokens(50, 50, "2099-01-02T00:00:00Z"), encoding="utf-8")
        self.collect("sync")
        self.assertEqual(self.total(), 80)

    def test_token_breakdown(self):
        usage = dict(input_tokens=80, cached_input_tokens=30, cache_write_input_tokens=8,
                     output_tokens=20, reasoning_output_tokens=5, total_tokens=100)
        info = dict(total_token_usage=usage, last_token_usage=usage)
        self.session("cli", line("event_msg", dict(type="token_count", info=info)))

        self.collect("import")

        self.assertEqual(self.db.execute(
            "SELECT total, input - cached_input, output - reasoning, cache_write_input FROM events"
        ).fetchone(), (100, 50, 15, 8))

    def test_truncated_session_keeps_recorded_usage(self):
        path = self.session("one", context(), tokens(100, 100), tokens(140, 40))
        self.collect("import")
        path.write_text(line("session_meta", {"id": "one", "source": "cli"}) +
                        tokens(25, 25, "2099-01-02T00:00:00Z"), encoding="utf-8")
        self.collect("sync")
        self.assertEqual(self.total(), 165)
        self.collect("import")
        self.assertEqual(self.total(), 165)

    def test_inactive(self):
        self.assertFalse(self.collect("status")["active"])
        with self.assertRaises(ValueError):
            self.collect("sync")
        self.assertFalse(self.db.execute("SELECT name FROM sqlite_master").fetchall())

    def report(self, projects=(), period="month", anchor=date(2026, 12, 29), **filters):
        from report import report

        return report(self.db, projects, period, anchor, filters)

    def test_project_totals(self):
        root = self.home / "project"
        child = root / "nested"
        child.mkdir(parents=True)
        projects = [dict(name="Parent", root=str(root.resolve())), dict(name="Child", root=str(child.resolve()))]
        self.session("one", tokens(60, 60), cwd=root)
        self.session("two", tokens(40, 40), cwd=root)
        self.session("three", tokens(25, 25), cwd=child)
        self.collect("import")

        result = self.report(projects)

        self.assertEqual([(row["total"], row["share"]) for row in result["projects"]], [(100, 80), (25, 20)])
        self.assertEqual(result["periods"][-1]["total"], 125)
        self.assertEqual(result["summary"]["total"], 125)
        self.assertEqual(sum(row["total"] for row in result["models"]), 125)
        projects[0]["name"] = "Renamed"
        self.assertEqual(self.report(projects)["projects"][0]["name"], "Renamed")
        self.assertEqual(self.report(projects, project=str(child.resolve()))["summary"]["total"], 25)

    def test_period_boundaries(self):
        for index, day in enumerate(["2026-12-27", "2026-12-28", "2027-01-03", "2027-01-04"]):
            timestamp = datetime.fromisoformat(day + "T00:00:00").astimezone(timezone.utc).isoformat()
            self.session(str(index), tokens(10, 10, timestamp))
        self.collect("import")

        weeks = self.report(period="week")["periods"]
        self.assertEqual(len(weeks), 12)
        self.assertEqual(weeks[-1], dict(start="2026-12-28", end="2027-01-04", total=20))
        self.assertEqual(weeks[-2]["total"], 10)
        self.assertEqual(weeks[-3]["total"], 0)
        self.assertEqual(self.report()["summary"]["total"], 20)
        self.assertEqual(self.report(anchor=date(2027, 1, 3))["summary"]["total"], 20)

    def test_chart_navigation_respects_usage_and_filters(self):
        self.session("old", context("old"), tokens(40, 40, "2025-12-15T00:00:00Z"))
        self.session("new", context("new"), tokens(70, 70))
        self.collect("import")

        for period, previous, latest in [
            ("month", "2025-12-01", "2026-12-01"),
            ("week", "2026-10-05", "2026-12-28"),
        ]:
            current = self.report(period=period)
            self.assertEqual(current["previous"], previous)
            self.assertIsNone(current["next"])
            earlier = self.report(period=period, anchor=date.fromisoformat(previous))
            self.assertEqual(earlier["next"], latest)
            self.assertEqual(earlier["periods"][-1]["end"], current["periods"][0]["start"])
            self.assertIsNone(self.report(period=period, model="new")["previous"])
            self.assertIsNone(self.report(period=period, model="old")["next"])
            self.assertIsNone(self.report(period=period, model="missing")["previous"])
            self.assertIsNone(self.report(period=period, model="missing")["next"])

        self.assertIsNone(self.report(anchor=date(2025, 12, 1))["previous"])

    def test_selected_period_keeps_trend_and_changes_breakdown(self):
        from report import report

        self.session("old", context("old"), tokens(40, 40, "2026-11-12T00:00:00Z"))
        self.session("new", context("new"), tokens(70, 70))
        self.collect("import")
        anchor = date(2026, 12, 29)

        result = report(self.db, [], "month", anchor, {}, selected=date(2026, 11, 15))

        self.assertEqual(result["periods"], self.report()["periods"])
        self.assertEqual(result["selected"], "2026-11-01")
        self.assertEqual(result["summary"]["total"], 40)
        self.assertEqual(result["projects"][0]["total"], 40)
        self.assertEqual(result["models"][0]["model"], "old")
        with self.assertRaises(ValueError):
            report(self.db, [], "month", anchor, {}, selected=date(2027, 1, 1))

    def test_model_effort_and_coverage(self):
        self.session("one", context(), tokens(60, 60), context(effort="low"), tokens(100, 40))
        self.session("two", context(effort=None), tokens(25, 25), cwd=self.folder)
        self.collect("import")

        result = self.report()
        self.assertEqual([row["effort"] for row in result["models"]], ["high", "low", "unknown"])
        self.assertIsNone(result["models"][0]["median_tokens"])
        self.assertIsNone(result["summary"]["reasoning"])
        self.assertEqual(self.report(project=str(self.home), model="test-model", effort="low")["summary"]["total"], 40)
        self.assertEqual(self.report(effort="unknown")["summary"]["total"], 25)

    def test_report_without_logs(self):
        self.assertFalse(self.report()["active"])
        path = self.session("one", tokens(50, 50), cwd=self.home / "removed")
        self.collect("import")
        before = self.report()
        path.unlink()
        self.assertEqual(self.report(), before)
        self.assertEqual(before["projects"][0]["total"], 50)
        self.assertEqual(self.report(anchor=date(2025, 1, 1))["summary"]["total"], 0)
