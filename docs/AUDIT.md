# Monitoring audit (local kind cluster `gitops`)

Scope: the monitoring stack and `orders-api` in the local kind cluster only. Nothing here touches the EC2 or Lambda deployments. Audit taken on 2026-12-13 before any change in this repo.

Environment notes:

- `kubectl`, `docker` and `promtool` were not on the PATH of this Windows session. Docker Desktop ships `kubectl.exe` and `docker.exe` in `C:\Program Files\Docker\Docker\resources\bin`. That folder was prepended to PATH for the commands below (`kubectl version --client` gives v1.36.1, server v1.37.0 on kind `kindest/node:v1.37.0`).
- kubeconfig context: `kind-gitops` (the only context in `~/.kube/config`).
- Admin access used port-forward only, bound to 127.0.0.1 (kubectl default):

```powershell
kubectl -n monitoring port-forward svc/monitoring-kube-prometheus-prometheus 9090:9090
kubectl -n monitoring port-forward svc/monitoring-kube-prometheus-alertmanager 9093:9093
kubectl -n monitoring port-forward svc/loki 3100:3100
```

## 1. What exists

Command: `kubectl get pods -A`

- `monitoring`: alertmanager-0, prometheus-0, grafana, kube-prometheus-operator, kube-state-metrics, node-exporter, loki-0, loki-promtail-wz85p. All `Running`.
- `orders`: 3 x `orders-api` pods, `Running`, `1/1`. One pod has 1 restart (earlier, `Completed`).
- `argocd`: all components `Running`. Application `orders-api` is `Synced / Healthy`.
- `kube-system`, `local-path-storage`: `Running`.

Command: `kubectl get servicemonitor -A`, `kubectl get prometheusrule -A`, `kubectl -n monitoring get configmap -l grafana_dashboard=1`

| Object | Present in cluster | Matches repo file |
| --- | --- | --- |
| ServiceMonitor `monitoring/orders-api` | yes | yes (`k8s/servicemonitor.yaml`: namespace `orders`, selector `app: orders-api`, port `http`, path `/metrics`, interval 15s) |
| PrometheusRule `monitoring/orders-api-slo` | yes | yes (4 rules; expressions compared with `kubectl -n monitoring get prometheusrule orders-api-slo -o yaml`) |
| ConfigMap `monitoring/orders-api-dashboard` (label `grafana_dashboard=1`) | yes | yes (JSON parses, uid `orders-api-slo`, 4 panels) |

Command: `kubectl -n orders get svc,deploy,endpoints`

- Service `orders-api` ClusterIP, port `80/TCP` (named `http`, targetPort 8000). Endpoints: 3.
- Deployment `orders-api` 3/3 ready, image `orders-api:local`, `imagePullPolicy: IfNotPresent`.
- Secret `orders-api-db` exists with one key, `DATABASE_URL`. The value was not read or printed.

Command: `kubectl -n monitoring get prometheus -o jsonpath=...`

- Prometheus selectors: `serviceMonitorSelector` and `ruleSelector` are `release: monitoring`. `serviceMonitorNamespaceSelector` is `{}` (all namespaces). The repo's ServiceMonitor and PrometheusRule both carry `release: monitoring`, so both are picked up.

## 2. Prometheus targets

Command: `GET http://127.0.0.1:9090/api/v1/targets`

| job | up | down |
| --- | --- | --- |
| orders-api | 3 | 0 |
| kubelet, coredns, apiserver, node-exporter, kube-state-metrics, grafana, operator, prometheus, alertmanager | all | 0 |
| kube-controller-manager | 0 | 1 |
| kube-etcd | 0 | 1 |
| kube-proxy | 0 | 1 |
| kube-scheduler | 0 | 1 |

- The four `down` targets are kind control-plane components that bind to 127.0.0.1 inside the node container. They are not orders-api and are not part of this work. They produce `TargetDown`, `KubeProxyInstanceUnreachable`, `KubeSchedulerInstanceUnreachable`, `KubeControllerManagerInstanceUnreachable` and `etcdMembersDown` alerts.
- orders-api targets: `orders-api-dcb9b59f8-6mbww` (10.244.0.43:8000), `orders-api-dcb9b59f8-6zb46` (10.244.0.41:8000), `orders-api-dcb9b59f8-xkh77` (10.244.0.42:8000). All `health=up`, `lastError` empty.

## 3. Are orders-api metrics scraped?

Command: `GET /api/v1/query?query=up{namespace="orders",service="orders-api"}` returned 3 series, each value `1`.

Command: `GET /api/v1/query?query=sum by (route,status) (orders_http_requests_total)` returned:

- `route=/metrics status=200` = 446
- `route=/healthz status=200` = 2013

There were no `/orders` series, so the request counter has only seen the scraper and the probes so far. The histogram `orders_http_request_duration_seconds` exists for the same two routes.

Gap found (not yet fixed): see section 6, item 1. A real 500 response from orders-api is not recorded in `orders_http_requests_total`.

## 4. Loki

Command: `GET http://127.0.0.1:3100/loki/api/v1/labels`

```
["app","component","container","filename","instance","job","namespace","node_name","pod","stream"]
```

Command: `GET /loki/api/v1/query_range?query={namespace="orders"}` returned 3 streams, one per pod. Labels present on the orders-api streams:

- `app="orders-api"`
- `namespace="orders"`
- `pod="orders-api-..."`
- `container="orders-api"`
- `job="orders/orders-api"`
- `node_name="gitops-control-plane"`, `stream="stdout"`, `filename=/var/log/pods/...`

The label names `namespace` and `app` that the README listed as assumptions are both real. Log lines are plain uvicorn access lines (`INFO:     10.244.0.1:46350 - "GET /healthz HTTP/1.1" 200 OK`) and a Python traceback for uncaught errors. They are not JSON.

## 5. Alertmanager

- Alertmanager `v0.35.1` is running (`alertmanager-monitoring-kube-prometheus-alertmanager-0`, 2/2).
- Prometheus lists it as active: `http://10.244.0.27:9093/api/v2/alerts`.
- Command: `GET /api/v2/alerts` returned 10 active alerts, all routed to receiver `null`: TargetDown (x4), KubeProxyInstanceUnreachable, KubeSchedulerInstanceUnreachable, KubeControllerManagerInstanceUnreachable, etcdInsufficientMembers, etcdMembersDown, Watchdog.
- Command: `GET /api/v2/receivers` returned only `["null"]`. There is no Slack, email, PagerDuty or webhook receiver. Alerts are received and stored, but nobody is notified.

## 6. Gaps found

1. The request counter misses unhandled exceptions. Reproduced: `POST /orders` with an item containing a NUL byte (`{"item":"a\u0000b","quantity":1}`) returned HTTP 500. The pod log has `psycopg.DataError: PostgreSQL text fields cannot contain NUL (0x00) bytes`. After a 15 s scrape interval, `orders_http_requests_total` had no `status="500"` series and no `POST` route at all. The middleware in `services/orders-api/app/main.py` increments the counter only after `call_next` returns, so an exception skips it. The `OrdersApiHighErrorRate` rule therefore cannot see this class of failure.
2. The SLO target is inconsistent. `k8s/alert-rules.yaml` says `99.5% success` for `OrdersApiHighErrorRate`, and `slo/orders-api.json` says `"objective": 0.99`.
3. Alertmanager has no external receiver (`null` only). Alerts stay inside the cluster.
4. `scripts/outage-drill.ps1` is not ready to run as written on this machine: `kubectl` is not on the PATH, and the auto-sync restore is only reached on the success path, not in `finally`.
5. `drills/` is in `.gitignore`, so a run record cannot be committed without an explicit exception.
6. The Grafana dashboard panel title says `5xx error ratio (SLO < 5%)`, which does not match the 0.99 objective. Only the rule text was in scope for the SLO fix.
7. Sidecar log: `grafana-sc-dashboard` wrote `/tmp/dashboards/orders-api.json` (11:44 UTC), and at 11:41 UTC logged one `sidecar-reload` failure that was not followed up in this audit.

## 7. Commands used for this audit

```powershell
$env:PATH = "C:\Program Files\Docker\Docker\resources\bin;$env:PATH"
kubectl config current-context                      # kind-gitops
kubectl get nodes -o wide
kubectl get pods -A
kubectl get servicemonitor -A ; kubectl get prometheusrule -A
kubectl -n monitoring get configmap -l grafana_dashboard=1
kubectl -n orders get svc,deploy,endpoints,secret   # secret listed by name only
kubectl -n argocd get applications
kubectl -n monitoring get prometheus -o jsonpath='{.items[0].spec.serviceMonitorSelector}'
Invoke-RestMethod http://127.0.0.1:9090/api/v1/targets
Invoke-RestMethod "http://127.0.0.1:9090/api/v1/query?query=up{namespace=`"orders`"}"
Invoke-RestMethod http://127.0.0.1:9093/api/v2/alerts
Invoke-RestMethod http://127.0.0.1:9093/api/v2/receivers
Invoke-RestMethod http://127.0.0.1:3100/loki/api/v1/labels
kubectl -n orders logs -l app=orders-api --since=15m
```
