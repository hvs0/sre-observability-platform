import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "probe"))

from slo_probe import ProbeResult, percentile, probe_once, summarize  # noqa: E402

SLO_CONFIG = {
    "service": "test",
    "target_url": "",
    "slos": [
        {"name": "availability", "objective": 0.99},
        {"name": "latency_p95_ms", "threshold_ms": 300},
    ],
    "probe": {"interval_seconds": 15, "timeout_seconds": 2},
}


class _Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/ok":
            self.send_response(200)
        else:
            self.send_response(500)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"status":"x"}')

    def log_message(self, *args):
        pass


@pytest.fixture(scope="module")
def base_url():
    server = HTTPServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    server.server_close()


def test_probe_200_is_ok(base_url):
    r = probe_once(base_url + "/ok")
    assert r.ok is True
    assert r.status == 200
    assert r.latency_ms >= 0


def test_probe_500_is_not_ok(base_url):
    r = probe_once(base_url + "/bad")
    assert r.ok is False
    assert r.status == 500
    assert r.error == "HTTP 500"


def test_probe_connection_refused_is_not_ok():
    # Port 1 on localhost is closed in practice; the probe must report, not raise.
    r = probe_once("http://127.0.0.1:1/healthz", timeout=0.5)
    assert r.ok is False
    assert r.status is None
    assert r.error


def test_percentile_nearest_rank():
    values = [10.0, 20.0, 30.0, 40.0, 50.0]
    assert percentile(values, 95) == 50.0
    assert percentile(values, 50) == 30.0
    assert percentile([], 95) == 0.0


def test_summary_all_green():
    results = [ProbeResult(True, 200, 10.0) for _ in range(100)]
    s = summarize(results, SLO_CONFIG)
    assert s["availability"] == 1.0
    assert s["availability_met"] is True
    assert s["error_budget_remaining"] == 1.0
    assert s["latency_met"] is True


def test_summary_budget_burn():
    # 100 probes, 99% objective => 1 failure allowed. 2 failures => budget exhausted.
    results = [ProbeResult(True, 200, 10.0) for _ in range(98)]
    results += [ProbeResult(False, 500, 10.0) for _ in range(2)]
    s = summarize(results, SLO_CONFIG)
    assert s["availability"] == 0.98
    assert s["availability_met"] is False
    assert s["error_budget_remaining"] == 0.0


def test_summary_latency_breach():
    results = [ProbeResult(True, 200, 900.0) for _ in range(20)]
    s = summarize(results, SLO_CONFIG)
    assert s["latency_p95_ms"] == 900.0
    assert s["latency_met"] is False


def test_slo_file_is_valid_json():
    path = os.path.join(os.path.dirname(__file__), "..", "slo", "orders-api.json")
    with open(path, encoding="utf-8") as fh:
        cfg = json.load(fh)
    names = {s["name"] for s in cfg["slos"]}
    assert names == {"availability", "latency_p95_ms"}
