"""Tests for k8s/alert-rules.yaml.

- test_rules_file_defines_expected_alerts: static check of the real PrometheusRule file.
- test_promtool_unit_tests: runs orders-api-alerts_test.yaml with `promtool test rules`.
  The rules file is taken from k8s/alert-rules.yaml at test time (spec.groups), so the
  tests always run against the committed rules. promtool is used from PATH if present,
  otherwise from the pinned Docker image prom/prometheus (matches the cluster Prometheus v3.17.0).
"""

import os
import shutil
import subprocess
from pathlib import Path

import pytest

yaml = pytest.importorskip("yaml")

REPO = Path(__file__).resolve().parents[2]
RULES_FILE = REPO / "k8s" / "alert-rules.yaml"
TEST_FILE = Path(__file__).with_name("orders-api-alerts_test.yaml")
PROM_IMAGE = "prom/prometheus:v3.17.0"
DOCKER_BIN = Path("C:/Program Files/Docker/Docker/resources/bin")
DOCKER_FALLBACK = DOCKER_BIN / "docker.exe"

EXPECTED = {
    "OrdersApiDown": ("1m", "critical"),
    "OrdersApiReplicasLow": ("2m", "warning"),
    "OrdersApiHighErrorRate": ("3m", "critical"),
    "OrdersApiHighLatency": ("5m", "warning"),
}


def _load_groups():
    doc = yaml.safe_load(RULES_FILE.read_text(encoding="utf-8"))
    assert doc["kind"] == "PrometheusRule"
    return doc["spec"]["groups"]


def _alert_rules():
    return {r["alert"]: r for g in _load_groups() for r in g["rules"] if "alert" in r}


def test_rules_file_defines_expected_alerts():
    rules = _alert_rules()
    assert set(rules) == set(EXPECTED)
    for name, (for_duration, severity) in EXPECTED.items():
        assert rules[name]["for"] == for_duration, name
        assert rules[name]["labels"]["severity"] == severity, name


def test_error_rate_summary_uses_slo_objective_from_json():
    import json

    objective = next(
        s["objective"]
        for s in json.loads((REPO / "slo" / "orders-api.json").read_text(encoding="utf-8"))["slos"]
        if s["name"] == "availability"
    )
    summary = _alert_rules()["OrdersApiHighErrorRate"]["annotations"]["summary"]
    assert f"SLO: {round(objective * 100):d}% success" in summary


def _promtool_command(workdir: Path):
    if shutil.which("promtool"):
        return ["promtool", "test", "rules", "orders-api-alerts_test.yaml"]
    docker = shutil.which("docker") or (str(DOCKER_FALLBACK) if DOCKER_FALLBACK.exists() else None)
    if docker is None:
        return None
    return [
        docker, "run", "--rm",
        "-v", f"{workdir}:/work", "-w", "/work",
        "--entrypoint", "promtool", PROM_IMAGE,
        "test", "rules", "orders-api-alerts_test.yaml",
    ]


def test_promtool_unit_tests(tmp_path):
    cmd = _promtool_command(tmp_path)
    if cmd is None:
        pytest.skip("neither promtool nor docker is available")

    (tmp_path / "orders-api-rules.yaml").write_text(
        yaml.safe_dump({"groups": _load_groups()}, sort_keys=False), encoding="utf-8"
    )
    (tmp_path / TEST_FILE.name).write_text(TEST_FILE.read_text(encoding="utf-8"), encoding="utf-8")

    env = os.environ.copy()
    if DOCKER_BIN.exists():
        # Docker Desktop's credential helper lives next to docker.exe; pulls fail without it on PATH.
        env["PATH"] = str(DOCKER_BIN) + os.pathsep + env.get("PATH", "")
    result = subprocess.run(cmd, cwd=tmp_path, capture_output=True, text=True, timeout=600, env=env)
    output = (result.stdout + result.stderr).strip()
    assert result.returncode == 0, output
    assert "FAILED" not in output, output
