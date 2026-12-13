# Local Grafana Alloy collector (LOCAL DEVELOPMENT DATA ONLY)

This collector runs on the developer PC against the local `kind-gitops` cluster. It sends
metrics and logs to Grafana Cloud so the SRE dashboard can show real local data.

**It is not always-on monitoring.** Data stops when the PC or the kind cluster stops.
It is not deployed to EC2, to production, or to any public host.

## What it collects

| Source | Type | Grafana Cloud label |
|---|---|---|
| `orders-api` Service in `orders` (`/metrics`) | metrics | `job="orders-api"` |
| kube-state-metrics in `monitoring` | metrics | `job="kube-state-metrics"` |
| node-exporter in `monitoring` | metrics | `job="node-exporter"` |
| Pods in `orders` namespace | logs | `namespace`, `pod`, `container` |

Every series and stream carries `environment="LOCAL_DEVELOPMENT_DATA"`.

## Files

- `k8s/alloy-local/alloy.yaml`: ServiceAccount, read-only RBAC, ConfigMap, Deployment.
  It contains **no credentials**.
- The Grafana Cloud token is stored in the Secret `grafana-cloud-token` (key `token`), in the
  `monitoring` namespace. It is created from a local file outside this repository. Never commit it.
- `dashboards/grafana/local-dev-sre-dashboard.json`: the dashboard export.

## Prerequisites

- Docker Desktop running, with the kind cluster `gitops` up.
- `kubectl` context `kind-gitops`.
- A Grafana Cloud access policy with `metrics:write` and `logs:write` only.
- The token saved to a local file outside the repo (example: `%USERPROFILE%\.secrets\grafana-token.txt`).

## Install or refresh

```powershell
$k = "kubectl"   # or the full path to kubectl.exe
$tf = Join-Path $env:USERPROFILE '.secrets\grafana-token.txt'
kubectl --context kind-gitops -n monitoring create secret generic grafana-cloud-token `
  --from-file=token=$tf --dry-run=client -o yaml | kubectl --context kind-gitops apply -f -
kubectl --context kind-gitops apply -f k8s/alloy-local/alloy.yaml
kubectl --context kind-gitops -n monitoring rollout status deploy/alloy-local
```

## Stop and start

```powershell
kubectl --context kind-gitops -n monitoring scale deploy/alloy-local --replicas=0   # stop
kubectl --context kind-gitops -n monitoring scale deploy/alloy-local --replicas=1   # start
```

Stopping Alloy does not affect `orders-api`, ArgoCD or any other workload.

## Verify data is flowing

Check the sent counters (this uses the API proxy, so no port is opened):

```powershell
$pod = kubectl --context kind-gitops -n monitoring get pods -l app.kubernetes.io/name=alloy-local -o 'jsonpath={.items[0].metadata.name}'
kubectl --context kind-gitops get --raw "/api/v1/namespaces/monitoring/pods/$pod:12345/proxy/metrics" |
  Select-String '^prometheus_remote_storage_samples_total|^prometheus_remote_storage_samples_failed_total|^loki_write_sent_entries_total'
```

`samples_failed_total` should stay at 0 and `*_sent_*` should keep rising.

Then open the dashboard in Grafana Cloud and check that the connection tiles read CONNECTED.

## Import the dashboard (first time only)

In Grafana Cloud: Dashboards, then Import, then upload `dashboards/grafana/local-dev-sre-dashboard.json`.
It uses the data sources `grafanacloud-prom` and `grafanacloud-logs`. Check the UIDs match your stack.

## Troubleshooting

- **Tiles show NOT CONNECTED:** the collector is stopped, or the token is wrong. Check the pod and the sent counters.
- **Logs panel empty:** confirm the `loki_write_sent_entries_total` counter is rising. Confirm the relabel rules in the ConfigMap still map `namespace`.
- **401 or 403 in logs:** the token is expired, revoked or lacks write scope. Create a new one in Grafana Cloud and recreate the Secret.
- **Pod stuck in ContainerCreating:** the first image pull (`grafana/alloy:v1.22.1`, about 230 MB) can take several minutes.

## Limits

Grafana Cloud Free limits and the trial-to-Free transition must be checked against current usage.
This integration does not make the dashboard public and does not claim uptime.
