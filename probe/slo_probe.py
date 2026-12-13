"""Stdlib-only health probe that turns raw checks into SLO numbers.

Usage:
    python probe/slo_probe.py slo/orders-api.json --count 20
"""

from __future__ import annotations

import argparse
import json
import math
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, asdict


@dataclass
class ProbeResult:
    ok: bool
    status: int | None
    latency_ms: float
    error: str | None = None


def probe_once(url: str, timeout: float = 2.0) -> ProbeResult:
    start = time.perf_counter()
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            status = resp.status
            resp.read()
        latency = (time.perf_counter() - start) * 1000
        return ProbeResult(ok=status == 200, status=status, latency_ms=latency)
    except urllib.error.HTTPError as exc:
        latency = (time.perf_counter() - start) * 1000
        return ProbeResult(ok=False, status=exc.code, latency_ms=latency, error=f"HTTP {exc.code}")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        latency = (time.perf_counter() - start) * 1000
        return ProbeResult(ok=False, status=None, latency_ms=latency, error=str(exc))


def percentile(values: list[float], pct: float) -> float:
    """Nearest-rank percentile. Returns 0.0 for an empty list."""
    if not values:
        return 0.0
    ordered = sorted(values)
    rank = max(1, math.ceil(pct / 100 * len(ordered)))
    return ordered[rank - 1]


def summarize(results: list[ProbeResult], slo_config: dict) -> dict:
    total = len(results)
    successes = sum(1 for r in results if r.ok)
    availability = successes / total if total else 0.0

    availability_slo = next(s for s in slo_config["slos"] if s["name"] == "availability")
    latency_slo = next(s for s in slo_config["slos"] if s["name"] == "latency_p95_ms")

    objective = availability_slo["objective"]
    allowed_failures = (1 - objective) * total
    failures = total - successes
    budget_remaining = (allowed_failures - failures) / allowed_failures if allowed_failures else 0.0

    p95 = percentile([r.latency_ms for r in results], 95)

    return {
        "service": slo_config["service"],
        "probes": total,
        "availability": round(availability, 5),
        "availability_objective": objective,
        "availability_met": availability >= objective,
        "error_budget_remaining": round(max(budget_remaining, 0.0), 4),
        "latency_p95_ms": round(p95, 2),
        "latency_threshold_ms": latency_slo["threshold_ms"],
        "latency_met": p95 <= latency_slo["threshold_ms"],
    }


def run(slo_config: dict, count: int, interval: float) -> list[ProbeResult]:
    results = []
    for i in range(count):
        results.append(probe_once(slo_config["target_url"], slo_config["probe"]["timeout_seconds"]))
        if i < count - 1:
            time.sleep(interval)
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", help="path to SLO JSON file")
    parser.add_argument("--count", type=int, default=10)
    parser.add_argument("--interval", type=float, default=1.0, help="seconds between probes")
    parser.add_argument("--raw", action="store_true", help="print raw probe results too")
    args = parser.parse_args()

    with open(args.config, encoding="utf-8") as fh:
        slo_config = json.load(fh)

    results = run(slo_config, args.count, args.interval)
    if args.raw:
        print(json.dumps([asdict(r) for r in results], indent=2))
    print(json.dumps(summarize(results, slo_config), indent=2))


if __name__ == "__main__":
    main()
