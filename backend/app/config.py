"""Runtime settings, read from environment variables.

Nothing here is secret. URLs are read from PROMETHEUS_URL and LOKI_URL. Demo data
is off unless DEMO_MODE is explicitly set to a truthy value.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DRILL_RESULTS_FILE = REPO_ROOT / "drills" / "results.json"
DEFAULT_SLO_CONFIG_FILE = REPO_ROOT / "slo" / "orders-api.json"
DEFAULT_CORS_ORIGINS = ("http://localhost:5173", "http://127.0.0.1:5173")
TRUTHY = {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Upstream:
    name: str
    url: str | None
    # Set when url is None: a human-readable reason (never includes credentials).
    problem: str | None


@dataclass(frozen=True)
class Settings:
    prometheus: Upstream
    loki: Upstream
    demo_mode: bool
    drill_results_file: Path
    slo_config_file: Path
    cors_origins: tuple[str, ...]
    timeout_seconds: float = 3.0


def _upstream(name: str, env_var: str) -> Upstream:
    raw = os.environ.get(env_var, "").strip().rstrip("/")
    if not raw:
        return Upstream(name=name, url=None, problem=f"{env_var} is not set")
    parts = urlsplit(raw)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return Upstream(name=name, url=None, problem=f"{env_var} must be an absolute http(s) URL")
    # Keep the URL as configured, but never echo userinfo back in messages.
    return Upstream(name=name, url=raw, problem=None)


def load_settings() -> Settings:
    origins_raw = os.environ.get("CORS_ORIGINS", "")
    origins = tuple(o.strip() for o in origins_raw.split(",") if o.strip()) or DEFAULT_CORS_ORIGINS
    drill_path = os.environ.get("DRILL_RESULTS_FILE", "").strip()
    slo_path = os.environ.get("SLO_CONFIG_FILE", "").strip()
    return Settings(
        prometheus=_upstream("prometheus", "PROMETHEUS_URL"),
        loki=_upstream("loki", "LOKI_URL"),
        demo_mode=os.environ.get("DEMO_MODE", "").strip().lower() in TRUTHY,
        drill_results_file=Path(drill_path) if drill_path else DEFAULT_DRILL_RESULTS_FILE,
        slo_config_file=Path(slo_path) if slo_path else DEFAULT_SLO_CONFIG_FILE,
        cors_origins=origins,
    )
