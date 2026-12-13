# sre-observability-platform

SLO definitions and probing for the `orders-api` service in `enterprise-gitops-platform`.

## Status
- Implemented: SLO definition (`slo/orders-api.json`), stdlib-only probe (`probe/slo_probe.py`).
- Tested: 8/8 pytest (`tests/`), plus a live run against a local uvicorn instance of orders-api.
- Not done: metrics pipeline (Prometheus/Grafana), log aggregation, alert rules, containerization. These need Docker and the approvals listed in MASTER_STATUS.md.

## Run
```powershell
# tests (uses the orders-api venv, which has pytest)
..\enterprise-gitops-platform\services\orders-api\.venv\Scripts\python.exe -m pytest -q tests

# probe a running orders-api (start it first)
python probe\slo_probe.py slo\orders-api.json --count 20 --interval 1
```

The probe uses only the Python standard library. It prints JSON with availability, error budget remaining, and p95 latency against the objectives in the SLO file.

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
- Log label names (`namespace`, `app`) and level parsing are assumptions. No Promtail or Loki config is committed in this repo yet.
- MTTR and detection time are computed only from timestamps in `drills/results.json`. Until a drill is recorded, the Incidents page reports MTTR as not recorded.
- Known inconsistency to resolve: `k8s/alert-rules.yaml` says `OrdersApiHighErrorRate` is "SLO: 99.5% success", but `slo/orders-api.json` sets the availability objective to 0.99.
