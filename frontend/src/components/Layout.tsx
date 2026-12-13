import { NavLink, Outlet } from "react-router-dom";
import { useHealth, type HealthState } from "../api/client";
import { DemoBanner } from "./StateViews";

const NAV = [
  { to: "/", label: "Overview", end: true },
  { to: "/metrics", label: "Metrics" },
  { to: "/logs", label: "Logs" },
  { to: "/alerts", label: "Alerts" },
  { to: "/slo", label: "SLO" },
  { to: "/incidents", label: "Incidents" },
  { to: "/failure-drill", label: "Failure drill" },
];

function ConnectionPill({ health }: { health: HealthState }) {
  if (health.phase === "loading") {
    return <span className="rounded border border-slate-700 px-2 py-0.5 font-mono text-[11px] text-slate-400">CHECKING</span>;
  }
  if (health.phase === "unreachable") {
    return (
      <span title={health.reason} className="rounded border border-amber-600/60 bg-amber-950/40 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-300">
        NOT CONNECTED
      </span>
    );
  }
  const prom = health.health.prometheus;
  if (prom.status === "ok") {
    return <span className="rounded border border-emerald-600/60 bg-emerald-950/40 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-300">LIVE</span>;
  }
  return (
    <span title={prom.reason ?? undefined} className="rounded border border-amber-600/60 bg-amber-950/40 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-300">
      NOT CONNECTED
    </span>
  );
}

function DemoFlag({ health }: { health: HealthState }) {
  if (health.phase !== "ok" || !health.health.demo_mode) return null;
  return <DemoBanner />;
}

export function Layout() {
  const health = useHealth();
  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-200">
      <aside className="hidden w-56 shrink-0 border-r border-slate-800 bg-slate-900/60 md:flex md:flex-col">
        <div className="border-b border-slate-800 px-4 py-4">
          <p className="font-mono text-sm font-bold tracking-wider text-sky-300">SRE CONSOLE</p>
          <p className="text-xs text-slate-500">orders-api</p>
        </div>
        <nav aria-label="Main" className="flex-1 space-y-0.5 p-2">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `block rounded px-3 py-2 text-sm ${isActive ? "bg-slate-800 text-white" : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"}`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <p className="border-t border-slate-800 p-3 text-[11px] leading-relaxed text-slate-500">
          Read-only. Data is queried from Prometheus and Loki through the backend API.
        </p>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/60 px-4 py-2.5">
          <nav aria-label="Main mobile" className="flex w-full gap-1 overflow-x-auto md:hidden">
            {NAV.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} className="whitespace-nowrap rounded px-2 py-1 text-xs text-slate-300 hover:bg-slate-800">
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500">Source</span>
            <ConnectionPill health={health} />
          </div>
        </header>
        <div className="px-4 pt-3">
          <DemoFlag health={health} />
        </div>
        <main className="min-w-0 flex-1 p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
