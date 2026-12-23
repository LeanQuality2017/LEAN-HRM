<#
.SYNOPSIS
Starts the isolated LEAN CUBE HRMS local demo environment (dockerised demo database + demo-only Next.js app).

.DESCRIPTION
- Verifies the dedicated demo database container identity, labels, port binding and live PostgreSQL identity.
- Starts the existing demo database container if it is stopped (never creates, removes or reseeds data).
- Verifies the synthetic demo seed marker exists (never auto-seeds or resets data).
- Launches the app on http://localhost:3001 with explicit demo-only environment overrides loaded from .env.demo,
  an isolated Next.js dist directory (.demo/next) and isolated runtime logs.
- Reuses an already-running verified demo instance and refuses to duplicate servers or touch unrelated processes.
#>
[CmdletBinding()]
param(
  [switch]$NoBrowser,
  [switch]$ShowErrorDialog
)

$ErrorActionPreference = 'Stop'
$script:DemoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$script:RuntimeDir = Join-Path $script:DemoRoot 'local-backup\demo-runtime'
$script:LogFile = Join-Path $script:RuntimeDir 'start-demo.log'
$script:InstanceFile = Join-Path $script:RuntimeDir 'app-instance.json'
$script:StdoutLog = Join-Path $script:RuntimeDir 'app-stdout.log'
$script:StderrLog = Join-Path $script:RuntimeDir 'app-stderr.log'
$script:DemoEnvFile = Join-Path $script:DemoRoot '.env.demo'
$script:DemoUrl = 'http://localhost:3001'
$script:HealthUrl = 'http://127.0.0.1:3001/api/health'
$script:Port = 3001
$script:ContainerName = 'unihr-demo-db'

New-Item -ItemType Directory -Path $script:RuntimeDir -Force | Out-Null

function Write-DemoLog {
  param([string]$Message, [string]$Level = 'INFO')
  $line = "[{0}] [{1}] {2}" -f (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'), $Level, $Message
  Write-Host $line
  try { Add-Content -LiteralPath $script:LogFile -Value $line -Encoding UTF8 } catch { }
}

function Fail-Demo {
  param([string]$Message)
  throw $Message
}

function Read-DemoEnvFile {
  if (-not (Test-Path -LiteralPath $script:DemoEnvFile)) {
    Fail-Demo "Demo environment file '.env.demo' was not found in $($script:DemoRoot)."
  }
  $values = [ordered]@{}
  foreach ($line in Get-Content -LiteralPath $script:DemoEnvFile) {
    $trim = $line.Trim()
    if ($trim.Length -eq 0 -or $trim.StartsWith('#')) { continue }
    $idx = $trim.IndexOf('=')
    if ($idx -lt 1) { continue }
    $key = $trim.Substring(0, $idx).Trim()
    $val = $trim.Substring($idx + 1).Trim()
    if ($val.Length -ge 2 -and (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'")))) {
      $val = $val.Substring(1, $val.Length - 2)
    }
    $values[$key] = $val
  }
  return $values
}

function Invoke-DemoSql {
  param([string]$Sql)
  $output = $Sql | & docker exec -i $script:ContainerName psql -U unihr_demo -d unihr_demo -tA -v ON_ERROR_STOP=1 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Demo database query failed: $($output | Out-String)"
  }
  return ($output | Out-String).Trim()
}

function Test-TcpPort {
  param([string]$TargetHost, [int]$TargetPort, [int]$TimeoutMs = 2000)
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect($TargetHost, $TargetPort, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne($TimeoutMs)) { return $false }
    $client.EndConnect($iar)
    return $true
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

function Ensure-DemoDatabase {
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Fail-Demo 'Docker CLI was not found. Start Docker Desktop and try again.'
  }

  $inspectRaw = & docker inspect $script:ContainerName 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $inspectRaw) {
    Fail-Demo "Demo database container '$($script:ContainerName)' was not found. See docs/DEMO-ENVIRONMENT.md for the initial setup commands."
  }
  $info = @($inspectRaw | ConvertFrom-Json)[0]
  $labels = $info.Config.Labels
  if ([string]$labels.'com.leancube.demo' -ne 'true' -or [string]$labels.'com.leancube.demo.role' -ne 'db') {
    Fail-Demo "Container '$($script:ContainerName)' exists but is not labelled as the LEAN CUBE demo database. Refusing to touch it."
  }

  $bindingProp = $info.HostConfig.PortBindings.PSObject.Properties | Where-Object { $_.Name -eq '5432/tcp' } | Select-Object -First 1
  $binding = $null
  if ($bindingProp) {
    $binding = @($bindingProp.Value) | Where-Object { [string]$_.HostIp -eq '127.0.0.1' -and [string]$_.HostPort -eq '5434' } | Select-Object -First 1
  }
  if (-not $binding) {
    Fail-Demo "Demo database container '$($script:ContainerName)' is not bound exclusively to 127.0.0.1:5434. Refusing to continue."
  }

  if (-not $info.State.Running) {
    Write-DemoLog "Starting demo database container '$($script:ContainerName)'..."
    $startOut = & docker start $script:ContainerName 2>&1
    if ($LASTEXITCODE -ne 0) {
      Fail-Demo "Failed to start demo database container: $($startOut | Out-String)"
    }
  } else {
    Write-DemoLog "Demo database container '$($script:ContainerName)' is already running."
  }

  $deadline = (Get-Date).AddSeconds(60)
  $healthy = $false
  $lastStatus = 'unknown'
  while ((Get-Date) -lt $deadline) {
    $lastStatus = (& docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' $script:ContainerName 2>$null | Out-String).Trim()
    if ($lastStatus -eq 'healthy') { $healthy = $true; break }
    Start-Sleep -Milliseconds 1000
  }
  if (-not $healthy) {
    Fail-Demo "Demo database container did not become healthy within 60 seconds (last status: $lastStatus)."
  }

  if (-not (Test-TcpPort -TargetHost '127.0.0.1' -TargetPort 5434)) {
    Fail-Demo 'The demo database port 127.0.0.1:5434 is not accepting connections.'
  }

  $identity = Invoke-DemoSql "SELECT current_database() || '|' || current_user || '|' || current_setting('port');"
  if ($identity -ne 'unihr_demo|unihr_demo|5432') {
    Fail-Demo "Unexpected live database identity '$identity'. Expected unihr_demo|unihr_demo|5432 inside the demo container. Refusing to start the demo app."
  }

  $failedMigrations = Invoke-DemoSql 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL;'
  if ($failedMigrations -ne '0') {
    Fail-Demo "The demo database has $failedMigrations unfinished or failed migration(s). Resolve migrations before starting the demo."
  }
  $appliedMigrations = Invoke-DemoSql 'SELECT count(*) FROM "_prisma_migrations";'
  if ([int]$appliedMigrations -le 0) {
    Fail-Demo 'The demo database has no applied migrations. Follow docs/DEMO-ENVIRONMENT.md to prepare the demo database.'
  }

  $markerSql = @'
SELECT count(*) FROM "AuditLog"
WHERE "entity" = 'DemoEnvironmentSeed'
  AND "entityId" = 'demo-seed-v1'
  AND "action" = 'SEED_COMPLETED';
'@
  $marker = Invoke-DemoSql $markerSql
  if ($marker -ne '1') {
    Fail-Demo 'The synthetic demo dataset marker is missing. The demo seed is never run automatically on startup. Follow docs/DEMO-ENVIRONMENT.md to run the explicit demo seed command.'
  }

  Write-DemoLog "Verified demo database identity: unihr_demo @ 127.0.0.1:5434 (user unihr_demo, $appliedMigrations applied migrations, 0 failed)."
}

function Read-InstanceRecord {
  if (-not (Test-Path -LiteralPath $script:InstanceFile)) { return $null }
  try {
    return (Get-Content -LiteralPath $script:InstanceFile -Raw | ConvertFrom-Json)
  } catch {
    return $null
  }
}

function Test-DemoNextProcess {
  param([int]$ProcessId)
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
  if (-not $proc) { return $false }
  $cmd = [string]$proc.CommandLine
  if ([string]::IsNullOrWhiteSpace($cmd)) { return $false }
  $rootPrefix = $script:DemoRoot.ToLowerInvariant()
  $cmdLower = $cmd.ToLowerInvariant()
  if (-not $cmdLower.Contains($rootPrefix)) { return $false }
  if (-not $cmdLower.Contains('node_modules')) { return $false }
  if ($cmdLower -notmatch '\bnext\b') { return $false }
  if ($cmdLower -notmatch '\bdev\b') { return $false }
  if ($cmdLower -notmatch '3001') { return $false }
  return $true
}

function Test-ProcessOwnedByRecord {
  param($Record, [int]$ProcessId)
  if (-not $Record -or -not $Record.processId) { return $false }
  $recordedPid = [int]$Record.processId
  $current = $ProcessId
  for ($depth = 0; $depth -lt 6; $depth++) {
    if ($current -le 0) { break }
    if ($current -eq $recordedPid) {
      return (Test-DemoNextProcess -ProcessId $current)
    }
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $current" -ErrorAction SilentlyContinue
    if (-not $proc) { break }
    $parent = [int]$proc.ParentProcessId
    if ($parent -le 0 -or $parent -eq $current) { break }
    $current = $parent
  }
  return $false
}

function Get-ListeningPids {
  param([int]$TargetPort)
  try {
    return @(Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
  } catch {
    return @()
  }
}

function Test-DemoHealth {
  try {
    $resp = Invoke-RestMethod -Uri $script:HealthUrl -TimeoutSec 5 -Method Get
    return ($resp.ok -eq $true -and $resp.db -eq 'up')
  } catch {
    return $false
  }
}

function Test-DemoLoginPage {
  try {
    $res = Invoke-WebRequest -Uri "$($script:DemoUrl)/login" -UseBasicParsing -TimeoutSec 60
    return ($res.StatusCode -eq 200)
  } catch {
    return $false
  }
}

function Open-DemoBrowser {
  if ($NoBrowser) { return }
  Write-DemoLog "Opening $($script:DemoUrl)/login in the default browser."
  Start-Process "$($script:DemoUrl)/login" | Out-Null
}

function Show-DemoLogTail {
  foreach ($path in @($script:StderrLog, $script:StdoutLog)) {
    if (Test-Path -LiteralPath $path) {
      $tail = Get-Content -LiteralPath $path -Tail 15 -ErrorAction SilentlyContinue
      if ($tail) {
        Write-DemoLog "--- $(Split-Path -Leaf $path) (tail) ---" 'ERROR'
        foreach ($line in $tail) { Write-DemoLog ([string]$line) 'ERROR' }
      }
    }
  }
}

function Start-DemoApp {
  $envValues = Read-DemoEnvFile
  foreach ($required in @('NODE_ENV', 'APP_ENV', 'DATABASE_URL', 'NEXTAUTH_SECRET', 'NEXTAUTH_URL')) {
    if (-not $envValues.Contains($required) -or [string]::IsNullOrWhiteSpace([string]$envValues[$required])) {
      Fail-Demo "Demo environment file '.env.demo' is missing required setting '$required'."
    }
  }
  if ([string]$envValues['APP_ENV'] -ne 'local-demo') {
    Fail-Demo "APP_ENV in .env.demo must be 'local-demo'."
  }
  if ([string]$envValues['ENABLE_COMPANY_MAIL'] -ne 'false' -or [string]$envValues['EMAIL_ENABLED'] -ne 'false') {
    Fail-Demo '.env.demo must keep EMAIL_ENABLED=false and ENABLE_COMPANY_MAIL=false for the isolated demo.'
  }
  if ([string]$envValues['DATABASE_URL'] -notmatch '@(127\.0\.0\.1|localhost):5434/unihr_demo(\?|$)') {
    Fail-Demo 'DATABASE_URL in .env.demo does not target the isolated demo database unihr_demo on port 5434.'
  }

  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) { Fail-Demo 'Node.js (node) was not found on PATH.' }
  $nextBin = Join-Path $script:DemoRoot 'node_modules\next\dist\bin\next'
  if (-not (Test-Path -LiteralPath $nextBin)) {
    Fail-Demo "Next.js executable was not found at $nextBin. Run npm install in the project root first."
  }

  $savedEnv = @{}
  foreach ($key in @($envValues.Keys)) {
    $savedEnv[$key] = [System.Environment]::GetEnvironmentVariable($key, 'Process')
  }
  foreach ($key in @('DEMO_DIST_DIR', 'NEXT_TELEMETRY_DISABLED')) {
    if (-not $savedEnv.ContainsKey($key)) {
      $savedEnv[$key] = [System.Environment]::GetEnvironmentVariable($key, 'Process')
    }
  }

  try {
    foreach ($key in @($envValues.Keys)) {
      $value = [string]$envValues[$key]
      if ($key -eq 'MOCK_STORAGE_DIR' -and -not [System.IO.Path]::IsPathRooted($value)) {
        $value = Join-Path $script:DemoRoot $value
      }
      [System.Environment]::SetEnvironmentVariable($key, $value, 'Process')
    }
    if (-not $envValues.Contains('DEMO_DIST_DIR') -or [string]::IsNullOrWhiteSpace([string]$envValues['DEMO_DIST_DIR'])) {
      [System.Environment]::SetEnvironmentVariable('DEMO_DIST_DIR', '.demo/next', 'Process')
    }
    [System.Environment]::SetEnvironmentVariable('NEXT_TELEMETRY_DISABLED', '1', 'Process')

    foreach ($logPath in @($script:StdoutLog, $script:StderrLog)) {
      if (Test-Path -LiteralPath $logPath) { Remove-Item -LiteralPath $logPath -Force -ErrorAction SilentlyContinue }
    }

    $argList = @("`"$nextBin`"", 'dev', '-p', "$($script:Port)", '-H', '127.0.0.1')
    Write-DemoLog "Starting demo-only Next.js app on $($script:DemoUrl) (isolated dist dir .demo/next)..."
    $proc = Start-Process -FilePath $nodeCmd.Source -ArgumentList $argList -WorkingDirectory $script:DemoRoot -RedirectStandardOutput $script:StdoutLog -RedirectStandardError $script:StderrLog -WindowStyle Hidden -PassThru
  } finally {
    foreach ($key in $savedEnv.Keys) {
      $oldValue = $savedEnv[$key]
      if ($null -eq $oldValue) {
        [System.Environment]::SetEnvironmentVariable($key, $null, 'Process')
      } else {
        [System.Environment]::SetEnvironmentVariable($key, [string]$oldValue, 'Process')
      }
    }
  }

  $record = [ordered]@{
    processId = $proc.Id
    port = $script:Port
    url = $script:DemoUrl
    startedAt = (Get-Date).ToString('o')
    appEnv = 'local-demo'
    database = 'unihr_demo'
    databasePort = 5434
  }
  $record | ConvertTo-Json | Set-Content -LiteralPath $script:InstanceFile -Encoding UTF8

  $deadline = (Get-Date).AddSeconds(180)
  $ready = $false
  while ((Get-Date) -lt $deadline) {
    $proc.Refresh()
    if ($proc.HasExited) {
      Show-DemoLogTail
      Fail-Demo "The demo app process exited during startup (exit code $($proc.ExitCode)). See $($script:StderrLog)."
    }
    if (Test-DemoHealth) { $ready = $true; break }
    Start-Sleep -Milliseconds 1000
  }
  if (-not $ready) {
    Show-DemoLogTail
    Fail-Demo "The demo app did not become ready at $($script:HealthUrl) within 180 seconds. See $($script:StderrLog)."
  }

  $loginDeadline = (Get-Date).AddSeconds(120)
  $loginOk = $false
  while ((Get-Date) -lt $loginDeadline) {
    $proc.Refresh()
    if ($proc.HasExited) {
      Show-DemoLogTail
      Fail-Demo "The demo app process exited while loading the login page (exit code $($proc.ExitCode))."
    }
    if (Test-DemoLoginPage) { $loginOk = $true; break }
    Start-Sleep -Milliseconds 1000
  }
  if (-not $loginOk) {
    Show-DemoLogTail
    Fail-Demo "The demo login page at $($script:DemoUrl)/login did not return HTTP 200 in time."
  }

  Write-DemoLog "Demo app is ready (PID $($proc.Id)). Logs: $($script:StdoutLog) / $($script:StderrLog)"
  Open-DemoBrowser
}

try {
  Write-DemoLog '=== LEAN CUBE Demo startup ==='
  Ensure-DemoDatabase

  $listeningPids = Get-ListeningPids -TargetPort $script:Port
  $record = Read-InstanceRecord

  if ($listeningPids.Count -gt 0) {
    $owned = $false
    foreach ($listenerPid in $listeningPids) {
      if (Test-ProcessOwnedByRecord -Record $record -ProcessId ([int]$listenerPid)) {
        $owned = $true
      }
    }
    if (-not $owned) {
      Fail-Demo "Port $($script:Port) is already in use by process(es) $($listeningPids -join ', ') that are not verified as this LEAN CUBE demo instance. Refusing to start a duplicate server or stop an unrelated process."
    }
    if (-not (Test-DemoHealth)) {
      Fail-Demo "The verified demo app process is listening on port $($script:Port) but the health check failed. Run 'Stop LEAN CUBE Demo' and start again. No duplicate server was started."
    }
    Write-DemoLog "Verified demo app instance is already running on $($script:DemoUrl); reusing it without starting a duplicate server."
    Open-DemoBrowser
    exit 0
  }

  if ($record -and $record.processId -and (Test-DemoNextProcess -ProcessId ([int]$record.processId))) {
    Write-DemoLog "A demo app process is still starting (PID $($record.processId)); waiting for it to become ready..."
    $deadline = (Get-Date).AddSeconds(90)
    while ((Get-Date) -lt $deadline) {
      if (Test-DemoHealth) {
        Write-DemoLog "Reusing the starting demo app instance at $($script:DemoUrl)."
        Open-DemoBrowser
        exit 0
      }
      Start-Sleep -Milliseconds 1000
    }
    Fail-Demo "A demo app process (PID $($record.processId)) is running but not ready on port $($script:Port). Run 'Stop LEAN CUBE Demo' and start again."
  }

  if (Test-Path -LiteralPath $script:InstanceFile) {
    Remove-Item -LiteralPath $script:InstanceFile -Force -ErrorAction SilentlyContinue
  }

  Start-DemoApp
  exit 0
} catch {
  $message = $_.Exception.Message
  Write-DemoLog "ERROR: $message" 'ERROR'
  if ($ShowErrorDialog) {
    try {
      Add-Type -AssemblyName System.Windows.Forms
      [System.Windows.Forms.MessageBox]::Show(
        "LEAN CUBE Demo could not start.`n`n$message`n`nDetails: $($script:LogFile)",
        'LEAN CUBE Demo',
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Error
      ) | Out-Null
    } catch { }
  }
  exit 1
}
