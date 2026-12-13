import { useState } from "react";
import { useApi } from "../api/client";
import type { AlertsData } from "../api/types";
import { Badge, PageHeader, Panel } from "../components/ui";
import { DataBoundary, EmptyState } from "../components/StateViews";
import { ALERT_STATES, type AlertStateFilter, filterAlerts, SEVERITIES, type SeverityFilter } from "../lib/filters";
import { fmtTime } from "../lib/format";

export default function Alerts() {
  const { state, reload } = useApi<AlertsData>("/api/alerts");
  const [severity, setSeverity] = useState<SeverityFilter>("all");
  const [alertState, setAlertState] = useState<AlertStateFilter>("all");

  return (
    <>
      <PageHeader title="Alerts" subtitle="OrdersApi* alerts from Prometheus: active now, and firing history over the last 24h." />
      <div className="mb-5 flex flex-wrap gap-3">
        <label className="flex items-center gap-2 text-xs text-slate-400">
          Severity
          <select
            aria-label="Severity"
            value={severity}
            onChange={(e) => setSeverity(e.target.value as SeverityFilter)}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-200"
          >
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-xs text-slate-400">
          State
          <select
            aria-label="State"
            value={alertState}
            onChange={(e) => setAlertState(e.target.value as AlertStateFilter)}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-200"
          >
            {ALERT_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>

      <DataBoundary state={state} onRetry={reload}>
        {(d) => {
          const active = filterAlerts(d.active, { severity, state: alertState });
          const history = d.history.filter((h) => severity === "all" || h.severity === severity);
          return (
            <div className="grid gap-5 xl:grid-cols-2">
              <Panel title={`Active (${active.length})`}>
                {active.length === 0 ? (
                  <EmptyState title="No matching active alerts">
                    {d.active.length === 0 ? "Nothing is firing or pending for OrdersApi* right now." : "Filters hide the active alerts."}
                  </EmptyState>
                ) : (
                  <ul className="space-y-2">
                    {active.map((a) => (
                      <li key={`${a.name}-${a.active_since}`} className="rounded border border-slate-800 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-sm text-slate-100">{a.name}</span>
                          <span className="flex gap-1.5">
                            <Badge tone={a.severity === "critical" ? "crit" : "warn"}>{a.severity}</Badge>
                            <Badge tone={a.state === "firing" ? "crit" : "info"}>{a.state}</Badge>
                          </span>
                        </div>
                        {a.summary && <p className="mt-1 text-xs text-slate-400">{a.summary}</p>}
                        {a.runbook && <p className="mt-1 font-mono text-[11px] text-slate-500">{a.runbook}</p>}
                        <p className="mt-1 text-[11px] text-slate-500">since {fmtTime(a.active_since)}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <Panel title={`History, last ${d.history_window} (${history.length})`}>
                {history.length === 0 ? (
                  <EmptyState title="No firing history in this window">No OrdersApi* alert was firing in the last {d.history_window}.</EmptyState>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="text-slate-500">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Alert</th>
                        <th className="py-2 pr-3 font-medium">Severity</th>
                        <th className="py-2 pr-3 font-medium">Started</th>
                        <th className="py-2 font-medium">Ended</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800 text-slate-300">
                      {history.map((h, i) => (
                        <tr key={`${h.name}-${h.started_at}-${i}`}>
                          <td className="py-1.5 pr-3 font-mono">{h.name}</td>
                          <td className="py-1.5 pr-3">
                            <Badge tone={h.severity === "critical" ? "crit" : "warn"}>{h.severity}</Badge>
                          </td>
                          <td className="py-1.5 pr-3 text-slate-400">{fmtTime(h.started_at)}</td>
                          <td className="py-1.5 text-slate-400">{h.ended_at ? fmtTime(h.ended_at) : <Badge tone="crit">still firing</Badge>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Panel>
            </div>
          );
        }}
      </DataBoundary>
    </>
  );
}
