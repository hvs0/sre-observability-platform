import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Point } from "../api/types";
import { fmtClock } from "../lib/format";

interface Props {
  series: Point[];
  color: string;
  unit?: string;
  format?: (v: number) => string;
  threshold?: { value: number; label: string };
}

export function TimeSeriesChart({ series, color, unit = "", format, threshold }: Props) {
  const data = series.map(([ts, v]) => ({ t: ts, v }));
  const fmt = format ?? ((v: number) => `${v.toFixed(2)}${unit}`);
  return (
    <div className="h-56 w-full" data-testid="timeseries">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
          <XAxis
            dataKey="t"
            type="number"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(t: number) => fmtClock(t)}
            stroke="#64748b"
            tick={{ fontSize: 11 }}
          />
          <YAxis stroke="#64748b" tick={{ fontSize: 11 }} tickFormatter={(v: number) => fmt(v)} width={70} />
          <Tooltip
            contentStyle={{ background: "#0f172a", border: "1px solid #334155", fontSize: 12 }}
            labelFormatter={(t) => fmtClock(Number(t))}
            formatter={(v) => [fmt(Number(v)), ""]}
          />
          {threshold && (
            <ReferenceLine y={threshold.value} stroke="#f59e0b" strokeDasharray="4 4" label={{ value: threshold.label, fill: "#f59e0b", fontSize: 11 }} />
          )}
          <Line type="monotone" dataKey="v" stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
