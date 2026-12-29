"""Read usage metadata from local Codex rollouts."""

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator


COUNTERS = {
    "input": "input_tokens",
    "cached_input": "cached_input_tokens",
    "cache_write_input": "cache_write_input_tokens",
    "output": "output_tokens",
    "reasoning": "reasoning_output_tokens",
    "total": "total_tokens",
}


def label(value):
    return value if isinstance(value, str) and value.isprintable() and len(value) <= 200 else "unknown"


def directory(value):
    if isinstance(value, str) and value.isprintable() and Path(value).is_absolute():
        return value
    return None


def header(stream):
    raw = stream.readline()
    if not raw.endswith(b"\n"):
        return None
    try:
        record = json.loads(raw)
        meta = record["payload"]
        if record["type"] != "session_meta" or meta.get("parent_thread_id"):
            return None
        source = meta.get("source")
        if isinstance(source, dict) and "subagent" in source:
            return None
        session = label(meta.get("id"))
        if session == "unknown":
            return None
        return dict(session=session, cwd=directory(meta.get("cwd")))
    except (ValueError, KeyError, TypeError, AttributeError):
        return None


def counters(raw):
    if not isinstance(raw, dict):
        return None
    values = {key: raw.get(field) for key, field in COUNTERS.items()}
    if any(type(value) is not int or not 0 <= value < 2**63
           for value in values.values() if value is not None):
        return None
    if any(values[key] is None for key in ("input", "output", "total")):
        return None
    if values["input"] + values["output"] != values["total"]:
        return None
    if (values["cached_input"] or 0) > values["input"] or (values["reasoning"] or 0) > values["output"]:
        return None
    return values


def difference(info, context, warnings):
    current = counters(info.get("total_token_usage"))
    if current is None:
        warnings.add("invalid_usage")
        return None
    previous = context.get("previous")
    context["previous"] = current
    delta = current["total"] - (previous["total"] if previous else 0)
    if delta == 0:
        return None
    if delta < 0:
        warnings.add("counter_reset")
        return None
    latest = counters(info.get("last_token_usage"))
    if latest and latest["total"] != delta:
        warnings.add(f"unattributed:{abs(delta - latest['total'])}")
        return latest if latest["total"] < delta else None
    if not previous:
        return current
    values = {}
    for key, value in current.items():
        before = previous[key]
        values[key] = value - before if value is not None and before is not None else None
    if any(value < 0 for value in values.values() if value is not None):
        warnings.add("counter_reset")
        return None
    if latest and any(latest[key] != values[key] for key in ("input", "output")):
        warnings.add("inconsistent_usage")
        return None
    return values


def read_events(path: Path, offset: int, context: dict) -> Iterator[dict]:
    warnings = set(context.get("warnings", []))
    with path.open("rb") as stream:
        stream.seek(offset)
        while True:
            position = stream.tell()
            raw = stream.readline()
            if not raw.endswith(b"\n"):
                break
            context["offset"] = stream.tell()
            try:
                record = json.loads(raw)
                payload = record["payload"]
                if record["type"] == "turn_context":
                    context.update(model=label(payload.get("model")), effort=label(payload.get("effort")),
                                   directory=directory(payload.get("cwd")) or context["cwd"])
                if record["type"] != "event_msg" or payload.get("type") != "token_count":
                    continue
                if payload.get("info") is None:
                    continue
                usage = difference(payload["info"], context, warnings)
                if not usage:
                    continue
                timestamp = datetime.fromisoformat(record["timestamp"].replace("Z", "+00:00"))
                if timestamp.tzinfo is None:
                    raise ValueError("Missing time zone")
                yield dict(
                    session=context["session"], position=position,
                    timestamp=timestamp.astimezone(timezone.utc).isoformat(timespec="microseconds"),
                    cwd=context.get("directory", context["cwd"]),
                    model=context.get("model", "unknown"), effort=context.get("effort", "unknown"),
                    **usage,
                )
            except (ValueError, KeyError, TypeError, AttributeError, OverflowError):
                warnings.add("invalid_record")
        context["warnings"] = sorted(warnings)
