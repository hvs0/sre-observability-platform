import { useApi } from "../api/client";
import type { SloData, SloItem } from "../api/types";
import { Badge, PageHeader, Panel } from "../components/ui";
import { DataBoundary } from "../components/StateViews";
import { fmtMs, fmtPercent } from "../lib/format";

export default function Slo() {
  const { state, reload } = useApi<SloData>("/api/slo");
  return (
    <>
      <PageHeader
        title="SLO"
        subtitle="Objectives from slo/orders-api.json against values measured by Prometheus. Error budget is shown only when traffic exists."
      />
      <DataBoundary state={state} onRetry={reload}>
        {(d) => (
          <div className="space-y-5">
            {d.slos.map((s) => (
              <SloCard key={s.name} slo={s} />
            ))}
            <p className="text-xs text-slate-500">
              Availability here is request-based (non-5xx share of orders_http_requests_total over {d.window}). The probe-based
              SLI in probe/slo_probe.py is a different measurement and is not shown here.
            </p>
          </div>
        )}
      </DataBoundary>
    </>
  );
}

function SloCard({ slo }: { slo: SloItem }) {
  const isAvailability = slo.name === "availability";
  const objective = isAvailability ? fmtPercent(slo.objective) : `under ${fmtMs(slo.objective)}`;
  const actual = isAvailability ? fmtPercent(slo.actual) : fmtMs(slo.actual);
  const consumed = slo.error_budget_consumed;
  const barPct = consumed == null ? 0 : Math.min(consumed * 100, 100);
  const exhausted = consumed != null && consumed > 1;

  return (
    <Panel
      title={isAvailability ? "Availability" : "p95 latency"}
      action={slo.met == null ? <Badge>no data</Badge> : <Badge tone={slo.met ? "ok" : "crit"}>{slo.met ? "met" : "missed"}</Badge>}
    >
      <dl className="grid gap-4 sm:grid-cols-3">
        <div>
          <dt className="text-xs uppercase tracking-wider text-slate-500">Objective</dt>
          <dd className="mt-1 font-mono text-lg text-slate-200">{objective}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wider text-slate-500">Actual ({slo.window})</dt>
          <dd className="mt-1 font-mono text-lg text-slate-100">{actual}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wider text-slate-500">Basis</dt>
          <dd className="mt-1 text-xs text-slate-400">{slo.basis}</dd>
        </div>
      </dl>

      {isAvailability && (
        <div className="mt-5">
          <div className="mb-1 flex justify-between text-xs text-slate-400">
            <span>Error budget consumed</span>
            <span className="font-mono">
              {consumed == null ? "n/a" : `${fmtPercent(consumed, 1)}${exhausted ? " (exhausted)" : ""}`}
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded bg-slate-800" role="progressbar" aria-label="Error budget consumed" aria-valuenow={consumed == null ? undefined : Math.round(barPct)} aria-valuemin={0} aria-valuemax={100}>
            <div className={`h-full ${exhausted ? "bg-rose-500" : barPct > 70 ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${barPct}%` }} />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Remaining: {slo.error_budget_remaining == null ? "n/a" : fmtPercent(slo.error_budget_remaining, 1)}
          </p>
        </div>
      )}
    </Panel>
  );
}
