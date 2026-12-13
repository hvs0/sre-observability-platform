import { useSearchParams } from "react-router-dom";
import { useApi } from "../api/client";
import type { MetricsData, Point } from "../api/types";
import { DataBoundary, EmptyState } from "../components/StateViews";
import { TimeSeriesChart } from "../components/TimeSeriesChart";
import { PageHeader, Panel, TimeRangeSelect } from "../components/ui";
import { isRange, type RangeName } from "../lib/ranges";
import { fmtPercent } from "../lib/format";
import { rangeToPath } from "../lib/filters";

export default function Metrics() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("range");
  const range: RangeName = isRange(raw) ? raw : "1h";
  const { state, reload } = useApi<MetricsData>(rangeToPath(range));

  return (
    <>
      <PageHeader
        title="Metrics"
        subtitle="orders-api request rate, 5xx ratio, p95 latency and available replicas from Prometheus."
        actions={
          <TimeRangeSelect value={range} onChange={(r) => setParams({ range: r }, { replace: true })} />
        }
      />
      <DataBoundary state={state} onRetry={reload}>
        {(d) => {
          const empty = Object.values(d.series).every((s) => s.length === 0);
          if (empty) {
            return (
              <EmptyState title={`No samples in the last ${range}`}>
                Prometheus returned no points for these queries in this window.
              </EmptyState>
            );
          }
          return (
            <div className="grid gap-5 xl:grid-cols-2">
              <ChartPanel title="Requests per second" series={d.series.rps} color="#38bdf8" format={(v) => `${v.toFixed(1)} rps`} />
              <ChartPanel
                title="5xx error ratio (SLO threshold 5%)"
                series={d.series.error_ratio}
                color="#f87171"
                format={(v) => fmtPercent(v)}
                threshold={{ value: 0.05, label: "5% SLO" }}
              />
              <ChartPanel
                title="p95 latency (ms, threshold 300)"
                series={d.series.p95_ms}
                color="#fbbf24"
                format={(v) => `${Math.round(v)} ms`}
                threshold={{ value: 300, label: "300 ms" }}
              />
              <ChartPanel title="Available replicas" series={d.series.replicas_available} color="#34d399" format={(v) => v.toFixed(0)} />
            </div>
          );
        }}
      </DataBoundary>
    </>
  );
}

function ChartPanel({
  title,
  series,
  color,
  format,
  threshold,
}: {
  title: string;
  series: Point[];
  color: string;
  format: (v: number) => string;
  threshold?: { value: number; label: string };
}) {
  return (
    <Panel title={title}>
      {series.length === 0 ? (
        <EmptyState title="No samples">This series has no points in the selected range.</EmptyState>
      ) : (
        <TimeSeriesChart series={series} color={color} format={format} threshold={threshold} />
      )}
    </Panel>
  );
}
