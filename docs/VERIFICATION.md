# Verification record (local kind cluster `gitops`)

All values below come from runs on 2026-12-13 (UTC). Times are the timestamps shown in the logs. Prometheus was reached through `kubectl port-forward` on 127.0.0.1. Nothing was exposed beyond localhost, and no EC2 or Lambda resource was touched.

## Task 2: real traffic and metrics

Traffic source: `k8s/loadgen-job.yaml` (a Kubernetes Job in namespace `orders`, curlimages/curl, GET requests to `http://orders-api.orders.svc.cluster.local`). Read-only: no POST requests in the load job.

Runs:

- `orders-loadgen-base`: 4 workers for 180 s, about 1,500 requests. Each worker printed `requests sent by this worker: 369-381`.
- `orders-loadgen-latency`: 4 workers for 780 s, started 17:25:57 UTC.

Prometheus query values during the load (2-minute and 5-minute windows as noted):

| time (UTC) | req/s (2m) | p95 seconds, 5m window (rule expression) | 5xx ratio (rule expression) |
| --- | --- | --- | --- |
| 17:26:13 | 1.39 | 0.245 | no data |
| 17:27:15 | 7.09 | 0.250 | no data |
| 17:28:17 | 12.83 | 0.313 | no data |
| 17:29:17 | 17.86 | 0.311 | no data |
| 17:30:17 | 16.73 | 0.281 | no data |
| 17:31:17 | 16.11 | 0.329 | no data |
| 17:32:17 | 16.88 | 0.373 | no data |
| 17:33:17 | 16.07 | 0.413 | no data |
| 17:34:17 | 18.67 | 0.449 | no data |
| 17:35:17 | 17.85 | 0.463 | no data |
| 17:36:18 | 14.92 | 0.471 | no data |
| 17:37:18 | 11.03 | 0.466 | no data |
| 17:38:18 | 9.72 | 0.471 | no data |
| 17:39:19 | 9.04 | 0.460 | no data |
| 17:40:19 | 4.27 | 0.450 | no data |
| 17:41:19 | 1.09 | 0.452 | no data |
| 17:44:21 | 1.09 | 0.241 | no data |
| 17:46:21 | 1.09 | 0.241 | no data |

Load ended about 17:39 UTC. The 2-minute rate settles at about 1.09 req/s after that, which is the kubelet probes on `/healthz` plus the Prometheus scrape of `/metrics`. Those probe requests are counted in the same metric.

Baseline (`orders-loadgen-base`, 2-minute window, around 17:23 UTC): total 5.83 req/s. p95 per route: `/healthz` 0.42 s, `/orders` 0.46 s, `/orders/{order_id}` 0.38 s. Mean latency: `/healthz` 0.171 s, `/orders` 0.185 s, `/orders/{order_id}` 0.160 s.

Error rate: the only status codes counted are 200 and 404 (`/orders/1` returns 404 because the id does not exist). No 5xx series exists, so the 5xx ratio is empty. The gap that causes this is described in the next section.

### Unhandled exceptions are not counted

Test: `POST /orders` with `{"item":"a\u0000b","quantity":1}`, 30 times, 17:27:19 to 17:27:43 UTC. curl returned HTTP 500 on 29 of 30 responses; the 30th line was lost in kubectl's attach output. The app log has:

```
psycopg.DataError: PostgreSQL text fields cannot contain NUL (0x00) bytes
```

Loki counted 30 lines containing ` 500 ` over the last 5 minutes. Prometheus has no `status="500"` series and no `POST` route series. The 5xx ratio rule stays empty. So the live 500 responses are not visible to `OrdersApiHighErrorRate`. The app is in `enterprise-gitops-platform` and is not changed here. The fix belongs in that repo's middleware (count the exception path as a 500 and re-raise).

## Task 3: alerts before, during and after

### OrdersApiDown (from the drill, Task 4)

- Before (17:53:27): `up` sum = 3, `absent(up)` = no series, replicas available = 3, state inactive.
- During (17:55:18): `up` sum = no series, `absent(up)` = 1, state firing. Alertmanager active alert: True.
- After (17:56:05): alert no longer firing. The captured state read `pending` because the new `up` series entered the `for: 1m` window. `up` sum = 2 and replicas available = 0 are scrape lag from the same moment.

### OrdersApiReplicasLow

Method: auto-sync paused, scale to 1, scale to 3, auto-sync restored (`scripts` run from the scratchpad; log in the transcript).

- Before (17:47:40): replicas available = 3, state inactive.
- During (17:47:57): replicas available = 1. State pending until 17:50:19, then firing (the rule's `for` is 2m).
- After (17:52:18): replicas available = 3, state inactive.

### OrdersApiHighLatency

Method: 4 concurrent curl workers for 13 minutes (`orders-loadgen-latency`), then stopped.

- Before (17:25:41): p95 (5m window) = 0.291 s, inactive. The 5-minute window still held the baseline load, so this value is not an idle reading.
- During: p95 first crossed 0.3 s at 17:28, went pending, and fired at 17:36:18 with p95 = 0.471 s. Alertmanager active at 17:36:18.
- After: load stopped about 17:39. p95 = 0.450 at 17:40:19, 0.241 at 17:44:21. Alert inactive from 17:44:21 (Prometheus state) and no longer active in Alertmanager at that time.

Note: at 4 concurrent clients the normal p95 is about 0.4 s, which is above the 300 ms rule. The latency is mostly the database round trip. A Postgres database is set through `DATABASE_URL` (the value was not printed) and there is no Postgres pod in the cluster.

### OrdersApiHighErrorRate

- Before: 5xx ratio = no data. No alert.
- During: 30 NUL-byte POSTs returned HTTP 500 (29 seen by curl, 30 counted in Loki). The counter did not change. The rule value stayed empty and the alert did not fire.
- After: no data, no alert.

Conclusion: this rule cannot fire from the errors the app actually produces, because those errors are not counted. Its expression logic was verified with promtool (below), using synthetic input series that are part of the unit test, not live data.

### Alertmanager receiver

`GET /api/v2/receivers` returns only `["null"]`. Alertmanager received the firing `OrdersApiDown` and `OrdersApiHighLatency` alerts (state active). There is no external receiver configured, so nobody is notified.

## Task 4: failure drill

Source: `scripts/outage-drill.ps1`. Record: `drills/results.json`.

Drill record (second run, passed; the first run failed before touching the cluster because of a `$PSScriptRoot` default-parameter bug, which was fixed):

| step | UTC |
| --- | --- |
| drill started | 17:53:29.872 |
| outage started (scale to 0) | 17:53:29.877 |
| OrdersApiDown firing | 17:55:18.130 |
| Alertmanager has active alert | 17:55:18.590 |
| scale to 3 issued | 17:55:18.626 |
| readyReplicas = 3 | 17:56:05.554 |
| alert cleared | 17:56:05.632 |
| ArgoCD auto-sync restored | 17:56:06.463 |

Durations (seconds): outage to firing 108.253; outage to scale-up 108.749; scale-up to ready 46.928; ready to alert cleared 0.078; MTTR (outage start to alert cleared) 155.755.

Post-drill check: replicas 3 and ready 3, ArgoCD `automated` = `{"prune":true,"selfHeal":true}`.

## Task 5: tests

- `python -m pytest -v tests` gives 11 passed: 8 probe tests (`tests/test_slo_probe.py`), 2 static tests of `k8s/alert-rules.yaml` and the SLO text, and 1 promtool test.
- promtool: `prom/prometheus:v3.17.0` (matches the cluster Prometheus v3.17.0). Run directly on the rules generated from `k8s/alert-rules.yaml`: `Processing test file: orders-api-alerts_test.yaml  SUCCESS` (11 test cases).
- Mutation check: threshold 0.05 changed to 0.1 in a copy. promtool reported `FAILED` on `OrdersApiHighErrorRate fires above 5 percent 5xx` (expected alert missing, value 9.1% below the new threshold). The tests detect a changed threshold.

## Task 6: log pipeline

Labels on orders-api streams (`/loki/api/v1/labels` gives `app, component, container, filename, instance, job, namespace, node_name, pod, stream`). orders-api streams carry `app="orders-api"`, `namespace="orders"`, `container="orders-api"`, `job="orders/orders-api"`, `pod`, `node_name`, `stream`, `filename`.

LogQL results (last 30 minutes at query time):

```
sum by (level) (count_over_time({namespace="orders", app="orders-api"} | regexp "^(?P<level>[A-Z]+):" [30m]))
  level=  (unlabelled traceback lines) count=72
  level=ERROR  count=1
  level=INFO   count=4095

sum by (status) (count_over_time({namespace="orders", app="orders-api"} |= "HTTP/1.1" | regexp "\" (?P<status>[0-9]{3}) " [30m]))
  status=200 count=3384
  status=404 count=682
  status=500 count=1

sum by (pod) (count_over_time({namespace="orders", app="orders-api"} |= "Traceback" [30m]))
  pod=orders-api-dcb9b59f8-xkh77 count=1
```

The logs are plain uvicorn text, not JSON, so the level and status come from regex extraction. The traceback message is `psycopg.DataError: PostgreSQL text fields cannot contain NUL (0x00) bytes`.

## Known gaps and what was not verified

- `OrdersApiHighErrorRate` cannot be shown to fire live; see above. The fix is in `enterprise-gitops-platform`.
- The Grafana dashboard panel `5xx error ratio (SLO < 5%)` still does not match the 0.99 objective. Only the rule text was in scope for this change.
- The alert threshold (5%) is independent of the SLO objective (0.99). It was not changed.
- Four kind control-plane targets (kube-controller-manager, kube-etcd, kube-proxy, kube-scheduler) are down. They are not orders-api.
- The latency SLO (300 ms p95) is not met at 4 concurrent clients with the current database. This is a finding, not a test defect.
- No external alert receiver is configured. Nothing is publicly reachable. Admin access is `kubectl port-forward` only.
