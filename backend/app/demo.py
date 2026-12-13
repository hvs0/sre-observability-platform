"""Synthetic data for DEMO_MODE only. Every payload is tagged source="demo".

Used only when DEMO_MODE is explicitly enabled. Never returned otherwise.
"""

from __future__ import annotations

import math
import random
from typing import Any

from .live import iso, now_ts
from .validation import RANGE_SECONDS

DEMO = "demo"


def _envelope(data: Any) -> dict[str, Any]:
    return {"status": "ok", "source": DEMO, "data": data}


def overview() -> dict[str, Any]:
    now = now_ts()
    return _envelope(
        {
            "generated_at": iso(now),
            "window": {"availability": "1h", "rates": "5m"},
            "service": {"name": "orders-api", "health": "up", "up_targets": 3, "replicas_available": 3},
            "kpis": {"request_rate_rps": 42.5, "error_ratio": 0.004, "p95_latency_ms": 118.0, "availability_1h": 0.996},
            "active_alerts": [],
            "slo": _slo(),
        }
    )


def _slo() -> dict[str, Any]:
    return {
        "window": "7d",
        "slos": [
            {
                "name": "availability",
                "basis": "DEMO: synthetic value",
                "window": "7d",
                "objective": 0.99,
                "actual": 0.9961,
                "met": True,
                "error_budget_consumed": 0.39,
                "error_budget_remaining": 0.61,
            },
            {
                "name": "latency_p95_ms",
                "basis": "DEMO: synthetic value",
                "window": "5m",
                "objective": 300,
                "actual": 118.0,
                "met": True,
                "error_budget_consumed": None,
                "error_budget_remaining": None,
            },
        ],
    }


def slo() -> dict[str, Any]:
    return _envelope(_slo())


def metrics(range_name: str) -> dict[str, Any]:
    seconds = RANGE_SECONDS[range_name]
    step = max(15, seconds // 240)
    now = now_ts()
    rng = random.Random(f"{range_name}")
    count = max(2, seconds // step)
    start = now - seconds
    series: dict[str, list[list[float]]] = {"rps": [], "error_ratio": [], "p95_ms": [], "replicas_available": []}
    for i in range(count):
        ts = round(start + i * step, 3)
        wave = math.sin(i / 9.0)
        series["rps"].append([ts, round(42 + 8 * wave + rng.uniform(-2, 2), 3)])
        series["error_ratio"].append([ts, round(max(0.0, 0.004 + 0.002 * wave + rng.uniform(-0.001, 0.001)), 6)])
        series["p95_ms"].append([ts, round(120 + 25 * wave + rng.uniform(-5, 5), 2)])
        series["replicas_available"].append([ts, 3.0])
    return _envelope({"range": range_name, "step_seconds": step, "generated_at": iso(now), "series": series})


def alerts() -> dict[str, Any]:
    now = now_ts()
    return _envelope(
        {
            "generated_at": iso(now),
            "history_window": "24h",
            "active": [],
            "history": [
                {
                    "name": "OrdersApiReplicasLow",
                    "severity": "warning",
                    "started_at": iso(now - 5 * 3600),
                    "ended_at": iso(now - 5 * 3600 + 600),
                }
            ],
        }
    )


def logs(service: str | None, level: str | None, text: str | None) -> dict[str, Any]:
    now = now_ts()
    samples = [
        ("info", "request completed route=/orders status=200 latency_ms=94"),
        ("info", "request completed route=/orders/{id} status=200 latency_ms=121"),
        ("warn", "slow upstream call route=/orders latency_ms=340"),
        ("error", "db connection reset route=/orders status=500"),
    ]
    entries = []
    for i, (lvl, line) in enumerate(samples):
        if level and lvl != level:
            continue
        if text and text.lower() not in line.lower():
            continue
        entries.append(
            {
                "timestamp": iso(now - i * 60),
                "service": service or "orders-api",
                "level": lvl,
                "line": line,
            }
        )
    return _envelope(
        {
            "query": "DEMO: no query was sent to Loki",
            "window": "1h",
            "limit": 200,
            "generated_at": iso(now),
            "entries": entries,
        }
    )


def drills() -> dict[str, Any]:
    now = now_ts()
    start = now - 3600
    record = {
        "drill": "orders-api outage (DEMO)",
        "outage_started_at": iso(start),
        "alert_firing_at": iso(start + 75),
        "auto_sync_restored_at": iso(start + 200),
        "ready_replicas_at": iso(start + 260),
        "alert_cleared_at": iso(start + 330),
        "result": "passed",
        "ready_replicas": 3,
        "error": None,
        "recorded_at": iso(now),
        "detection_seconds": 75.0,
        "mttr_seconds": 330.0,
    }
    return _envelope({"recorded": True, "reason": None, "drills": [record], "invalid_records": 0})
