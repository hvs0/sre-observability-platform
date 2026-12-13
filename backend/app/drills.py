"""Reads drill results written by scripts/outage-drill.ps1.

MTTR and detection time are computed only from timestamps that were recorded
by a real drill run. If no file exists or it is empty, nothing is reported.
"""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any

TIMESTAMP_FIELDS = (
    "outage_started_at",
    "alert_firing_at",
    "auto_sync_restored_at",
    "ready_replicas_at",
    "alert_cleared_at",
)


def _parse(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _seconds(start: datetime | None, end: datetime | None) -> float | None:
    if start is None or end is None:
        return None
    return round((end - start).total_seconds(), 1)


def read_drills(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {
            "recorded": False,
            "reason": f"No drill result file found at {path.name}. Run scripts/outage-drill.ps1 to record one.",
            "drills": [],
            "invalid_records": 0,
        }
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {
            "recorded": False,
            "reason": f"Drill result file {path.name} could not be parsed.",
            "drills": [],
            "invalid_records": 0,
        }
    if isinstance(raw, dict):
        raw = [raw]
    if not isinstance(raw, list):
        raw = []

    drills: list[dict[str, Any]] = []
    invalid = 0
    for record in raw:
        if not isinstance(record, dict) or _parse(record.get("outage_started_at")) is None:
            invalid += 1
            continue
        stamps = {name: _parse(record.get(name)) for name in TIMESTAMP_FIELDS}
        drill = {name: record.get(name) for name in TIMESTAMP_FIELDS}
        drill.update(
            {
                "drill": str(record.get("drill", "orders-api outage")),
                "result": record.get("result", "incomplete"),
                "ready_replicas": record.get("ready_replicas"),
                "error": record.get("error"),
                "recorded_at": record.get("recorded_at"),
                "detection_seconds": _seconds(stamps["outage_started_at"], stamps["alert_firing_at"]),
                "mttr_seconds": _seconds(stamps["outage_started_at"], stamps["alert_cleared_at"]),
            }
        )
        drills.append(drill)

    if not drills:
        return {
            "recorded": False,
            "reason": "Drill result file contains no valid records.",
            "drills": [],
            "invalid_records": invalid,
        }
    return {"recorded": True, "reason": None, "drills": drills, "invalid_records": invalid}
