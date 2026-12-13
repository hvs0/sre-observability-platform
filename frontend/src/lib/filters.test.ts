import { describe, expect, it } from "vitest";
import type { AlertItem } from "../api/types";
import { buildLogsPath, filterAlerts, MAX_QUERY_TEXT, rangeToPath } from "./filters";

const alerts: AlertItem[] = [
  { name: "OrdersApiDown", severity: "critical", state: "firing", active_since: null, summary: null, runbook: null },
  { name: "OrdersApiReplicasLow", severity: "warning", state: "pending", active_since: null, summary: null, runbook: null },
  { name: "OrdersApiHighLatency", severity: "warning", state: "firing", active_since: null, summary: null, runbook: null },
];

describe("buildLogsPath", () => {
  it("omits every param when filters are at their defaults", () => {
    expect(buildLogsPath({ service: "all", level: "all", q: "" })).toEqual({ ok: true, path: "/api/logs" });
  });

  it("encodes service, level and text into the query string", () => {
    const r = buildLogsPath({ service: "orders-api", level: "error", q: "db reset & retry" });
    expect(r).toEqual({ ok: true, path: "/api/logs?service=orders-api&level=error&q=db+reset+%26+retry" });
  });

  it("rejects service names that could alter a label matcher", () => {
    const r = buildLogsPath({ service: 'orders"}', level: "all", q: "" });
    expect(r.ok).toBe(false);
  });

  it("rejects search text longer than the backend limit", () => {
    const r = buildLogsPath({ service: "all", level: "all", q: "x".repeat(MAX_QUERY_TEXT + 1) });
    expect(r.ok).toBe(false);
  });

  it("rejects control characters in search text", () => {
    const r = buildLogsPath({ service: "all", level: "all", q: "bad\u0001text" });
    expect(r.ok).toBe(false);
  });

  it("trims whitespace before deciding what to send", () => {
    expect(buildLogsPath({ service: "  ", level: "all", q: "   " })).toEqual({ ok: true, path: "/api/logs" });
  });
});

describe("filterAlerts", () => {
  it("returns everything when both filters are 'all'", () => {
    expect(filterAlerts(alerts, { severity: "all", state: "all" })).toHaveLength(3);
  });

  it("filters by severity", () => {
    const r = filterAlerts(alerts, { severity: "warning", state: "all" });
    expect(r.map((a) => a.name)).toEqual(["OrdersApiReplicasLow", "OrdersApiHighLatency"]);
  });

  it("filters by state", () => {
    const r = filterAlerts(alerts, { severity: "all", state: "pending" });
    expect(r.map((a) => a.name)).toEqual(["OrdersApiReplicasLow"]);
  });

  it("combines severity and state", () => {
    const r = filterAlerts(alerts, { severity: "warning", state: "firing" });
    expect(r.map((a) => a.name)).toEqual(["OrdersApiHighLatency"]);
  });
});

describe("rangeToPath", () => {
  it("builds the metrics path for a range", () => {
    expect(rangeToPath("6h")).toBe("/api/metrics?range=6h");
  });
});
