from __future__ import annotations

import json
import socket
from pathlib import Path

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app import live
from app.config import Settings, Upstream, load_settings
from app.main import create_app
from app.validation import (
    InvalidParameter,
    clean_service,
    clean_text,
    logql_string,
)

SLO_FILE = Path(__file__).resolve().parents[2] / "slo" / "orders-api.json"


def closed_port_url() -> str:
    """A URL on a localhost port that is guaranteed to refuse connections right now."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    return f"http://127.0.0.1:{port}"


def make_settings(
    prom: str | None = None,
    loki: str | None = None,
    demo: bool = False,
    drill_file: Path | None = None,
) -> Settings:
    return Settings(
        prometheus=Upstream("prometheus", prom, None if prom else "PROMETHEUS_URL is not set"),
        loki=Upstream("loki", loki, None if loki else "LOKI_URL is not set"),
        demo_mode=demo,
        drill_results_file=drill_file or Path("does-not-exist.json"),
        slo_config_file=SLO_FILE,
        cors_origins=("http://localhost:5173",),
        timeout_seconds=0.5,
    )


@pytest.fixture(scope="module")
def unreachable_client() -> TestClient:
    url = closed_port_url()
    with TestClient(create_app(make_settings(prom=url, loki=url))) as client:
        yield client


@pytest.fixture(scope="module")
def demo_client() -> TestClient:
    with TestClient(create_app(make_settings(demo=True))) as client:
        yield client


# ---------- query validation ----------

@pytest.mark.parametrize("value", ["orders-api", "a", "svc-1", "x" * 63])
def test_clean_service_accepts_dns_labels(value: str) -> None:
    assert clean_service(value) == value


@pytest.mark.parametrize("value", ['orders"}', "Orders", "a b", "-lead", "x" * 64, "svc}|{", "a;drop"])
def test_clean_service_rejects_injection_and_bad_names(value: str) -> None:
    with pytest.raises(InvalidParameter):
        clean_service(value)


def test_clean_text_rejects_control_chars_and_long_input() -> None:
    with pytest.raises(InvalidParameter):
        clean_text("bad\x00text")
    with pytest.raises(InvalidParameter):
        clean_text("y" * 201)
    assert clean_text("   ") is None
    assert clean_text("  timeout  ") == "timeout"


def test_logql_string_escapes_quotes_and_backslashes() -> None:
    assert logql_string('a"b\\c') == 'a\\"b\\\\c'


@pytest.mark.parametrize(
    "path",
    [
        "/api/metrics?range=2y",
        "/api/metrics?range=1h;drop",
        "/api/logs?service=Bad%22Name",
        "/api/logs?level=trace",
        "/api/logs?q=" + "z" * 201,
    ],
)
def test_invalid_query_params_return_422(unreachable_client: TestClient, path: str) -> None:
    assert unreachable_client.get(path).status_code == 422


def test_logs_service_validation_happens_before_upstream(unreachable_client: TestClient) -> None:
    resp = unreachable_client.get("/api/logs", params={"service": 'x"}'})
    assert resp.status_code == 422


# ---------- not_connected behaviour ----------

@pytest.mark.parametrize("path", ["/api/overview", "/api/metrics?range=1h", "/api/alerts", "/api/slo"])
def test_unreachable_prometheus_reports_not_connected(unreachable_client: TestClient, path: str) -> None:
    body = unreachable_client.get(path).json()
    assert body["status"] == "not_connected"
    assert body["source"] == "prometheus"
    assert body["data"] is None
    assert "unreachable" in body["reason"]
    assert "source" in body and body["source"] != "demo"


def test_unreachable_loki_reports_not_connected(unreachable_client: TestClient) -> None:
    body = unreachable_client.get("/api/logs", params={"service": "orders-api"}).json()
    assert body["status"] == "not_connected"
    assert body["source"] == "loki"
    assert "unreachable" in body["reason"]


def test_unset_urls_report_not_connected_with_reason() -> None:
    with TestClient(create_app(make_settings())) as client:
        body = client.get("/api/overview").json()
        assert body == {
            "status": "not_connected",
            "source": "prometheus",
            "reason": "PROMETHEUS_URL is not set",
            "data": None,
        }


def test_health_reports_both_upstreams_not_connected(unreachable_client: TestClient) -> None:
    body = unreachable_client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["demo_mode"] is False
    assert body["prometheus"]["status"] == "not_connected"
    assert body["loki"]["status"] == "not_connected"


def test_invalid_url_scheme_is_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PROMETHEUS_URL", "ftp://example.invalid")
    monkeypatch.delenv("LOKI_URL", raising=False)
    settings = load_settings()
    assert settings.prometheus.url is None
    assert settings.prometheus.problem == "PROMETHEUS_URL must be an absolute http(s) URL"


# ---------- demo flag ----------

def test_demo_mode_is_off_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DEMO_MODE", raising=False)
    assert load_settings().demo_mode is False


@pytest.mark.parametrize("path", ["/api/overview", "/api/metrics?range=6h", "/api/alerts", "/api/slo", "/api/logs", "/api/drills"])
def test_demo_responses_are_tagged_demo(demo_client: TestClient, path: str) -> None:
    body = demo_client.get(path).json()
    assert body["source"] == "demo"
    assert body["status"] == "ok"


def test_demo_health_exposes_flag(demo_client: TestClient) -> None:
    assert demo_client.get("/api/health").json()["demo_mode"] is True


def test_live_responses_are_never_tagged_demo(unreachable_client: TestClient) -> None:
    for path in ["/api/overview", "/api/slo", "/api/alerts"]:
        assert unreachable_client.get(path).json()["source"] != "demo"


# ---------- read-only surface ----------

def test_no_write_routes_exist() -> None:
    app = create_app(make_settings())
    for route in app.routes:
        if isinstance(route, APIRoute):
            assert route.methods <= {"GET"}, f"{route.path} exposes {route.methods}"


def test_api_routes_reject_writes(unreachable_client: TestClient) -> None:
    for method in ("post", "put", "patch", "delete"):
        resp = getattr(unreachable_client, method)("/api/drills")
        assert resp.status_code == 405


def test_no_drill_trigger_route() -> None:
    app = create_app(make_settings())
    paths = {r.path for r in app.routes if isinstance(r, APIRoute)}
    assert "/api/drills" in paths
    assert not [p for p in paths if "run" in p or "trigger" in p or "execute" in p]


# ---------- drills ----------

def test_drills_reports_none_recorded_when_file_missing(tmp_path: Path) -> None:
    settings = make_settings(drill_file=tmp_path / "results.json")
    with TestClient(create_app(settings)) as client:
        data = client.get("/api/drills").json()["data"]
    assert data["recorded"] is False
    assert data["drills"] == []
    assert "No drill result file" in data["reason"]


def test_drills_computes_mttr_only_from_recorded_timestamps(tmp_path: Path) -> None:
    record = {
        "drill": "orders-api outage",
        "outage_started_at": "2026-01-01T10:00:00Z",
        "alert_firing_at": "2026-01-01T10:01:15Z",
        "auto_sync_restored_at": "2026-01-01T10:03:20Z",
        "ready_replicas_at": "2026-01-01T10:04:20Z",
        "alert_cleared_at": "2026-01-01T10:05:30Z",
        "result": "passed",
        "ready_replicas": 3,
        "error": None,
    }
    path = tmp_path / "results.json"
    path.write_text(json.dumps([record, {"bogus": True}]), encoding="utf-8")
    with TestClient(create_app(make_settings(drill_file=path))) as client:
        data = client.get("/api/drills").json()["data"]
    assert data["recorded"] is True
    assert data["invalid_records"] == 1
    drill = data["drills"][0]
    assert drill["detection_seconds"] == 75.0
    assert drill["mttr_seconds"] == 330.0


def test_drills_without_clear_timestamp_has_no_mttr(tmp_path: Path) -> None:
    path = tmp_path / "results.json"
    path.write_text(json.dumps({"outage_started_at": "2026-01-01T10:00:00Z", "result": "incomplete"}), encoding="utf-8")
    with TestClient(create_app(make_settings(drill_file=path))) as client:
        drill = client.get("/api/drills").json()["data"]["drills"][0]
    assert drill["mttr_seconds"] is None
    assert drill["detection_seconds"] is None


# ---------- live shaping with a fake Prometheus (no invented values) ----------

class FakeProm:
    def __init__(self, values: dict[str, list[dict]]) -> None:
        self.values = values

    def instant(self, expr: str) -> list[dict]:
        for key, result in self.values.items():
            if key in expr:
                return result
        return []

    def alerts(self) -> list[dict]:
        return []

    def range(self, expr: str, start: float, end: float, step: int) -> list[dict]:
        return []


def _vec(value: str) -> list[dict]:
    return [{"metric": {}, "value": [1700000000, value]}]


def test_error_ratio_is_none_without_traffic() -> None:
    fake = FakeProm({"orders_http_requests_total": [], "up{": _vec("3")})
    body = live.overview(fake, SLO_FILE)  # type: ignore[arg-type]
    assert body["kpis"]["error_ratio"] is None
    assert body["kpis"]["availability_1h"] is None
    assert body["service"]["health"] == "up"


def test_no_up_series_is_no_data_not_zero() -> None:
    fake = FakeProm({})
    body = live.overview(fake, SLO_FILE)  # type: ignore[arg-type]
    assert body["service"]["health"] == "no_data"
    assert body["service"]["up_targets"] is None


def test_availability_uses_recorded_counts() -> None:
    fake = FakeProm(
        {
            "increase(orders_http_requests_total[1h])": _vec("1000"),
            'status=~"5.."}[1h])': _vec("5"),
        }
    )
    body = live.overview(fake, SLO_FILE)  # type: ignore[arg-type]
    assert body["kpis"]["availability_1h"] == pytest.approx(0.995)


# ---------- live path against a local fake Prometheus/Loki (real HTTP, real client) ----------

import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit


class _FakeUpstreams(BaseHTTPRequestHandler):
    seen: list[str] = []

    def log_message(self, *args, **kwargs) -> None:  # silence test output
        return

    def _send(self, status: int, body: dict | str) -> None:
        payload = (json.dumps(body) if isinstance(body, dict) else body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json" if isinstance(body, dict) else "text/plain")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self) -> None:  # noqa: N802
        _FakeUpstreams.seen.append(self.path)
        url = urlsplit(self.path)
        q = parse_qs(url.query)
        if url.path == "/-/ready" or url.path == "/ready":
            return self._send(200, "ready")
        if url.path == "/api/v1/query":
            expr = q.get("query", [""])[0]
            if expr.startswith("sum(up{"):
                return self._send(200, {"status": "success", "data": {"resultType": "vector", "result": [{"metric": {}, "value": [1, "3"]}]}})
            if "orders_http_requests_total" in expr and "5.." not in expr and "increase" not in expr and "rate" in expr:
                return self._send(200, {"status": "success", "data": {"resultType": "vector", "result": [{"metric": {}, "value": [1, "42.5"]}]}})
            return self._send(200, {"status": "success", "data": {"resultType": "vector", "result": []}})
        if url.path == "/api/v1/query_range":
            return self._send(200, {"status": "success", "data": {"resultType": "matrix", "result": []}})
        if url.path == "/api/v1/alerts":
            return self._send(
                200,
                {
                    "status": "success",
                    "data": {
                        "alerts": [
                            {
                                "labels": {"alertname": "OrdersApiDown", "severity": "critical"},
                                "annotations": {"summary": "orders-api has no healthy scrape targets"},
                                "state": "firing",
                                "activeAt": "2026-01-01T10:00:00Z",
                            },
                            {"labels": {"alertname": "KubeNodeNotReady"}, "state": "firing", "annotations": {}},
                        ]
                    },
                },
            )
        if url.path == "/loki/api/v1/query_range":
            return self._send(
                200,
                {
                    "status": "success",
                    "data": {
                        "resultType": "streams",
                        "result": [
                            {
                                "stream": {"namespace": "orders", "app": "orders-api"},
                                "values": [
                                    ["1767261600000000000", 'level=error msg="db connection reset" route=/orders'],
                                    ["1767261500000000000", '{"level":"info","msg":"ok"}'],
                                ],
                            }
                        ],
                    },
                },
            )
        return self._send(404, {"status": "error", "error": "not found"})


@pytest.fixture(scope="module")
def fake_upstreams():
    server = ThreadingHTTPServer(("127.0.0.1", 0), _FakeUpstreams)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    with TestClient(create_app(make_settings(prom=base, loki=base))) as client:
        yield client
    server.shutdown()


def test_live_overview_from_upstream(fake_upstreams: TestClient) -> None:
    body = fake_upstreams.get("/api/overview").json()
    assert body["status"] == "ok"
    assert body["source"] == "prometheus"
    assert body["data"]["service"]["health"] == "up"
    assert body["data"]["kpis"]["request_rate_rps"] == 42.5
    # No traffic-derived ratios are invented when the query returns no data.
    assert body["data"]["kpis"]["error_ratio"] is None
    assert [a["name"] for a in body["data"]["active_alerts"]] == ["OrdersApiDown"]


def test_live_alerts_exclude_non_orders_alerts(fake_upstreams: TestClient) -> None:
    body = fake_upstreams.get("/api/alerts").json()
    assert body["status"] == "ok"
    assert [a["name"] for a in body["data"]["active"]] == ["OrdersApiDown"]


def test_live_logs_parse_level_and_use_escaped_query(fake_upstreams: TestClient) -> None:
    body = fake_upstreams.get("/api/logs", params={"service": "orders-api", "level": "error", "q": 'reset "x"'}).json()
    assert body["status"] == "ok"
    assert body["source"] == "loki"
    entries = body["data"]["entries"]
    assert entries[0]["level"] == "error"
    assert entries[0]["service"] == "orders-api"
    assert '|= "reset \\"x\\""' in body["data"]["query"]
    assert 'app="orders-api"' in body["data"]["query"]


def test_live_health_reports_connected(fake_upstreams: TestClient) -> None:
    body = fake_upstreams.get("/api/health").json()
    assert body["prometheus"]["status"] == "ok"
    assert body["loki"]["status"] == "ok"


def test_only_get_requests_reach_upstreams(fake_upstreams: TestClient) -> None:
    fake_upstreams.get("/api/overview")
    assert _FakeUpstreams.seen, "expected upstream requests"
    assert all(p.startswith(("/api/v1/", "/-/", "/ready", "/loki/api/v1/")) for p in _FakeUpstreams.seen)
