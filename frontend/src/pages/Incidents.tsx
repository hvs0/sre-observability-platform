import { useApi } from "../api/client";
import type { DrillRecord, DrillsData } from "../api/types";
import { Badge, KpiTile, PageHeader, Panel } from "../components/ui";
import { DataBoundary, EmptyState } from "../components/StateViews";
import { fmtDuration, fmtTime } from "../lib/format";

export const DRILL_EVENTS: { key: keyof DrillRecord; label: string }[] = [
  { key: "outage_started_at", label: "Outage started (orders-api scaled to 0)" },
  { key: "alert_firing_at", label: "OrdersApiDown firing" },
  { key: "auto_sync_restored_at", label: "GitOps auto-sync restored" },
  { key: "ready_replicas_at", label: "3 ready replicas" },
  { key: "alert_cleared_at", label: "OrdersApiDown cleared" },
];

/** MTTR comes only from the most recent drill that has both outage start and alert clear recorded. */
export function latestMttr(drills: DrillRecord[]): DrillRecord | undefined {
  return [...drills].reverse().find((d) => d.mttr_seconds != null);
}

export default function Incidents() {
  const { state, reload } = useApi<DrillsData>("/api/drills");
  return (
    <>
      <PageHeader
        title="Incidents"
        subtitle="Timeline of recorded outage drills. MTTR is calculated only from timestamps written by scripts/outage-drill.ps1."
      />
      <DataBoundary state={state} onRetry={reload}>
        {(d) => {
          if (!d.recorded) {
            return (
              <EmptyState title="No drill recorded, so no MTTR">
                {d.reason} MTTR is not estimated.
              </EmptyState>
            );
          }
          const withMttr = latestMttr(d.drills);
          return (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-3">
                <KpiTile
                  label="MTTR (latest recorded drill)"
                  value={withMttr ? fmtDuration(withMttr.mttr_seconds) : "not recorded"}
                  tone={withMttr ? "info" : "muted"}
                  hint="outage start to OrdersApiDown cleared"
                />
                <KpiTile
                  label="Detection (latest)"
                  value={withMttr ? fmtDuration(withMttr.detection_seconds) : "not recorded"}
                  hint="outage start to OrdersApiDown firing"
                />
                <KpiTile label="Recorded drills" value={d.drills.length} hint={d.invalid_records ? `${d.invalid_records} invalid records skipped` : "from drills/results.json"} />
              </div>

              {[...d.drills].reverse().map((drill, i) => (
                <Panel
                  key={`${drill.outage_started_at}-${i}`}
                  title={`${drill.drill} at ${fmtTime(drill.outage_started_at)}`}
                  action={<Badge tone={drill.result === "passed" ? "ok" : drill.result === "failed" ? "crit" : "warn"}>{drill.result}</Badge>}
                >
                  <ol className="relative ml-2 border-l border-slate-700">
                    {DRILL_EVENTS.map((ev) => {
                      const value = drill[ev.key] as string | null;
                      return (
                        <li key={ev.key} className="mb-3 ml-4">
                          <span className={`absolute -left-1.5 mt-1 h-3 w-3 rounded-full border border-slate-900 ${value ? "bg-sky-500" : "bg-slate-600"}`} />
                          <p className="text-sm text-slate-200">{ev.label}</p>
                          <p className="font-mono text-xs text-slate-500">{value ? fmtTime(value) : "not recorded"}</p>
                        </li>
                      );
                    })}
                  </ol>
                </Panel>
              ))}
            </div>
          );
        }}
      </DataBoundary>
    </>
  );
}
