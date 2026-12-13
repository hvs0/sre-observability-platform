import { useEffect, useState } from "react";
import { useApi } from "../api/client";
import type { LogsData } from "../api/types";
import { Badge, PageHeader, Panel } from "../components/ui";
import { DataBoundary, EmptyState, ErrorState } from "../components/StateViews";
import { buildLogsPath, LOG_LEVELS, type LogLevelFilter } from "../lib/filters";
import { fmtTime } from "../lib/format";

const SERVICES = ["all", "orders-api"] as const;

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

function levelTone(level: string | null): "crit" | "warn" | "info" | "muted" {
  if (level === "error") return "crit";
  if (level === "warn" || level === "warning") return "warn";
  if (level === "info") return "info";
  return "muted";
}

export default function Logs() {
  const [service, setService] = useState<string>("all");
  const [level, setLevel] = useState<LogLevelFilter>("all");
  const [q, setQ] = useState("");
  const debouncedQ = useDebounced(q, 300);

  const built = buildLogsPath({ service, level, q: debouncedQ });
  const { state, reload } = useApi<LogsData>(built.ok ? built.path : null);

  return (
    <>
      <PageHeader title="Logs" subtitle="Last hour of logs from Loki, filtered on the backend. Search is a literal substring match." />

      <Panel title="Filters" className="mb-5">
        <form className="grid gap-3 md:grid-cols-4" onSubmit={(e) => e.preventDefault()}>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Service
            <select
              aria-label="Service"
              value={service}
              onChange={(e) => setService(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-200"
            >
              {SERVICES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Level
            <select
              aria-label="Level"
              value={level}
              onChange={(e) => setLevel(e.target.value as LogLevelFilter)}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-200"
            >
              {LOG_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400 md:col-span-2">
            Search text
            <input
              aria-label="Search text"
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="e.g. db connection"
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-200 placeholder:text-slate-600"
            />
          </label>
        </form>
      </Panel>

      {built.ok ? (
        <DataBoundary state={state} onRetry={reload}>
          {(d) => (
            <Panel title={`${d.entries.length} log lines`} action={<code className="max-w-[60%] truncate text-[11px] text-slate-500">{d.query}</code>}>
              {d.entries.length === 0 ? (
                <EmptyState title="No log lines matched">No lines in the last {d.window} match these filters.</EmptyState>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-slate-500">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Time</th>
                        <th className="py-2 pr-3 font-medium">Service</th>
                        <th className="py-2 pr-3 font-medium">Level</th>
                        <th className="py-2 font-medium">Line</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800 font-mono text-slate-300">
                      {d.entries.map((e, i) => (
                        <tr key={`${e.timestamp}-${i}`}>
                          <td className="whitespace-nowrap py-1.5 pr-3 text-slate-500">{fmtTime(e.timestamp)}</td>
                          <td className="whitespace-nowrap py-1.5 pr-3">{e.service ?? "n/a"}</td>
                          <td className="py-1.5 pr-3">
                            <Badge tone={levelTone(e.level)}>{e.level ?? "none"}</Badge>
                          </td>
                          <td className="break-all py-1.5">{e.line}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          )}
        </DataBoundary>
      ) : (
        <ErrorState message={built.error} />
      )}
    </>
  );
}
