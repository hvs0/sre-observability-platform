import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DataBoundary, DemoBanner, EmptyState, ErrorState, LoadingState, NotConnectedState } from "./StateViews";
import type { ViewState } from "../api/client";

describe("state views", () => {
  it("shows a loading skeleton with an accessible status", () => {
    render(<LoadingState />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
  });

  it("renders an empty state with its title and message", () => {
    render(<EmptyState title="No alerts">Nothing is firing.</EmptyState>);
    expect(screen.getByText("No alerts")).toBeInTheDocument();
    expect(screen.getByText("Nothing is firing.")).toBeInTheDocument();
  });

  it("renders an error state with a retry action", async () => {
    const onRetry = vi.fn();
    render(<ErrorState message="HTTP 500" onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("HTTP 500");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders NOT CONNECTED with the reason and no fabricated values", () => {
    render(<NotConnectedState reason="prometheus unreachable (ConnectError)" />);
    expect(screen.getByText("NOT CONNECTED")).toBeInTheDocument();
    expect(screen.getByText(/prometheus unreachable \(ConnectError\)/)).toBeInTheDocument();
  });

  it("renders the DEMO DATA banner", () => {
    render(<DemoBanner />);
    expect(screen.getByText("DEMO DATA")).toBeInTheDocument();
  });
});

describe("DataBoundary", () => {
  const boundary = (state: ViewState<{ n: number }>) => (
    <DataBoundary state={state}>{(d) => <p>value {d.n}</p>}</DataBoundary>
  );

  it("shows loading while the request is pending", () => {
    render(boundary({ phase: "loading" }));
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
  });

  it("shows NOT CONNECTED for a not_connected state", () => {
    render(boundary({ phase: "not_connected", reason: "PROMETHEUS_URL is not set", source: "prometheus" }));
    expect(screen.getByText("NOT CONNECTED")).toBeInTheDocument();
    expect(screen.getByText(/PROMETHEUS_URL is not set/)).toBeInTheDocument();
  });

  it("shows an error state", () => {
    render(boundary({ phase: "error", message: "Request rejected by backend (HTTP 422)." }));
    expect(screen.getByText("ERROR")).toBeInTheDocument();
  });

  it("renders the page content for live data without a demo banner", () => {
    render(boundary({ phase: "ok", data: { n: 7 }, source: "prometheus" }));
    expect(screen.getByText("value 7")).toBeInTheDocument();
    expect(screen.queryByText("DEMO DATA")).not.toBeInTheDocument();
  });

  it("shows the DEMO DATA banner when the response source is demo", () => {
    render(boundary({ phase: "ok", data: { n: 1 }, source: "demo" }));
    expect(screen.getByText("DEMO DATA")).toBeInTheDocument();
    expect(screen.getByText("value 1")).toBeInTheDocument();
  });
});
