"""Read-only HTTP clients for the Prometheus and Loki query APIs.

Standard library only (urllib). Only GET requests are issued. Proxy environment
variables and redirects are ignored: these are internal monitoring endpoints.
Connection failures raise NotConnected; HTTP or payload problems raise UpstreamError.
"""

from __future__ import annotations

import json
import ssl
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

_SSL_CONTEXT: ssl.SSLContext | None = None


def _ssl_context() -> ssl.SSLContext:
    global _SSL_CONTEXT
    if _SSL_CONTEXT is None:
        _SSL_CONTEXT = ssl.create_default_context()
    return _SSL_CONTEXT


class NotConnected(Exception):
    """The upstream could not be reached (refused, DNS failure, timeout)."""


class UpstreamError(Exception):
    """The upstream was reached but returned an error or an unexpected payload."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        return None


class _JsonClient:
    def __init__(self, name: str, base_url: str, timeout: float) -> None:
        self.name = name
        self._base = base_url.rstrip("/")
        self._timeout = timeout
        self._opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            urllib.request.HTTPSHandler(context=_ssl_context()),
            _NoRedirect(),
        )

    def close(self) -> None:  # kept for lifespan symmetry; urllib holds no persistent connections
        return None

    def _get(self, path: str, params: dict[str, str] | None = None) -> bytes:
        url = self._base + path
        if params:
            url += "?" + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, method="GET", headers={"Accept": "application/json, text/plain, */*"})
        try:
            with self._opener.open(req, timeout=self._timeout) as resp:
                return resp.read()
        except urllib.error.HTTPError as exc:
            raise UpstreamError(f"{self.name} returned HTTP {exc.code}") from None
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            reason = getattr(exc, "reason", exc)
            raise NotConnected(f"{self.name} unreachable ({type(reason).__name__})") from None
        except OSError as exc:
            raise UpstreamError(f"{self.name} request failed ({type(exc).__name__})") from None

    def ping(self, path: str) -> None:
        self._get(path)

    def get_json(self, path: str, params: dict[str, str] | None = None) -> dict[str, Any]:
        raw = self._get(path, params)
        try:
            body = json.loads(raw)
        except ValueError as exc:
            raise UpstreamError(f"{self.name} returned a non-JSON response") from exc
        if not isinstance(body, dict):
            raise UpstreamError(f"{self.name} returned an unexpected payload")
        return body


class PrometheusClient(_JsonClient):
    def __init__(self, base_url: str, timeout: float) -> None:
        super().__init__("prometheus", base_url, timeout)

    def ready(self) -> None:
        self.ping("/-/ready")

    def _api(self, path: str, params: dict[str, str] | None = None) -> dict[str, Any]:
        body = self.get_json(path, params)
        if body.get("status") != "success":
            raise UpstreamError("prometheus query failed")
        data = body.get("data")
        if not isinstance(data, dict):
            raise UpstreamError("prometheus returned an unexpected payload")
        return data

    def instant(self, expr: str) -> list[dict[str, Any]]:
        data = self._api("/api/v1/query", {"query": expr})
        return list(data.get("result", []))

    def range(self, expr: str, start: float, end: float, step: int) -> list[dict[str, Any]]:
        data = self._api(
            "/api/v1/query_range",
            {"query": expr, "start": f"{start:.3f}", "end": f"{end:.3f}", "step": str(step)},
        )
        return list(data.get("result", []))

    def alerts(self) -> list[dict[str, Any]]:
        data = self._api("/api/v1/alerts")
        return list(data.get("alerts", []))


class LokiClient(_JsonClient):
    def __init__(self, base_url: str, timeout: float) -> None:
        super().__init__("loki", base_url, timeout)

    def ready(self) -> None:
        self.ping("/ready")

    def query_range(self, logql: str, start_ns: int, end_ns: int, limit: int) -> list[dict[str, Any]]:
        body = self.get_json(
            "/loki/api/v1/query_range",
            {
                "query": logql,
                "start": str(start_ns),
                "end": str(end_ns),
                "limit": str(limit),
                "direction": "backward",
            },
        )
        if body.get("status") not in (None, "success"):
            raise UpstreamError("loki query failed")
        data = body.get("data")
        if not isinstance(data, dict):
            raise UpstreamError("loki returned an unexpected payload")
        return list(data.get("result", []))
