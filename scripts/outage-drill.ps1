# Outage drill for orders-api on the LOCAL kind cluster only.
#
# Sequence:
#   1. Check the kubectl context is kind-gitops. Record the Prometheus values before the drill.
#   2. Pause ArgoCD auto-sync for orders-api if it is on (remembered, restored in finally).
#   3. Record drill start, then scale orders-api to 0 replicas in namespace orders.
#   4. Poll Prometheus until OrdersApiDown is firing, and check Alertmanager has it too.
#   5. Scale orders-api back to 3 replicas and wait for readyReplicas = 3.
#   6. Poll Prometheus until OrdersApiDown is no longer firing.
#   7. In finally: make sure replicas are 3, restore ArgoCD auto-sync, stop port-forwards,
#      and append one record to drills/results.json.
#
# Safety: refuses to run unless the current kubectl context is kind-gitops. It does not touch EC2 or Lambda.
# Timestamps are UTC with millisecond precision. MTTR = outage_started_at -> alert_cleared_at
# (the same fields that backend/app/drills.py reads).

[CmdletBinding()]
param(
  [string]$Context = "kind-gitops",
  [string]$Namespace = "orders",
  [string]$Deployment = "orders-api",
  [int]$TargetReplicas = 3,
  [string]$ResultFile = "",
  [int]$FiringTimeoutSeconds = 480,
  [int]$ReadyTimeoutSeconds = 300,
  [int]$ResolveTimeoutSeconds = 480
)

$ErrorActionPreference = "Stop"
if (-not $ResultFile) {
  $here = Split-Path -Parent $MyInvocation.MyCommand.Path
  $ResultFile = Join-Path $here "..\drills\results.json"
}
$AlertName = "OrdersApiDown"
$PromUrl = "http://127.0.0.1:9090"
$AmUrl = "http://127.0.0.1:9093"

function Get-UtcStamp { [DateTime]::UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ") }
function Get-Seconds([string]$from, [string]$to) {
  if (-not $from -or -not $to) { return $null }
  [math]::Round(([DateTimeOffset]::Parse($to).UtcDateTime - [DateTimeOffset]::Parse($from).UtcDateTime).TotalSeconds, 3)
}
function Write-Step([string]$text) { Write-Host ("[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $text) }

# kubectl: use PATH if present, otherwise the copy shipped with Docker Desktop.
$kubectlCmd = Get-Command kubectl -ErrorAction SilentlyContinue
if ($kubectlCmd) { $script:Kubectl = $kubectlCmd.Source }
else {
  $dockerBin = Join-Path $env:ProgramFiles "Docker\Docker\resources\bin\kubectl.exe"
  if (-not (Test-Path $dockerBin)) { throw "kubectl not found on PATH or at $dockerBin" }
  $script:Kubectl = $dockerBin
}

# Pass kubectl arguments as one array, e.g. Invoke-Kube @('-n','orders','get','deploy','orders-api').
function Invoke-Kube([string[]]$KArgs) {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"   # kubectl writes warnings to stderr; do not turn them into exceptions
  try { $out = & $script:Kubectl @KArgs 2>&1; $code = $LASTEXITCODE }
  finally { $ErrorActionPreference = $prev }
  $text = (@($out) | ForEach-Object { "$_" }) -join "`n"
  if ($code -ne 0) { throw "kubectl $($KArgs -join ' ') failed (exit $code): $text" }
  return $text.Trim()
}

function Get-PromValue([string]$query) {
  $res = @((Invoke-RestMethod "$PromUrl/api/v1/query" -Body @{ query = $query }).data.result)
  if ($res.Count -eq 0) { return "no series" }
  return (($res | ForEach-Object { $_.value[1] }) -join ",")
}

function Get-AlertState {
  $alerts = @((Invoke-RestMethod "$PromUrl/api/v1/alerts").data.alerts | Where-Object { $_.labels.alertname -eq $AlertName })
  if (@($alerts | Where-Object { $_.state -eq "firing" }).Count -gt 0) { return "firing" }
  if (@($alerts | Where-Object { $_.state -eq "pending" }).Count -gt 0) { return "pending" }
  return "inactive"
}

function Get-Observation {
  [ordered]@{
    captured_at          = Get-UtcStamp
    up_orders_api        = Get-PromValue 'sum(up{namespace="orders",service="orders-api"})'
    absent_up_orders_api = Get-PromValue 'absent(up{namespace="orders",service="orders-api"})'
    replicas_available   = Get-PromValue 'kube_deployment_status_replicas_available{namespace="orders",deployment="orders-api"}'
    ordersapi_down_state = Get-AlertState
  }
}

function Test-AlertmanagerHasAlert {
  try {
    $am = @(Invoke-RestMethod "$AmUrl/api/v2/alerts?active=true")
    return [bool]@($am | Where-Object { $_.labels.alertname -eq $AlertName -and $_.status.state -eq "active" }).Count
  } catch { return "error: $($_.Exception.Message)" }
}

# --- state for the record -----------------------------------------------------
$record = [ordered]@{
  drill                    = "orders-api outage"
  context                  = $null
  recorded_at              = $null
  drill_started_at         = $null
  outage_started_at        = $null
  alert_firing_at          = $null
  alertmanager_received_at = $null
  scale_up_issued_at       = $null
  auto_sync_paused         = $false
  auto_sync_restored_at    = $null
  ready_replicas_at        = $null
  alert_cleared_at         = $null
  ready_replicas           = $null
  durations_seconds        = $null
  observations             = [ordered]@{}
  result                   = "incomplete"
  error                    = $null
}
$pfProc = $null
$pfAm = $null
$autoSyncOriginal = ""
$replicasTouched = $false
$failure = $null

try {
  # Safety guard: this drill only runs against the local kind cluster.
  $record.context = Invoke-Kube @('config', 'current-context')
  if ($record.context -ne $Context) { throw "refusing to run: kubectl context is '$($record.context)', expected '$Context'" }

  $pfProc = Start-Process -FilePath $script:Kubectl -ArgumentList "-n","monitoring","port-forward","svc/monitoring-kube-prometheus-prometheus","9090:9090" -PassThru -WindowStyle Hidden -RedirectStandardError (Join-Path $env:TEMP "outage-drill-pf-prom.log")
  $pfAm = Start-Process -FilePath $script:Kubectl -ArgumentList "-n","monitoring","port-forward","svc/monitoring-kube-prometheus-alertmanager","9093:9093" -PassThru -WindowStyle Hidden -RedirectStandardError (Join-Path $env:TEMP "outage-drill-pf-am.log")
  $promReady = $false
  for ($i = 0; $i -lt 30 -and -not $promReady; $i++) {
    Start-Sleep -Seconds 1
    try { $promReady = ((Invoke-WebRequest "$PromUrl/-/ready" -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200) } catch { }
  }
  if (-not $promReady) { throw "Prometheus port-forward did not become ready on $PromUrl" }
  Write-Step "Prometheus reachable on $PromUrl (local port-forward)"

  $record.observations["before"] = Get-Observation
  $before = $record.observations["before"]
  Write-Step "Before: $AlertName state = $($before.ordersapi_down_state), up sum = $($before.up_orders_api), replicas_available = $($before.replicas_available)"
  if ($before.ordersapi_down_state -ne "inactive") { throw "$AlertName is already $($before.ordersapi_down_state); refusing to start a drill" }

  # Pause ArgoCD auto-sync only if it is currently on. Restored in finally.
  $autoSyncOriginal = Invoke-Kube @('-n', 'argocd', 'get', 'application', $Deployment, '-o', 'jsonpath={.spec.syncPolicy.automated}')
  if ($autoSyncOriginal) {
    $pausePatch = Join-Path $env:TEMP "argo-pause.json"
    [IO.File]::WriteAllText($pausePatch, '{"spec":{"syncPolicy":{"automated":null}}}', (New-Object Text.UTF8Encoding($false)))
    Invoke-Kube @('-n', 'argocd', 'patch', 'application', $Deployment, '--type', 'merge', '--patch-file', $pausePatch) | Out-Null
    Remove-Item $pausePatch -ErrorAction SilentlyContinue
    $record.auto_sync_paused = $true
    Write-Step "ArgoCD auto-sync paused (original automated: $autoSyncOriginal)"
  }

  $record.drill_started_at = Get-UtcStamp
  Write-Step "Drill started"

  $record.outage_started_at = Get-UtcStamp
  $replicasTouched = $true
  Invoke-Kube @('-n', $Namespace, 'scale', 'deployment', $Deployment, '--replicas=0') | Out-Null
  Write-Step "Scaled $Deployment to 0 in $Namespace (outage started)"

  # Wait for OrdersApiDown to fire.
  $deadline = (Get-Date).AddSeconds($FiringTimeoutSeconds)
  while ((Get-AlertState) -ne "firing" -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 5 }
  if ((Get-AlertState) -ne "firing") { throw "$AlertName did not fire within $FiringTimeoutSeconds s" }
  $record.alert_firing_at = Get-UtcStamp
  $record.observations["during"] = Get-Observation
  $amSeen = Test-AlertmanagerHasAlert
  if ($amSeen -eq $true) { $record.alertmanager_received_at = Get-UtcStamp }
  $record.observations["during"]["alertmanager_has_active_alert"] = "$amSeen"
  Write-Step "$AlertName firing. during: up sum = $($record.observations['during'].up_orders_api), absent(up) = $($record.observations['during'].absent_up_orders_api), Alertmanager has it: $amSeen"

  # Scale back up.
  $record.scale_up_issued_at = Get-UtcStamp
  Invoke-Kube @('-n', $Namespace, 'scale', 'deployment', $Deployment, "--replicas=$TargetReplicas") | Out-Null
  Write-Step "Scaled $Deployment to $TargetReplicas"

  $deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
  do {
    Start-Sleep -Seconds 5
    $readyNow = Invoke-Kube @('-n', $Namespace, 'get', 'deployment', $Deployment, '-o', 'jsonpath={.status.readyReplicas}')
  } while ($readyNow -ne "$TargetReplicas" -and (Get-Date) -lt $deadline)
  $record.ready_replicas = $readyNow
  if ($readyNow -ne "$TargetReplicas") { throw "readyReplicas is '$readyNow', expected $TargetReplicas" }
  $record.ready_replicas_at = Get-UtcStamp
  Write-Step "readyReplicas = $readyNow"

  # Wait for the alert to clear.
  $deadline = (Get-Date).AddSeconds($ResolveTimeoutSeconds)
  while ((Get-AlertState) -eq "firing" -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 5 }
  if ((Get-AlertState) -eq "firing") { throw "$AlertName still firing after $ResolveTimeoutSeconds s" }
  $record.alert_cleared_at = Get-UtcStamp
  $record.observations["after"] = Get-Observation
  Write-Step "$AlertName cleared. after: up sum = $($record.observations['after'].up_orders_api), replicas_available = $($record.observations['after'].replicas_available)"

  $record.durations_seconds = [ordered]@{
    outage_to_alert_firing    = Get-Seconds $record.outage_started_at $record.alert_firing_at
    outage_to_scale_up_issued = Get-Seconds $record.outage_started_at $record.scale_up_issued_at
    scale_up_to_ready         = Get-Seconds $record.scale_up_issued_at $record.ready_replicas_at
    ready_to_alert_cleared    = Get-Seconds $record.ready_replicas_at $record.alert_cleared_at
    mttr_outage_to_cleared    = Get-Seconds $record.outage_started_at $record.alert_cleared_at
  }
  $record.result = "passed"
}
catch {
  $failure = $_
  $record.result = "failed"
  $record.error = $_.Exception.Message
  Write-Step "FAILED: $($_.Exception.Message)"
}
finally {
  # If the drill stopped midway, put orders-api back to the target replica count.
  if ($replicasTouched -and $record.context -eq $Context -and $record.ready_replicas -ne "$TargetReplicas") {
    try {
      Invoke-Kube @('-n', $Namespace, 'scale', 'deployment', $Deployment, "--replicas=$TargetReplicas") | Out-Null
      Write-Step "Safety restore: scaled $Deployment to $TargetReplicas"
    } catch { Write-Step "Safety restore FAILED: $($_.Exception.Message)" }
  }

  # Restore ArgoCD auto-sync to the value it had before the drill.
  if ($record.auto_sync_paused) {
    try {
      $restorePatch = Join-Path $env:TEMP "argo-restore.json"
      [IO.File]::WriteAllText($restorePatch, ('{"spec":{"syncPolicy":{"automated":' + $autoSyncOriginal + '}}}'), (New-Object Text.UTF8Encoding($false)))
      Invoke-Kube @('-n', 'argocd', 'patch', 'application', $Deployment, '--type', 'merge', '--patch-file', $restorePatch) | Out-Null
      Remove-Item $restorePatch -ErrorAction SilentlyContinue
      $record.auto_sync_restored_at = Get-UtcStamp
      Write-Step "ArgoCD auto-sync restored"
    } catch {
      Write-Step "ArgoCD auto-sync restore FAILED: $($_.Exception.Message)"
      $record.result = "failed"
      $record.error = "auto-sync restore failed: $($_.Exception.Message)"
    }
  }

  if ($pfProc) { Stop-Process -Id $pfProc.Id -Force -ErrorAction SilentlyContinue }
  if ($pfAm) { Stop-Process -Id $pfAm.Id -Force -ErrorAction SilentlyContinue }

  $record.recorded_at = Get-UtcStamp
  $resultPath = [IO.Path]::GetFullPath($ResultFile)  # set near the top of the script
  $records = @()
  if (Test-Path $resultPath) { $records = @(Get-Content $resultPath -Raw | ConvertFrom-Json) }
  $records += [pscustomobject]$record
  New-Item -ItemType Directory -Force -Path (Split-Path $resultPath) | Out-Null
  [IO.File]::WriteAllText($resultPath, (ConvertTo-Json -InputObject $records -Depth 8), (New-Object Text.UTF8Encoding($false)))
  Write-Step "Drill record written to $resultPath (result: $($record.result))"
}

if ($failure) { throw $failure }
