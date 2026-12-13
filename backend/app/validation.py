"""Validation and sanitising for query parameters that end up in PromQL/LogQL."""

from __future__ import annotations

import re
from typing import Literal

RangeName = Literal["15m", "1h", "6h", "24h", "7d"]
LogLevel = Literal["debug", "info", "warn", "error"]

RANGE_SECONDS: dict[str, int] = {
    "15m": 15 * 60,
    "1h": 60 * 60,
    "6h": 6 * 60 * 60,
    "24h": 24 * 60 * 60,
    "7d": 7 * 24 * 60 * 60,
}

# DNS-label style service names only. Prevents label-matcher injection.
SERVICE_PATTERN = r"^[a-z0-9][a-z0-9-]{0,62}$"
SERVICE_RE = re.compile(SERVICE_PATTERN)
CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")
MAX_QUERY_TEXT = 200


class InvalidParameter(ValueError):
    """Raised for a query parameter that fails validation (mapped to HTTP 422)."""


def clean_service(value: str | None) -> str | None:
    if value is None or value == "":
        return None
    if not SERVICE_RE.fullmatch(value):
        raise InvalidParameter("service must be 1-63 chars of lowercase letters, digits or '-'")
    return value


def clean_text(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    if not value:
        return None
    if len(value) > MAX_QUERY_TEXT:
        raise InvalidParameter(f"q must be at most {MAX_QUERY_TEXT} characters")
    if CONTROL_CHARS_RE.search(value):
        raise InvalidParameter("q must not contain control characters")
    return value


def logql_string(value: str) -> str:
    """Escape a value for use inside a double-quoted LogQL string literal."""
    return value.replace("\\", "\\\\").replace('"', '\\"')
