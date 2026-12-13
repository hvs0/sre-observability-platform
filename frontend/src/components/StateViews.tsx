import type { ReactNode } from "react";
import type { ViewState } from "../api/client";

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded bg-slate-800/80 ${className}`} />;
}

export function LoadingState({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-3 p-1">
      <Skeleton className="h-6 w-1/3" />
      <Skeleton className="h-32 w-full" />
      <div className="grid grid-cols-2 gap-3">
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
      </div>
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded border border-dashed border-slate-700 p-6 text-center">
      <p className="font-medium text-slate-200">{title}</p>
      {children && <div className="mt-1 text-sm text-slate-400">{children}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded border border-rose-700/60 bg-rose-950/40 p-4">
      <p className="font-semibold tracking-wide text-rose-300">ERROR</p>
      <p className="mt-1 text-sm text-rose-200/90">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded border border-rose-600 px-3 py-1 text-xs text-rose-100 hover:bg-rose-900/50"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function NotConnectedState({ reason }: { reason: string }) {
  return (
    <div role="alert" className="rounded border border-amber-600/60 bg-amber-950/30 p-5">
      <p className="font-mono text-sm font-bold tracking-widest text-amber-300">NOT CONNECTED</p>
      <p className="mt-2 text-sm text-amber-100/90">
        The dashboard has no live connection to the monitoring backend. No data is shown and nothing is estimated.
      </p>
      <p className="mt-2 font-mono text-xs text-amber-200/80">Reason: {reason}</p>
    </div>
  );
}

export function DemoBanner({ inline = false }: { inline?: boolean }) {
  return (
    <div
      role="status"
      className={`flex items-center gap-2 rounded border border-fuchsia-500/60 bg-fuchsia-950/40 px-3 py-2 font-mono text-xs font-bold tracking-widest text-fuchsia-200 ${inline ? "mb-3" : ""}`}
    >
      DEMO DATA
      <span className="font-normal tracking-normal text-fuchsia-200/80">
        Synthetic values from DEMO_MODE. Not live telemetry.
      </span>
    </div>
  );
}

/** Renders loading, not-connected, error, or the page content for a given view state. */
export function DataBoundary<T>({
  state,
  onRetry,
  children,
}: {
  state: ViewState<T>;
  onRetry?: () => void;
  children: (data: T) => ReactNode;
}) {
  if (state.phase === "loading") return <LoadingState />;
  if (state.phase === "not_connected") return <NotConnectedState reason={state.reason} />;
  if (state.phase === "error") return <ErrorState message={state.message} onRetry={onRetry} />;
  return (
    <>
      {state.source === "demo" && <DemoBanner inline />}
      {children(state.data)}
    </>
  );
}
