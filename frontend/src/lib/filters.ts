import type { AlertItem } from "../api/types";

export const SERVICE_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const MAX_QUERY_TEXT = 200;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

export const LOG_LEVELS = ["all", "debug", "info", "warn", "error"] as const;
export type LogLevelFilter = (typeof LOG_LEVELS)[number];

export const SEVERITIES = ["all", "critical", "warning"] as const;
export type SeverityFilter = (typeof SEVERITIES)[number];

export const ALERT_STATES = ["all", "firing", "pending"] as const;
export type AlertStateFilter = (typeof ALERT_STATES)[number];

export interface LogFilters {
  service: string;
  level: LogLevelFilter;
  q: string;
}

export type LogsPathResult = { ok: true; path: string } | { ok: false; error: string };

/**
 * Builds GET /api/logs?... from UI filter state. Mirrors the backend validation so
 * obviously bad input is rejected before a request is sent. The backend still validates.
 */
export function buildLogsPath(filters: LogFilters): LogsPathResult {
  const params = new URLSearchParams();

  const service = filters.service.trim();
  if (service && service !== "all") {
    if (!SERVICE_RE.test(service)) {
      return { ok: false, error: "Service must be lowercase letters, digits or '-' (max 63 chars)." };
    }
    params.set("service", service);
  }

  if (filters.level !== "all") {
    if (!(LOG_LEVELS as readonly string[]).includes(filters.level)) {
      return { ok: false, error: "Unknown log level." };
    }
    params.set("level", filters.level);
  }

  const q = filters.q.trim();
  if (q) {
    if (q.length > MAX_QUERY_TEXT) {
      return { ok: false, error: `Search text must be at most ${MAX_QUERY_TEXT} characters.` };
    }
    if (CONTROL_CHARS_RE.test(q)) {
      return { ok: false, error: "Search text must not contain control characters." };
    }
    params.set("q", q);
  }

  const qs = params.toString();
  return { ok: true, path: qs ? `/api/logs?${qs}` : "/api/logs" };
}

export function filterAlerts(
  items: AlertItem[],
  filters: { severity: SeverityFilter; state: AlertStateFilter },
): AlertItem[] {
  return items.filter((a) => {
    if (filters.severity !== "all" && a.severity !== filters.severity) return false;
    if (filters.state !== "all" && a.state !== filters.state) return false;
    return true;
  });
}

export function rangeToPath(range: string): string {
  return `/api/metrics?range=${encodeURIComponent(range)}`;
}
