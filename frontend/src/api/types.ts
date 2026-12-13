// Shapes returned by backend/app. Keep in sync with backend/app/live.py and demo.py.

export type Source = "prometheus" | "loki" | "drill_file" | "backend" | "demo" | string;

export interface Envelope<T> {
  status: "ok" | "not_connected" | "error";
  source: Source;
  data?: T | null;
  reason?: string;
}

export interface AlertItem {
  name: string;
  severity: string;
  state: "firing" | "pending";
  active_since: string | null;
  summary: string | null;
  runbook: string | null;
}

export interface HistoryItem {
  name: string;
  severity: string;
  started_at: string | null;
  ended_at: string | null;
}

export interface SloItem {
  name: "availability" | "latency_p95_ms";
  basis: string;
  window: string;
  objective: number;
  actual: number | null;
  met: boolean | null;
  error_budget_consumed: number | null;
  error_budget_remaining: number | null;
}

export interface SloData {
  window: string;
  slos: SloItem[];
}

export interface OverviewData {
  generated_at: string;
  window: { availability: string; rates: string };
  service: {
    name: string;
    health: "up" | "down" | "no_data";
    up_targets: number | null;
    replicas_available: number | null;
  };
  kpis: {
    request_rate_rps: number | null;
    error_ratio: number | null;
    p95_latency_ms: number | null;
    availability_1h: number | null;
  };
  active_alerts: AlertItem[];
  slo: SloData;
}

export type Point = [number, number];

export interface MetricsData {
  range: string;
  step_seconds: number;
  generated_at: string;
  series: {
    rps: Point[];
    error_ratio: Point[];
    p95_ms: Point[];
    replicas_available: Point[];
  };
}

export interface AlertsData {
  generated_at: string;
  history_window: string;
  active: AlertItem[];
  history: HistoryItem[];
}

export interface LogEntry {
  timestamp: string | null;
  service: string | null;
  level: string | null;
  line: string;
}

export interface LogsData {
  query: string;
  window: string;
  limit: number;
  generated_at: string;
  entries: LogEntry[];
}

export interface DrillRecord {
  drill: string;
  outage_started_at: string | null;
  alert_firing_at: string | null;
  auto_sync_restored_at: string | null;
  ready_replicas_at: string | null;
  alert_cleared_at: string | null;
  result: "passed" | "failed" | "incomplete";
  ready_replicas: string | number | null;
  error: string | null;
  recorded_at: string | null;
  detection_seconds: number | null;
  mttr_seconds: number | null;
}

export interface DrillsData {
  recorded: boolean;
  reason: string | null;
  drills: DrillRecord[];
  invalid_records: number;
}

export interface Health {
  status: "ok";
  source: "backend";
  demo_mode: boolean;
  prometheus: { status: "ok" | "not_connected" | "error"; reason: string | null };
  loki: { status: "ok" | "not_connected" | "error"; reason: string | null };
}
