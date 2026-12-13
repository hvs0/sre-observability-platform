import { useApi } from "../api/client";
import type { DrillsData } from "../api/types";
import { Badge, KpiTile, PageHeader, Panel } from "../components/ui";
import { DataBoundary, EmptyState } from "../components/StateViews";
import { fmtDuration, fmtTime } from "../lib/format";
import { DRILL_EVENTS } from "./Incidents";

export default function FailureDrill() {
  const { state, reload } = useApi<DrillsData>("/api/drills");
  return (
    <>
      <PageHeader
        title="Failure drill"
        subtitle="Latest result of scripts/outage-drill.ps1. This page only reads results. It cannot start a drill."
      />
      <DataBoundary state={state} onRetry={reload}>
        {(d) => {
          if (!d.recorded || d.drills.length === 0) {
            return (
              <div className="space-y-4">
                <EmptyState title="No drill result recorded">{d.reason}</EmptyState>
                <Panel title="How a drill gets recorded">
                  <p className="text-sm text-slate-400">
                    Run <code className="text-slate-200">scripts/outage-drill.ps1</code> from a machine with kubectl access to the
                    cluster. It appends one record to <code className="text-slate-200">drills/results.json</code>, which this page
                    then reads.
                  </p>
                </Panel>
              </div>
            );
          }
          const drill = d.drills[d.drills.length - 1];
          const tone = drill.result === "passed" ? "ok" : drill.result === "failed" ? "crit" : "warn";
          return (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-4">
                <KpiTile label="Result" value={drill.result.toUpperCase()} tone={tone} hint={`recorded ${fmtTime(drill.recorded_at)}`} />
                <KpiTile label="Detection" value={fmtDuration(drill.detection_seconds)} hint="until OrdersApiDown fired" />
                <KpiTile label="MTTR" value={fmtDuration(drill.mttr_seconds)} hint="until OrdersApiDown cleared" />
                <KpiTile label="Ready replicas" value={drill.ready_replicas ?? "not recorded"} hint="target: 3" />
              </div>

              <Panel title="Steps">
                <table className="w-full text-left text-sm">
                  <tbody className="divide-y divide-slate-800">
                    {DRILL_EVENTS.map((ev) => {
                      const value = drill[ev.key] as string | null;
                      return (
                        <tr key={ev.key}>
                          <td className="py-2 pr-4 text-slate-300">{ev.label}</td>
                          <td className="py-2 pr-4 font-mono text-xs text-slate-400">{value ? fmtTime(value) : "not recorded"}</td>
                          <td className="py-2 text-right">
                            <Badge tone={value ? "ok" : "muted"}>{value ? "recorded" : "missing"}</Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Panel>

              {drill.error && (
                <Panel title="Error reported by the drill">
                  <pre className="whitespace-pre-wrap break-words font-mono text-xs text-rose-300">{drill.error}</pre>
                </Panel>
              )}
            </div>
          );
        }}
      </DataBoundary>
    </>
  );
}
