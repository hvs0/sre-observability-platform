import { useApi } from "../api/client";
import type { OverviewData } from "../api/types";
import { Badge, KpiTile, PageHeader, Panel } from "../components/ui";
import { DataBoundary, EmptyState } from "../components/StateViews";
import { fmtMs, fmtNumber, fmtPercent, fmtTime } from "../lib/format";

export default function Overview() {
  const { state, reload } = useApi<OverviewData>("/api/overview");
  return (
    <>
      <PageHeader
        title="Overview"
        subtitle="orders-api health from Prometheus. Rates use 5m windows; availability uses 1h."
      />
      <DataBoundary state={state} onRetry={reload}>
        {(d) => <OverviewBody d={d} />}
      </DataBoundary>
    </>
  );
}

function OverviewBody({ d }: { d: OverviewData }) {
  const { service, kpis, active_alerts: alerts, slo } = d;
  const availabilitySlo = slo.slos.find((s) => s.name === "availability");
  const latencySlo = slo.slos.find((s) => s.name === "latency_p95_ms");

  const healthLabel = service.health === "up" ? "UP" : service.health === "down" ? "DOWN" : "NO DATA";
  const healthTone = service.health === "up" ? "ok" : service.health === "down" ? "crit" : "muted";
  const errTone = kpis.error_ratio == null ? "muted" : kpis.error_ratio > 0.05 ? "crit" : "ok";
  const latTone = kpis.p95_latency_ms == null ? "muted" : kpis.p95_latency_ms > 300 ? "crit" : "ok";
  const availTone =
    kpis.availability_1h == null || !availabilitySlo ? "muted" : kpis.availability_1h < availabilitySlo.objective ? "crit" : "ok";
  const critical = alerts.some((a) => a.severity === "critical");

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-6">
        <KpiTile label="Service health" value={healthLabel} tone={healthTone} hint={`${service.up_targets ?? "n/a"} up targets`} />
        <KpiTile label="Request rate" value={`${fmtNumber(kpis.request_rate_rps)} rps`} tone="info" hint="5m rate" />
        <KpiTile label="Error ratio (5xx)" value={fmtPercent(kpis.error_ratio)} tone={errTone} hint="SLO threshold 5%" />
        <KpiTile label="p95 latency" value={fmtMs(kpis.p95_latency_ms)} tone={latTone} hint="5m, threshold 300 ms" />
        <KpiTile label="Availability" value={fmtPercent(kpis.availability_1h)} tone={availTone} hint="1h, non-5xx share" />
        <KpiTile
          label="Active alerts"
          value={alerts.length}
          tone={alerts.length === 0 ? "ok" : critical ? "crit" : "warn"}
          hint={`${service.replicas_available ?? "n/a"} replicas available`}
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="SLO compliance" action={<span className="text-xs text-slate-500">window {slo.window}</span>}>
          <ul className="space-y-3">
            {slo.slos.map((s) => (
              <li key={s.name} className="flex items-center justify-between gap-3 rounded border border-slate-800 p-3">
                <div>
                  <p className="text-sm font-medium text-slate-200">{s.name === "availability" ? "Availability" : "p95 latency"}</p>
                  <p className="text-xs text-slate-500">{s.basis}</p>
                </div>
                <div className="text-right">
                  {s.met == null ? <Badge>no data</Badge> : <Badge tone={s.met ? "ok" : "crit"}>{s.met ? "met" : "missed"}</Badge>}
                  <p className="mt-1 font-mono text-xs text-slate-400">
                    actual {s.name === "availability" ? fmtPercent(s.actual) : fmtMs(s.actual)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Active alerts">
          {alerts.length === 0 ? (
            <EmptyState title="No OrdersApi alerts are firing or pending">
              Live from Prometheus /api/v1/alerts. This is not a health guarantee.
            </EmptyState>
          ) : (
            <ul className="space-y-2">
              {alerts.map((a) => (
                <li key={a.name} className="rounded border border-slate-800 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm text-slate-100">{a.name}</span>
                    <span className="flex gap-1.5">
                      <Badge tone={a.severity === "critical" ? "crit" : "warn"}>{a.severity}</Badge>
                      <Badge tone={a.state === "firing" ? "crit" : "info"}>{a.state}</Badge>
                    </span>
                  </div>
                  {a.summary && <p className="mt-1 text-xs text-slate-400">{a.summary}</p>}
                  <p className="mt-1 text-[11px] text-slate-500">since {fmtTime(a.active_since)}</p>
                </li>
              ))}
            </ul>
          )}
          {latencySlo && <p className="mt-4 text-[11px] text-slate-500">Latency objective: p95 under {latencySlo.objective} ms.</p>}
        </Panel>
      </div>
    </div>
  );
}
