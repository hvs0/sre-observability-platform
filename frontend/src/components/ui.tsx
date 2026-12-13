import type { ReactNode } from "react";
import { RANGES } from "../lib/ranges";

export function Panel({ title, action, children, className = "" }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-slate-800 bg-slate-900/80 shadow-sm ${className}`}>
      <header className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-2.5">
        <h2 className="text-sm font-semibold text-slate-200">{title}</h2>
        {action}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

type Tone = "ok" | "warn" | "crit" | "info" | "muted";
const TONES: Record<Tone, string> = {
  ok: "border-emerald-600/60 bg-emerald-950/50 text-emerald-300",
  warn: "border-amber-600/60 bg-amber-950/50 text-amber-300",
  crit: "border-rose-600/60 bg-rose-950/50 text-rose-300",
  info: "border-sky-600/60 bg-sky-950/50 text-sky-300",
  muted: "border-slate-600 bg-slate-800 text-slate-300",
};

export function Badge({ tone = "muted", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] uppercase tracking-wide ${TONES[tone]}`}>
      {children}
    </span>
  );
}

export function KpiTile({ label, value, hint, tone = "muted" }: { label: string; value: ReactNode; hint?: string; tone?: Tone }) {
  const accent: Record<Tone, string> = {
    ok: "bg-emerald-500",
    warn: "bg-amber-500",
    crit: "bg-rose-500",
    info: "bg-sky-500",
    muted: "bg-slate-600",
  };
  return (
    <div className="relative overflow-hidden rounded-lg border border-slate-800 bg-slate-900/80 p-4">
      <span className={`absolute inset-y-0 left-0 w-1 ${accent[tone]}`} aria-hidden="true" />
      <p className="text-xs uppercase tracking-wider text-slate-400">{label}</p>
      <p className="mt-1 font-mono text-2xl font-semibold text-slate-100">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export function TimeRangeSelect({ value, onChange }: { value: string; onChange: (range: string) => void }) {
  return (
    <div role="group" aria-label="Time range" className="inline-flex overflow-hidden rounded border border-slate-700">
      {RANGES.map((r) => (
        <button
          key={r}
          type="button"
          aria-pressed={r === value}
          onClick={() => onChange(r)}
          className={`px-2.5 py-1 font-mono text-xs ${r === value ? "bg-sky-600 text-white" : "bg-slate-900 text-slate-300 hover:bg-slate-800"}`}
        >
          {r}
        </button>
      ))}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold text-slate-100">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-slate-400">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}
