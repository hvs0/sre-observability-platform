# Outage drill: stop orders-api, confirm OrdersApiDown fires, restore via GitOps, confirm recovery.
# Requires kubectl access to the cluster. Run from any folder.
param(
  [string]$GitopsAppManifest = "..\enterprise-gitops-platform\gitops\argocd\orders-api.yaml"
)

$ErrorActionPreference = "Stop"
$pf = Start-Process kubectl -ArgumentList "-n","monitoring","port-forward","svc/monitoring-kube-prometheus-prometheus","9090:9090" -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 3

function Get-FiringOrdersAlerts {
  ((Invoke-RestMethod "http://127.0.0.1:9090/api/v1/alerts").data.alerts |
    Where-Object { $_.state -eq "firing" -and $_.labels.alertname -like "OrdersApi*" } |
    ForEach-Object { $_.labels.alertname } | Sort-Object -Unique) -join ", "
}

try {
  "Before: firing = [$(Get-FiringOrdersAlerts)]"

  # Pause ArgoCD auto-sync so it does not undo the outage immediately.
  $pausePatch = Join-Path $env:TEMP "argo-pause.json"
  [IO.File]::WriteAllText($pausePatch, '{"spec":{"syncPolicy":{"automated":null}}}', (New-Object Text.UTF8Encoding($false)))
  kubectl -n argocd patch application orders-api --type merge --patch-file $pausePatch | Out-Null
  Remove-Item $pausePatch

  kubectl -n orders scale deployment orders-api --replicas=0 | Out-Null
  "Outage started $(Get-Date -Format HH:mm:ss)"

  $fired = $false
  for ($i = 0; $i -lt 48 -and -not $fired; $i++) {
    Start-Sleep -Seconds 10
    if ((Get-FiringOrdersAlerts) -like "*OrdersApiDown*") { $fired = $true; "OrdersApiDown firing $(Get-Date -Format HH:mm:ss)" }
  }
  if (-not $fired) { throw "OrdersApiDown did not fire within 8 minutes" }

  # Restore by re-applying the GitOps Application (re-enables automated sync).
  kubectl apply -f $GitopsAppManifest | Out-Null
  "Auto-sync restored $(Get-Date -Format HH:mm:ss)"

  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 10
    if ((kubectl -n orders get deploy orders-api -o jsonpath="{.status.readyReplicas}") -eq "3") { break }
  }
  "Ready replicas: $(kubectl -n orders get deploy orders-api -o jsonpath='{.status.readyReplicas}') at $(Get-Date -Format HH:mm:ss)"

  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Seconds 10
    if (-not ((Get-FiringOrdersAlerts) -like "*OrdersApiDown*")) { break }
  }
  "After recovery: firing = [$(Get-FiringOrdersAlerts)] at $(Get-Date -Format HH:mm:ss)"
}
finally {
  Stop-Process -Id $pf.Id -Force -ErrorAction SilentlyContinue
}
