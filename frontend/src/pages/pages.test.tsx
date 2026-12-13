import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { AppRoutes } from "../App";
import { HEALTH_DEMO, HEALTH_LIVE, json, mockFetch } from "../test/helpers";
import { latestMttr } from "./Incidents";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

const UNREACHABLE_HEALTH = () => {
  throw new TypeError("Failed to fetch");
};

describe("layout connection and demo banners", () => {
  it("shows NOT CONNECTED in the header when the backend cannot be reached", async () => {
    mockFetch((path) => {
      if (path === "/api/health") return UNREACHABLE_HEALTH();
      return json({ status: "not_connected", source: "prometheus", reason: "backend unreachable", data: null });
    });
    renderAt("/");
    await waitFor(() => expect(screen.getAllByText("NOT CONNECTED").length).toBeGreaterThan(0));
    expect(screen.queryByText("DEMO DATA")).not.toBeInTheDocument();
  });

  it("shows the DEMO DATA banner when the backend reports demo_mode", async () => {
    mockFetch((path) => {
      if (path === "/api/health") return json(HEALTH_DEMO);
      return json({ status: "ok", source: "demo", data: { range: "1h", step_seconds: 15, generated_at: null, series: { rps: [], error_ratio: [], p95_ms: [], replicas_available: [] } } });
    });
    renderAt("/metrics");
    await waitFor(() => expect(screen.getAllByText("DEMO DATA").length).toBeGreaterThan(0));
  });

  it("shows LIVE and no demo banner when prometheus is connected", async () => {
    mockFetch((path) => {
      if (path === "/api/health") return json(HEALTH_LIVE);
      return json({ status: "not_connected", source: "prometheus", reason: "PROMETHEUS_URL is not set", data: null });
    });
    renderAt("/");
    await waitFor(() => expect(screen.getByText("LIVE")).toBeInTheDocument());
    expect(screen.queryByText("DEMO DATA")).not.toBeInTheDocument();
  });
});

describe("Overview page states", () => {
  it("shows a loading skeleton before data arrives", async () => {
    mockFetch((path) => {
      if (path === "/api/health") return json(HEALTH_LIVE);
      return new Promise(() => {});
    });
    renderAt("/");
    expect(await screen.findByRole("status", { name: "Loading" })).toBeInTheDocument();
  });

  it("shows NOT CONNECTED with the upstream reason and no invented KPIs", async () => {
    mockFetch((path) => {
      if (path === "/api/health") return json(HEALTH_LIVE);
      return json({ status: "not_connected", source: "prometheus", reason: "prometheus unreachable (ConnectError)", data: null });
    });
    renderAt("/");
    expect(await screen.findByText(/prometheus unreachable \(ConnectError\)/)).toBeInTheDocument();
    expect(screen.queryByText("Request rate")).not.toBeInTheDocument();
  });

  it("shows an error state on a backend error", async () => {
    mockFetch((path) => {
      if (path === "/api/health") return json(HEALTH_LIVE);
      return json({ status: "error", source: "prometheus", reason: "prometheus query failed", data: null });
    });
    renderAt("/");
    expect(await screen.findByText("prometheus query failed")).toBeInTheDocument();
  });
});

describe("Metrics time-range switching", () => {
  it("requests 1h by default, then refetches with the chosen range", async () => {
    const fetchMock = mockFetch((path) => {
      if (path === "/api/health") return json(HEALTH_LIVE);
      const range = new URL(path, "http://x").searchParams.get("range");
      return json({
        status: "ok",
        source: "prometheus",
        data: { range, step_seconds: 15, generated_at: null, series: { rps: [], error_ratio: [], p95_ms: [], replicas_available: [] } },
      });
    });
    renderAt("/metrics");

    expect(await screen.findByText("No samples in the last 1h")).toBeInTheDocument();
    const firstCalls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(firstCalls.some((u) => u.endsWith("/api/metrics?range=1h"))).toBe(true);

    await userEvent.click(screen.getByRole("button", { name: "6h" }));

    expect(await screen.findByText("No samples in the last 6h")).toBeInTheDocument();
    const calls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(calls.some((u) => u.endsWith("/api/metrics?range=6h"))).toBe(true);
    expect(screen.getByRole("button", { name: "6h" })).toHaveAttribute("aria-pressed", "true");
  });

  it("falls back to 1h for an unknown range in the URL", async () => {
    const fetchMock = mockFetch((path) => {
      if (path === "/api/health") return json(HEALTH_LIVE);
      return json({ status: "not_connected", source: "prometheus", reason: "PROMETHEUS_URL is not set", data: null });
    });
    renderAt("/metrics?range=99y");
    await screen.findByText(/PROMETHEUS_URL is not set/);
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith("range=1h"))).toBe(true);
  });
});

describe("Logs page", () => {
  it("shows an empty state when no lines match", async () => {
    mockFetch((path) => {
      if (path === "/api/health") return json(HEALTH_LIVE);
      return json({ status: "ok", source: "loki", data: { query: "{}", window: "1h", limit: 200, generated_at: null, entries: [] } });
    });
    renderAt("/logs");
    expect(await screen.findByText("No log lines matched")).toBeInTheDocument();
  });

  it("sends the level filter to the backend", async () => {
    const fetchMock = mockFetch((path) => {
      if (path === "/api/health") return json(HEALTH_LIVE);
      return json({ status: "ok", source: "loki", data: { query: "", window: "1h", limit: 200, generated_at: null, entries: [] } });
    });
    renderAt("/logs");
    await screen.findByText("No log lines matched");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Level" }), "error");
    await waitFor(() =>
      expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/api/logs?level=error"))).toBe(true),
    );
  });

  it("shows a validation error and sends nothing for an invalid service", async () => {
    const fetchMock = mockFetch((path) => {
      if (path === "/api/health") return json(HEALTH_LIVE);
      return json({ status: "ok", source: "loki", data: { query: "", window: "1h", limit: 200, generated_at: null, entries: [] } });
    });
    renderAt("/logs");
    await screen.findByText("No log lines matched");
    const before = fetchMock.mock.calls.length;
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Service" }), "all");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search text" }), { target: { value: "x".repeat(201) } });
    await waitFor(() => expect(screen.getByText(/at most 200 characters/)).toBeInTheDocument());
    expect(fetchMock.mock.calls.length).toBe(before);
  });
});

describe("Alerts page", () => {
  it("shows an empty state when nothing is firing", async () => {
    mockFetch((path) => {
      if (path === "/api/health") return json(HEALTH_LIVE);
      return json({ status: "ok", source: "prometheus", data: { generated_at: null, history_window: "24h", active: [], history: [] } });
    });
    renderAt("/alerts");
    expect(await screen.findByText("Nothing is firing or pending for OrdersApi* right now.")).toBeInTheDocument();
    expect(screen.getByText("No firing history in this window")).toBeInTheDocument();
  });
});

describe("Incidents and failure drill", () => {
  it("says MTTR is not recorded when no drill exists", async () => {
    mockFetch((path) => {
      if (path === "/api/health") return json(HEALTH_LIVE);
      return json({
        status: "ok",
        source: "drill_file",
        data: { recorded: false, reason: "No drill result file found at results.json.", drills: [], invalid_records: 0 },
      });
    });
    renderAt("/incidents");
    expect(await screen.findByText("No drill recorded, so no MTTR")).toBeInTheDocument();
  });

  it("shows the failure drill empty state with the recording instructions", async () => {
    mockFetch((path) => {
      if (path === "/api/health") return json(HEALTH_LIVE);
      return json({ status: "ok", source: "drill_file", data: { recorded: false, reason: "none", drills: [], invalid_records: 0 } });
    });
    renderAt("/failure-drill");
    expect(await screen.findByText("No drill result recorded")).toBeInTheDocument();
    expect(screen.getAllByText(/scripts\/outage-drill\.ps1/).length).toBeGreaterThan(0);
  });

  it("takes MTTR only from a drill that has both outage start and clear recorded", () => {
    const base = {
      drill: "x",
      outage_started_at: "t0",
      alert_firing_at: null,
      auto_sync_restored_at: null,
      ready_replicas_at: null,
      alert_cleared_at: null,
      result: "incomplete" as const,
      ready_replicas: null,
      error: null,
      recorded_at: null,
      detection_seconds: null,
      mttr_seconds: null,
    };
    expect(latestMttr([base])).toBeUndefined();
    expect(latestMttr([base, { ...base, mttr_seconds: 330 }])?.mttr_seconds).toBe(330);
  });
});
