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
