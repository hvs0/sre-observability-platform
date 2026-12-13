"""Live data: PromQL/LogQL queries against the configured upstreams.

Every metric name and label here comes from k8s/alert-rules.yaml,
k8s/grafana-dashboard.yaml and k8s/servicemonitor.yaml in this repo. Nothing is
estimated. Missing data is returned as None, never as zero.
"""

from __future__ import annotations

import json
import math
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .clients import LokiClient, PrometheusClient, UpstreamError
from .validation import RANGE_SECONDS, logql_string

SERVICE = "orders-api"
NAMESPACE = "orders"
# Label used by the log pipeline to identify a service. Assumed, not verified:
# no Promtail/Loki config is committed in this repo yet.
LOKI_SERVICE_LABEL = "app"
LOKI_NAMESPACE_LABEL = "namespace"

Q_UP = f'sum(up{{namespace="{NAMESPACE}", service="{SERVICE}"}})'
Q_RPS = "sum(rate(orders_http_requests_total[5m]))"
Q_ERR_RATIO = (
    'sum(rate(orders_http_requests_total{status=~"5.."}[5m])) '
    "/ clamp_min(sum(rate(orders_http_requests_total[5m])), 1e-9)"
)
Q_P95_SECONDS = (
    "histogram_quantile(0.95, sum by (le) (rate(orders_http_request_duration_seconds_bucket[5m])))"
)
Q_REPLICAS = f'kube_deployment_status_replicas_available{{namespace="{NAMESPACE}", deployment="{SERVICE}"}}'
Q_TOTAL_WINDOW = "sum(increase(orders_http_requests_total[{w}]))"
Q_5XX_WINDOW = 'sum(increase(orders_http_requests_total{{status=~"5.."}}[{w}]))'
Q_ALERTS_FIRING = 'ALERTS{alertname=~"OrdersApi.*", alertstate="firing"}'

SLO_WINDOW = "7d"
ALERT_HISTORY_SECONDS = 24 * 60 * 60
LOG_WINDOW_SECONDS = 60 * 60
LOG_LIMIT = 200
LEVEL_RE = re.compile(r'(?i)\b(?:level|lvl|severity)"?\s*[=:]\s*"?([a-z]+)')


def now_ts() -> float:
    return time.time()


def iso(ts: float | None) -> str | None:
    if ts is None:
        return None
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat().replace("+00:00", "Z")


def _float(raw: Any) -> float | None:
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) else None


def first_value(result: list[dict[str, Any]]) -> float | None:
    if not result:
        return None
    try:
        return _float(result[0]["value"][1])
    except (KeyError, IndexError, TypeError):
        return None


def load_slo(path: Path) -> dict[str, float]:
    """Read objectives from slo/orders-api.json. Raises UpstreamError on bad config."""
    try:
        config = json.loads(path.read_text(encoding="utf-8"))
        slos = {s["name"]: s for s in config["slos"]}
        return {
            "availability_objective": float(slos["availability"]["objective"]),
            "latency_threshold_ms": float(slos["latency_p95_ms"]["threshold_ms"]),
        }
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise UpstreamError(f"SLO config unreadable: {type(exc).__name__}") from exc


def _orders_alerts(prom: PrometheusClient, now: float) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Return (active, history) for OrdersApi* alerts."""
    active: list[dict[str, Any]] = []
    for alert in prom.alerts():
        labels = alert.get("labels", {}) or {}
        name = str(labels.get("alertname", ""))
        if not name.startswith("OrdersApi"):
            continue
        state = alert.get("state")
        if state not in ("firing", "pending"):
            continue
        annotations = alert.get("annotations", {}) or {}
        active.append(
            {
                "name": name,
                "severity": labels.get("severity", "unknown"),
                "state": state,
                "active_since": alert.get("activeAt"),
                "summary": annotations.get("summary"),
                "runbook": annotations.get("runbook"),
            }
        )

    history: list[dict[str, Any]] = []
    for series in prom.range(Q_ALERTS_FIRING, now - ALERT_HISTORY_SECONDS, now, 60):
        name = str(series.get("metric", {}).get("alertname", ""))
        severity = series.get("metric", {}).get("severity", "unknown")
        points = [float(p[0]) for p in series.get("values", []) if _float(p[1]) is not None]
        if not points:
            continue
        # Consecutive sample timestamps (within 2 steps) form one firing interval.
        start = prev = points[0]
        for ts in points[1:] + [None]:
            if ts is not None and ts - prev <= 120:
                prev = ts
                continue
            still_firing = ts is None and (now - prev) <= 120
            history.append(
                {
                    "name": name,
                    "severity": severity,
                    "started_at": iso(start),
                    "ended_at": None if still_firing else iso(prev),
                }
            )
            if ts is not None:
                start = prev = ts
    history.sort(key=lambda h: h["started_at"] or "", reverse=True)
    return active, history


def slo_status(prom: PrometheusClient, slo: dict[str, float]) -> dict[str, Any]:
    total = first_value(prom.instant(Q_TOTAL_WINDOW.format(w=SLO_WINDOW)))
    bad = first_value(prom.instant(Q_5XX_WINDOW.format(w=SLO_WINDOW)))
    objective = slo["availability_objective"]

    if total and total > 0 and bad is not None:
        bad_ratio = bad / total
        actual = 1 - bad_ratio
        consumed = bad_ratio / (1 - objective) if objective < 1 else None
        availability = {
            "name": "availability",
            "basis": "request-based: non-5xx share of orders_http_requests_total",
            "window": SLO_WINDOW,
            "objective": objective,
            "actual": round(actual, 6),
            "met": actual >= objective,
            "error_budget_consumed": round(consumed, 4) if consumed is not None else None,
            "error_budget_remaining": round(max(1 - consumed, 0.0), 4) if consumed is not None else None,
        }
    else:
        availability = {
            "name": "availability",
            "basis": "request-based: non-5xx share of orders_http_requests_total",
            "window": SLO_WINDOW,
            "objective": objective,
            "actual": None,
            "met": None,
            "error_budget_consumed": None,
            "error_budget_remaining": None,
        }

    p95 = first_value(prom.instant(Q_P95_SECONDS))
    p95_ms = round(p95 * 1000, 2) if p95 is not None else None
    threshold = slo["latency_threshold_ms"]
    latency = {
        "name": "latency_p95_ms",
        "basis": "current 5m p95 of orders_http_request_duration_seconds",
        "window": "5m",
        "objective": threshold,
        "actual": p95_ms,
        "met": (p95_ms <= threshold) if p95_ms is not None else None,
        "error_budget_consumed": None,
        "error_budget_remaining": None,
    }
    return {"window": SLO_WINDOW, "slos": [availability, latency]}


def slo_payload(prom: PrometheusClient, slo_file: Path) -> dict[str, Any]:
    return slo_status(prom, load_slo(slo_file))


def overview(prom: PrometheusClient, slo_file: Path) -> dict[str, Any]:
    now = now_ts()
    up = first_value(prom.instant(Q_UP))
    replicas = first_value(prom.instant(Q_REPLICAS))
    rps = first_value(prom.instant(Q_RPS))
    err = first_value(prom.instant(Q_ERR_RATIO)) if rps else None
    p95 = first_value(prom.instant(Q_P95_SECONDS))
    total_1h = first_value(prom.instant(Q_TOTAL_WINDOW.format(w="1h")))
    bad_1h = first_value(prom.instant(Q_5XX_WINDOW.format(w="1h")))
    availability_1h = None
    if total_1h and total_1h > 0 and bad_1h is not None:
        availability_1h = round(1 - bad_1h / total_1h, 6)
    active, _ = _orders_alerts(prom, now)

    if up is None:
        health = "no_data"
    elif up > 0:
        health = "up"
    else:
        health = "down"

    return {
        "generated_at": iso(now),
        "window": {"availability": "1h", "rates": "5m"},
        "service": {
            "name": SERVICE,
            "health": health,
            "up_targets": up,
            "replicas_available": replicas,
        },
        "kpis": {
            "request_rate_rps": round(rps, 4) if rps is not None else None,
            "error_ratio": round(err, 6) if err is not None else None,
            "p95_latency_ms": round(p95 * 1000, 2) if p95 is not None else None,
            "availability_1h": availability_1h,
        },
        "active_alerts": active,
        "slo": slo_payload(prom, slo_file),
    }


def metrics(prom: PrometheusClient, range_name: str) -> dict[str, Any]:
    seconds = RANGE_SECONDS[range_name]
    now = now_ts()
    step = max(15, seconds // 240)
    queries = {
        "rps": Q_RPS,
        "error_ratio": Q_ERR_RATIO,
        "p95_ms": Q_P95_SECONDS,
        "replicas_available": Q_REPLICAS,
    }
    series: dict[str, list[list[float]]] = {}
    for key, expr in queries.items():
        result = prom.range(expr, now - seconds, now, step)
        points: list[list[float]] = []
        if result:
            for ts, raw in result[0].get("values", []):
                value = _float(raw)
                if value is None:
                    continue
                if key == "p95_ms":
                    value = value * 1000
                points.append([float(ts), round(value, 6)])
        series[key] = points
    return {"range": range_name, "step_seconds": step, "generated_at": iso(now), "series": series}


def alerts(prom: PrometheusClient) -> dict[str, Any]:
    now = now_ts()
    active, history = _orders_alerts(prom, now)
    return {
        "generated_at": iso(now),
        "history_window": "24h",
        "active": active,
        "history": history,
    }


def logs(loki: LokiClient, service: str | None, level: str | None, text: str | None) -> dict[str, Any]:
    now = now_ts()
    selector = f'{{{LOKI_NAMESPACE_LABEL}="{NAMESPACE}"'
    if service:
        selector += f', {LOKI_SERVICE_LABEL}="{logql_string(service)}"'
    selector += "}"
    pipeline = ""
    if text:
        pipeline += f' |= "{logql_string(text)}"'
    if level:
        # Matches key=value and JSON "level":"value" forms. Log format is assumed.
        pattern = rf'(?i)"?(level|lvl|severity)"?\s*[=:]\s*"?{level}\b'
        pipeline += f' |~ "{logql_string(pattern)}"'
    logql = selector + pipeline

    streams = loki.query_range(
        logql,
        int((now - LOG_WINDOW_SECONDS) * 1e9),
        int(now * 1e9),
        LOG_LIMIT,
    )
    entries: list[dict[str, Any]] = []
    for stream in streams:
        labels = stream.get("stream", {}) or {}
        svc = labels.get(LOKI_SERVICE_LABEL, service)
        for raw_ns, line in stream.get("values", []):
            try:
                ts = int(raw_ns) / 1e9
            except (TypeError, ValueError):
                continue
            match = LEVEL_RE.search(str(line))
            entries.append(
                {
                    "timestamp": iso(ts),
                    "service": svc,
                    "level": match.group(1).lower() if match else None,
                    "line": str(line),
                }
            )
    entries.sort(key=lambda e: e["timestamp"] or "", reverse=True)
    return {
        "query": logql,
        "window": "1h",
        "limit": LOG_LIMIT,
        "generated_at": iso(now),
        "entries": entries[:LOG_LIMIT],
    }
