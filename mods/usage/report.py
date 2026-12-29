"""Aggregate stored usage by local calendar period and project."""

import sqlite3
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from usage import status


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "kanban"))
from projects import resolve


def periods_for(period, anchor, offset=0):
    indices = range(offset - 11, offset + 2)
    if period == "week":
        start = anchor - timedelta(days=anchor.weekday())
        return [start + timedelta(weeks=index) for index in indices]
    if period == "month":
        month = anchor.year * 12 + anchor.month - 1
        return [date((month + index) // 12, (month + index) % 12 + 1, 1) for index in indices]
    raise ValueError("Expected week or month")


def project_for(projects, cwd):
    if not cwd:
        return dict(key="", name="Tanpa direktori")
    try:
        project = resolve(projects, cwd)
    except (OSError, ValueError, RuntimeError):
        project = None
    if project:
        return dict(key=project["root"], name=project["name"])
    return dict(key=cwd, name=Path(cwd).name or cwd)


def utc_boundary(day):
    return datetime.combine(day, datetime.min.time()).astimezone(timezone.utc).isoformat(
        timespec="microseconds"
    )


def add_count(row, field, value):
    if value is None or row[field] is None:
        row[field] = None
    else:
        row[field] += value


def report(db: sqlite3.Connection, projects: list, period: str, anchor: date,
           filters: dict, selected: date = None) -> dict:
    state = status(db)
    dates = periods_for(period, anchor)
    selected = selected or anchor
    if not dates[0] <= selected < dates[-1]:
        raise ValueError("Selected date is outside the chart range")
    selected_index = next(index for index, end in enumerate(dates[1:]) if selected < end)
    boundaries = [utc_boundary(day) for day in dates]
    periods = [
        dict(start=start.isoformat(), end=end.isoformat(), total=0)
        for start, end in zip(dates, dates[1:])
    ]
    summary = dict(input=0, cached_input=0, cache_write_input=0, output=0, reasoning=0, total=0)
    options = dict(projects=[], models=[], efforts=[])
    result = dict(**state, periods=periods, selected=periods[selected_index]["start"],
                  previous=None, next=None,
                  summary=summary, projects=[], models=[], options=options)
    if not state["active"]:
        return result

    def matches(cwd, model, effort):
        return all(filters.get(key) in (None, value) for key, value in (
            ("project", folders[cwd]["key"]), ("model", model), ("effort", effort),
        ))

    folders = {}
    models = set()
    efforts = set()
    groups = db.execute("""
        SELECT cwd, model, effort, MIN(timestamp), MAX(timestamp)
        FROM events
        WHERE total > 0
        GROUP BY cwd, model, effort
    """)
    for cwd, model, effort, first, last in groups:
        if cwd not in folders:
            folders[cwd] = project_for(projects, cwd)
        models.add(model)
        efforts.add(effort)
        if matches(cwd, model, effort):
            if first < boundaries[0]:
                result["previous"] = periods_for(period, anchor, -12)[-2].isoformat()
            if last >= boundaries[-1]:
                result["next"] = periods_for(period, anchor, 12)[-2].isoformat()
    unique = {item["key"]: item for item in folders.values()}
    options.update(
        projects=sorted(unique.values(), key=lambda item: item["name"].casefold()),
        models=sorted(models), efforts=sorted(efforts),
    )
    by_project = {}
    by_model = {}
    rows = db.execute("""
        SELECT timestamp, cwd, model, effort, input, cached_input,
               cache_write_input, output, reasoning, total
        FROM events
        WHERE timestamp >= ? AND timestamp < ? AND total > 0
    """, (boundaries[0], boundaries[-1]))
    for timestamp, cwd, model, effort, *counts in rows:
        if not matches(cwd, model, effort):
            continue
        project = folders[cwd]
        index = next(i for i, end in enumerate(boundaries[1:]) if timestamp < end)
        periods[index]["total"] += counts[-1]
        if index != selected_index:
            continue
        for key, value in zip(summary, counts):
            add_count(summary, key, value)
        group = by_project.setdefault(project["key"], dict(**project, total=0))
        group["total"] += counts[-1]
        group = by_model.setdefault(
            (model, effort), dict(model=model, effort=effort, total=0, reasoning=0,
                                  requests=None, median_tokens=None),
        )
        group["total"] += counts[-1]
        add_count(group, "reasoning", counts[-2])

    for item in by_project.values():
        item["share"] = 100 * item["total"] / summary["total"] if summary["total"] else 0
    result["projects"] = sorted(by_project.values(), key=lambda item: -item["total"])
    result["models"] = sorted(by_model.values(), key=lambda item: -item["total"])
    return result
