"""Read-only API for the SRE dashboard. GET routes only, no write or drill-trigger endpoints.

Response envelope:
  {"status": "ok" | "not_connected" | "error", "source": "...", "data": ..., "reason": ...}

- "not_connected": a configured upstream (Prometheus/Loki) could not be reached,
  or its URL is not configured. The reason is included. No fallback data is returned.
- "source": "demo" appears only when DEMO_MODE is enabled.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware

from . import demo, drills, live
from .clients import LokiClient, NotConnected, PrometheusClient, UpstreamError
from .config import Settings, Upstream, load_settings
from .validation import InvalidParameter, clean_service, clean_text

PROM = "prometheus"
LOKI = "loki"


class AppState:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.prom: PrometheusClient | None = (
            PrometheusClient(settings.prometheus.url, settings.timeout_seconds) if settings.prometheus.url else None
        )
        self.loki: LokiClient | None = (
            LokiClient(settings.loki.url, settings.timeout_seconds) if settings.loki.url else None
        )

    def close(self) -> None:
        for client in (self.prom, self.loki):
            if client is not None:
                client.close()


def _not_connected(source: str, reason: str) -> dict[str, Any]:
    return {"status": "not_connected", "source": source, "reason": reason, "data": None}


def _error(source: str, reason: str) -> dict[str, Any]:
    return {"status": "error", "source": source, "reason": reason, "data": None}


def _ok(source: str, data: Any) -> dict[str, Any]:
    return {"status": "ok", "source": source, "data": data}


def _run_live(
    upstream: Upstream,
    source: str,
    client: Any,
    produce: Callable[[Any], Any],
) -> dict[str, Any]:
    if client is None:
        return _not_connected(source, upstream.problem or f"{source} is not configured")
    try:
        return _ok(source, produce(client))
    except NotConnected as exc:
        return _not_connected(source, str(exc))
    except UpstreamError as exc:
        return _error(source, str(exc))


def _probe(upstream: Upstream, client: Any, ready: Callable[[], None] | None) -> dict[str, str | None]:
    if client is None or ready is None:
        return {"status": "not_connected", "reason": upstream.problem}
    try:
        ready()
    except NotConnected as exc:
        return {"status": "not_connected", "reason": str(exc)}
    except UpstreamError as exc:
        return {"status": "error", "reason": str(exc)}
    return {"status": "ok", "reason": None}


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    state = AppState(settings)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        try:
            yield
        finally:
            state.close()

    app = FastAPI(
        title="SRE Dashboard API",
        version="0.1.0",
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
        redoc_url=None,
        lifespan=lifespan,
    )
    app.state.ctx = state
    app.add_middleware(CORSMiddleware, allow_origins=list(settings.cors_origins), allow_methods=["GET"], allow_headers=["*"])

    def ctx(request: Request) -> AppState:
        return request.app.state.ctx

    @app.get("/api/health")
    def health(request: Request) -> dict[str, Any]:
        c = ctx(request)
        s = c.settings
        return {
            "status": "ok",
            "source": "backend",
            "demo_mode": s.demo_mode,
            "prometheus": _probe(s.prometheus, c.prom, c.prom.ready if c.prom else None),
            "loki": _probe(s.loki, c.loki, c.loki.ready if c.loki else None),
        }

    @app.get("/api/overview")
    def overview(request: Request) -> dict[str, Any]:
        c = ctx(request)
        if c.settings.demo_mode:
            return demo.overview()
        return _run_live(c.settings.prometheus, PROM, c.prom, lambda p: live.overview(p, c.settings.slo_config_file))

    @app.get("/api/metrics")
    def metrics(
        request: Request,
        range_: Literal["15m", "1h", "6h", "24h", "7d"] = Query("1h", alias="range"),
    ) -> dict[str, Any]:
        c = ctx(request)
        if c.settings.demo_mode:
            return demo.metrics(range_)
        return _run_live(c.settings.prometheus, PROM, c.prom, lambda p: live.metrics(p, range_))

    @app.get("/api/alerts")
    def alerts(request: Request) -> dict[str, Any]:
        c = ctx(request)
        if c.settings.demo_mode:
            return demo.alerts()
        return _run_live(c.settings.prometheus, PROM, c.prom, live.alerts)

    @app.get("/api/slo")
    def slo(request: Request) -> dict[str, Any]:
        c = ctx(request)
        if c.settings.demo_mode:
            return demo.slo()
        return _run_live(c.settings.prometheus, PROM, c.prom, lambda p: live.slo_payload(p, c.settings.slo_config_file))

    @app.get("/api/logs")
    def logs(
        request: Request,
        service: str | None = Query(None, max_length=63),
        level: Literal["debug", "info", "warn", "error"] | None = None,
        q: str | None = Query(None, max_length=200),
    ) -> dict[str, Any]:
        c = ctx(request)
        try:
            svc = clean_service(service)
            text = clean_text(q)
        except InvalidParameter as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        if c.settings.demo_mode:
            return demo.logs(svc, level, text)
        return _run_live(c.settings.loki, LOKI, c.loki, lambda l: live.logs(l, svc, level, text))

    @app.get("/api/drills")
    def drill_results(request: Request) -> dict[str, Any]:
        c = ctx(request)
        if c.settings.demo_mode:
            return demo.drills()
        return _ok("drill_file", drills.read_drills(c.settings.drill_results_file))

    return app


app = create_app()
