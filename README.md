# sre-observability-platform

SLO definitions and probing for the `orders-api` service in `enterprise-gitops-platform`.

## Status
- Implemented: SLO definition (`slo/orders-api.json`), stdlib-only probe (`probe/slo_probe.py`).
- Implemented for the local kind cluster only: ServiceMonitor, PrometheusRule and Grafana dashboard manifests in `k8s/`, a traffic Job (`k8s/loadgen-job.yaml`), and the outage drill (`scripts/outage-drill.ps1`).
- Tested: pytest in `tests/` (probe tests and promtool unit tests for the alert rules in `tests/alerts/`).
- Audit and verification records: `docs/AUDIT.md`, `docs/VERIFICATION.md`.
- Not done: any externally reachable endpoint, and any external alert receiver. Alertmanager has only a `null` receiver. Prometheus, Grafana, Alertmanager and Loki are reachable only through `kubectl port-forward`.

## Run
```powershell
# tests (uses the orders-api venv, which has pytest)
..\enterprise-gitops-platform\services\orders-api\.venv\Scripts\python.exe -m pytest -q tests

# probe a running orders-api (start it first)
python probe\slo_probe.py slo\orders-api.json --count 20 --interval 1
```

The probe uses only the Python standard library. It prints JSON with availability, error budget remaining, and p95 latency against the objectives in the SLO file.

## Grafana local dashboard (LOCAL DEVELOPMENT DATA ONLY)

- Dashboard: `SRE Observability Dashboard – Local Development v2` (uid `local-dev-sre-v2`). Old dashboard `SRE Dashboard - LOCAL DEVELOPMENT DATA` (uid `local-dev-sre`) is kept as rollback.
- Source JSON: `dashboards/grafana/local-dev-sre-dashboard.json`. Import it in Grafana under Dashboards → New → Import, set the name and uid, then select the Prometheus and Loki data sources.
- Collector: `k8s/alloy-local/alloy.yaml` (Grafana Alloy, runs in the local kind cluster). It needs a Kubernetes Secret `grafana-cloud-token` in namespace `monitoring`, created from a token file you keep outside the repo. Never commit the token.
- Setup, stop/start steps and troubleshooting: `docs/LOCAL_ALLOY.md`.
- Limits: this is **not always-on**. Data flows only while the PC and the kind cluster are running. When the collector stops, the dashboard shows NOT CONNECTED and NO RECENT DATA. Production EC2 is not connected.

## Dashboard

Two parts, both read-only:

- `backend/`: FastAPI, GET-only, queries a configured Prometheus and Loki. Routes: `/api/health`, `/api/overview`, `/api/metrics?range=15m|1h|6h|24h|7d`, `/api/alerts`, `/api/slo`, `/api/logs?service=&level=&q=`, `/api/drills`.
- `frontend/`: React, TypeScript, Vite, Tailwind, Recharts. Pages: Overview, Metrics, Logs, Alerts, SLO, Incidents, Failure drill.

Configuration (environment variables, all optional):

| Variable | Default | Meaning |
| --- | --- | --- |
| `PROMETHEUS_URL` | unset | Prometheus base URL. Unset or unreachable gives `not_connected` with the reason. |
| `LOKI_URL` | unset | Loki base URL. Same behaviour. |
| `DEMO_MODE` | off | Set to `true` to serve synthetic data. Every such response has `"source": "demo"` and the UI shows a DEMO DATA banner. |
| `DRILL_RESULTS_FILE` | `drills/results.json` | Written by `scripts/outage-drill.ps1`. |
| `SLO_CONFIG_FILE` | `slo/orders-api.json` | SLO objectives. |
| `CORS_ORIGINS` | localhost:5173 | Comma-separated origins allowed to call the API. |

Run locally:

```powershell
cd backend
python -m venv .venv; .\.venv\Scripts\pip install -r requirements.txt
.\.venv\Scripts\python -m pytest -q
.\.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000   # binds to localhost only

cd ..\frontend
npm install
npm test
npm run dev        # proxies /api to 127.0.0.1:8000
```

Notes:

- The backend binds to `127.0.0.1` by default and is not published anywhere. The deployed frontend therefore shows NOT CONNECTED.
- Log labels were checked against the live Loki labels endpoint: `namespace`, `app`, `pod`, `container`, `job`. orders-api log lines are plain uvicorn text, not JSON, so the dashboard's level parsing does not apply to them. Promtail and Loki config live in the cluster, not in this repo.
- MTTR and detection time are computed only from timestamps in `drills/results.json`. Until a drill is recorded, the Incidents page reports MTTR as not recorded.
- SLO source of truth is `slo/orders-api.json` (availability objective 0.99). `k8s/alert-rules.yaml` now says "SLO: 99% success" for `OrdersApiHighErrorRate`; it previously said 99.5%. The alert threshold (5% 5xx) is separate from the objective and was not changed.
- The request counter does not count responses from unhandled exceptions, so a 500 caused by an uncaught error does not move `OrdersApiHighErrorRate`. See `docs/AUDIT.md`.
