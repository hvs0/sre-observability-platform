import { describe, expect, it } from "vitest";
import { mockFetch, json } from "../test/helpers";
import { loadEnvelope } from "./client";

describe("loadEnvelope", () => {
  it("maps a network failure to not_connected", async () => {
    mockFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    const state = await loadEnvelope("/api/overview");
    expect(state.phase).toBe("not_connected");
  });

  it("maps a static-host 404 (no backend deployed) to not_connected", async () => {
    mockFetch(() => new Response("<html>404</html>", { status: 404, headers: { "content-type": "text/html" } }));
    const state = await loadEnvelope("/api/overview");
    expect(state).toMatchObject({ phase: "not_connected" });
  });

  it("maps an HTML fallback page to not_connected instead of parsing it", async () => {
    mockFetch(() => new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } }));
    const state = await loadEnvelope("/api/overview");
    expect(state).toMatchObject({ phase: "not_connected" });
  });

  it("passes through a backend not_connected envelope with its reason", async () => {
    mockFetch(() => json({ status: "not_connected", source: "loki", reason: "loki unreachable (ConnectError)", data: null }));
    const state = await loadEnvelope("/api/logs");
    expect(state).toEqual({ phase: "not_connected", reason: "loki unreachable (ConnectError)", source: "loki" });
  });

  it("returns live data with its source", async () => {
    mockFetch(() => json({ status: "ok", source: "prometheus", data: { up: 3 } }));
    const state = await loadEnvelope<{ up: number }>("/api/overview");
    expect(state).toEqual({ phase: "ok", data: { up: 3 }, source: "prometheus" });
  });

  it("keeps demo responses tagged as demo", async () => {
    mockFetch(() => json({ status: "ok", source: "demo", data: { up: 3 } }));
    const state = await loadEnvelope<{ up: number }>("/api/overview");
    expect(state).toMatchObject({ phase: "ok", source: "demo" });
  });

  it("maps a 422 from validation to an error, not not_connected", async () => {
    mockFetch(() => json({ detail: "bad" }, 422));
    const state = await loadEnvelope("/api/logs?level=trace");
    expect(state).toMatchObject({ phase: "error" });
  });

  it("maps a backend error envelope to error", async () => {
    mockFetch(() => json({ status: "error", source: "prometheus", reason: "prometheus query failed", data: null }));
    const state = await loadEnvelope("/api/slo");
    expect(state).toEqual({ phase: "error", message: "prometheus query failed" });
  });
});
