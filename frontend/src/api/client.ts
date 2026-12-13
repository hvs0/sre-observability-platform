import { useCallback, useEffect, useState } from "react";
import type { Envelope, Health } from "./types";

// Empty means same origin (/api), which the Vite dev proxy forwards to the local backend.
const API_BASE: string = import.meta.env.VITE_API_BASE_URL ?? "";

export type Transport<T> =
  | { kind: "ok"; body: T }
  | { kind: "unreachable"; message: string }
  | { kind: "http_error"; status: number; message: string };

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<Transport<T>> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { headers: { Accept: "application/json" }, signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return { kind: "unreachable", message: "Backend API is not reachable from this page." };
  }
  // A static host returns 404/HTML for /api when no backend is deployed behind it.
  if ([404, 502, 503, 504].includes(res.status)) {
    return { kind: "unreachable", message: `Backend API not reachable (HTTP ${res.status}).` };
  }
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return { kind: "unreachable", message: "Backend API not reachable (non-JSON response)." };
  }
  if (!res.ok) {
    return { kind: "http_error", status: res.status, message: `Request rejected by backend (HTTP ${res.status}).` };
  }
  return { kind: "ok", body: (await res.json()) as T };
}

export type ViewState<T> =
  | { phase: "loading" }
  | { phase: "ok"; data: T; source: string }
  | { phase: "not_connected"; reason: string; source: string | null }
  | { phase: "error"; message: string };

export async function loadEnvelope<T>(path: string, signal?: AbortSignal): Promise<ViewState<T>> {
  const r = await getJson<Envelope<T>>(path, signal);
  if (r.kind === "unreachable") return { phase: "not_connected", reason: r.message, source: null };
  if (r.kind === "http_error") return { phase: "error", message: r.message };
  const body = r.body;
  if (body.status === "ok" && body.data != null) {
    return { phase: "ok", data: body.data, source: body.source };
  }
  if (body.status === "not_connected") {
    return { phase: "not_connected", reason: body.reason ?? "Upstream not connected.", source: body.source };
  }
  return { phase: "error", message: body.reason ?? "The backend returned an error." };
}

/** Fetches an envelope endpoint. A null path means "do not fetch" (e.g. invalid filters). */
export function useApi<T>(path: string | null): { state: ViewState<T>; reload: () => void } {
  const [state, setState] = useState<ViewState<T>>({ phase: "loading" });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (path === null) return;
    const ctrl = new AbortController();
    setState({ phase: "loading" });
    loadEnvelope<T>(path, ctrl.signal)
      .then((next) => {
        if (!ctrl.signal.aborted) setState(next);
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setState({ phase: "error", message: err instanceof Error ? err.message : "Unknown error" });
      });
    return () => ctrl.abort();
  }, [path, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { state, reload };
}

export type HealthState =
  | { phase: "loading" }
  | { phase: "ok"; health: Health }
  | { phase: "unreachable"; reason: string };

export function useHealth(): HealthState {
  const [state, setState] = useState<HealthState>({ phase: "loading" });
  useEffect(() => {
    const ctrl = new AbortController();
    getJson<Health>("/api/health", ctrl.signal)
      .then((r) => {
        if (ctrl.signal.aborted) return;
        if (r.kind === "ok") setState({ phase: "ok", health: r.body });
        else if (r.kind === "unreachable") setState({ phase: "unreachable", reason: r.message });
        else setState({ phase: "unreachable", reason: r.message });
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setState({ phase: "unreachable", reason: "Backend API is not reachable." });
      });
    return () => ctrl.abort();
  }, []);
  return state;
}
