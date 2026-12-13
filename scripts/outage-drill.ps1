# Outage drill: stop orders-api, confirm OrdersApiDown fires, restore via GitOps, confirm recovery.
# Requires kubectl access to the cluster. Run from any folder.
# Appends one JSON record per run to drills/results.json at the repo root. The dashboard API
# reads that file. Timestamps are UTC, second resolution, and are the only basis for MTTR.
param(
  [string]$GitopsAppManifest = "..\enterprise-gitops-platform\gitops\argocd\orders-api.yaml",
  [string]$ResultFile = (Join-Path $PSScriptRoot "..\drills\results.json")
)

$ErrorActionPreference = "Stop"
function Get-UtcStamp { (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ") }

$pf = Start-Process kubectl -ArgumentList "-n","monitoring","port-forward","svc/monitoring-kube-prometheus-prometheus","9090:9090" -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 3

function Get-FiringOrdersAlerts {
  ((Invoke-RestMethod "http://127.0.0.1:9090/api/v1/alerts").data.alerts |
    Where-Object { $_.state -eq "firing" -and $_.labels.alertname -like "OrdersApi*" } |
    ForEach-Object { $_.labels.alertname } | Sort-Object -Unique) -join ", "
}

$record = [ordered]@{
  drill                 = "orders-api outage"
  recorded_at           = $null
  outage_started_at     = $null
  alert_firing_at       = $null
  auto_sync_restored_at = $null
  ready_replicas_at     = $null
  alert_cleared_at      = $null
  ready_replicas        = $null
  result                = "incomplete"
  error                 = $null
}
$failure = $null

try {
  "Before: firing = [$(Get-FiringOrdersAlerts)]"

  # Pause ArgoCD auto-sync so it does not undo the outage immediately.
  $pausePatch = Join-Path $env:TEMP "argo-pause.json"
  [IO.File]::WriteAllText($pausePatch, '{"spec":{"syncPolicy":{"automated":null}}}', (New-Object Text.UTF8Encoding($false)))
  kubectl -n argocd patch application orders-api --type merge --patch-file $pausePatch | Out-Null
  Remove-Item $pausePatch

  kubectl -n orders scale deployment orders-api --replicas=0 | Out-Null
  $record.outage_started_at = Get-UtcStamp
  "Outage started $(Get-Date -Format HH:mm:ss)"

  $fired = $false
  for ($i = 0; $i -lt 48 -and -not $fired; $i++) {
    Start-Sleep -Seconds 10
    if ((Get-FiringOrdersAlerts) -like "*OrdersApiDown*") { $fired = $true; $record.alert_firing_at = Get-UtcStamp; "OrdersApiDown firing $(Get-Date -Format HH:mm:ss)" }
  }
  if (-not $fired) { throw "OrdersApiDown did not fire within 8 minutes" }

  # Restore by re-applying the GitOps Application (re-enables automated sync).
  kubectl apply -f $GitopsAppManifest | Out-Null
  $record.auto_sync_restored_at = Get-UtcStamp
  "Auto-sync restored $(Get-Date -Format HH:mm:ss)"

  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 10
    if ((kubectl -n orders get deploy orders-api -o jsonpath="{.status.readyReplicas}") -eq "3") { break }
  }
  $ready = kubectl -n orders get deploy orders-api -o jsonpath='{.status.readyReplicas}'
  $record.ready_replicas = $ready
  if ($ready -eq "3") { $record.ready_replicas_at = Get-UtcStamp }
  "Ready replicas: $ready at $(Get-Date -Format HH:mm:ss)"

  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Seconds 10
    if (-not ((Get-FiringOrdersAlerts) -like "*OrdersApiDown*")) { $record.alert_cleared_at = Get-UtcStamp; break }
  }
  "After recovery: firing = [$(Get-FiringOrdersAlerts)] at $(Get-Date -Format HH:mm:ss)"

  if ($record.alert_cleared_at -and $record.ready_replicas_at) { $record.result = "passed" }
}
catch {
  $failure = $_
  $record.result = "failed"
  $record.error = $_.Exception.Message
}
finally {
  Stop-Process -Id $pf.Id -Force -ErrorAction SilentlyContinue

  $record.recorded_at = Get-UtcStamp
  $records = @()
  if (Test-Path $ResultFile) { $records = @(Get-Content $ResultFile -Raw | ConvertFrom-Json) }
  $records += [pscustomobject]$record
  New-Item -ItemType Directory -Force -Path (Split-Path $ResultFile) | Out-Null
  [IO.File]::WriteAllText($ResultFile, (ConvertTo-Json -InputObject $records -Depth 5), (New-Object Text.UTF8Encoding($false)))
  "Drill record written to $ResultFile (result: $($record.result))"
}

if ($failure) { throw $failure }
