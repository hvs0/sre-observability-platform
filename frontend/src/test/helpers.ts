import { vi } from "vitest";

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Stubs global fetch. The handler receives the request path (e.g. "/api/metrics?range=1h"). */
export function mockFetch(handler: (path: string) => Response | Promise<Response>) {
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    return handler(url.replace(/^https?:\/\/[^/]+/, ""));
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

export const HEALTH_LIVE = {
  status: "ok",
  source: "backend",
  demo_mode: false,
  prometheus: { status: "ok", reason: null },
  loki: { status: "ok", reason: null },
};

export const HEALTH_DEMO = { ...HEALTH_LIVE, demo_mode: true };
