<#
.SYNOPSIS
Stops only the LEAN CUBE HRMS local demo app process and demo database container. Never deletes demo data.

.DESCRIPTION
- Stops the verified demo-only Next.js app process recorded in local-backup/demo-runtime/app-instance.json.
- Refuses to stop unrelated Node.js processes or any process that does not match this project's demo dev server.
- Stops the labelled demo database container 'unihr-demo-db' only after verifying its demo labels.
- Never removes containers, volumes or data. Demo data remains available for the next start.
#>
[CmdletBinding()]
param(
  [switch]$ShowErrorDialog
)

$ErrorActionPreference = 'Stop'
$script:DemoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$script:RuntimeDir = Join-Path $script:DemoRoot 'local-backup\demo-runtime'
$script:LogFile = Join-Path $script:RuntimeDir 'stop-demo.log'
$script:InstanceFile = Join-Path $script:RuntimeDir 'app-instance.json'
$script:ContainerName = 'unihr-demo-db'
$script:Port = 3001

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

function Get-DescendantProcessIds {
  param([int]$ParentProcessId)
  $all = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
  $result = New-Object System.Collections.Generic.List[int]
  $queue = New-Object System.Collections.Generic.Queue[int]
  $queue.Enqueue($ParentProcessId)
  while ($queue.Count -gt 0) {
    $current = $queue.Dequeue()
    foreach ($proc in $all) {
      if ([int]$proc.ParentProcessId -eq $current -and [int]$proc.ProcessId -ne $current) {
        $childId = [int]$proc.ProcessId
        if (-not $result.Contains($childId)) {
          $result.Add($childId)
          $queue.Enqueue($childId)
        }
      }
    }
  }
  return $result
}

function Stop-DemoApp {
  if (-not (Test-Path -LiteralPath $script:InstanceFile)) {
    Write-DemoLog 'No demo app instance record was found; no Node.js process was stopped.'
    return
  }
  $record = $null
  try {
    $record = Get-Content -LiteralPath $script:InstanceFile -Raw | ConvertFrom-Json
  } catch {
    Remove-Item -LiteralPath $script:InstanceFile -Force -ErrorAction SilentlyContinue
    Write-DemoLog 'The demo app instance record was unreadable and has been removed; no Node.js process was stopped.' 'WARN'
    return
  }

  $recordedPid = 0
  if ($record -and $record.processId) { $recordedPid = [int]$record.processId }
  if ($recordedPid -le 0) {
    Remove-Item -LiteralPath $script:InstanceFile -Force -ErrorAction SilentlyContinue
    return
  }

  $processExists = Get-Process -Id $recordedPid -ErrorAction SilentlyContinue
  if (-not $processExists) {
    Write-DemoLog "Demo app process $recordedPid is not running. Cleaning stale instance record; no unrelated process was stopped."
    Remove-Item -LiteralPath $script:InstanceFile -Force -ErrorAction SilentlyContinue
    return
  }

  if (-not (Test-DemoNextProcess -ProcessId $recordedPid)) {
    Write-DemoLog "PID $recordedPid does not match the verified LEAN CUBE demo Next.js process. Refusing to stop it; remove the stale instance record manually if needed." 'WARN'
    return
  }

  $descendants = @(Get-DescendantProcessIds -ParentProcessId $recordedPid)
  for ($i = $descendants.Count - 1; $i -ge 0; $i--) {
    $childId = $descendants[$i]
    try {
      Stop-Process -Id $childId -Force -ErrorAction SilentlyContinue
    } catch { }
  }
  try {
    Stop-Process -Id $recordedPid -Force -ErrorAction Stop
    Write-DemoLog "Stopped verified demo app process (PID $recordedPid)."
  } catch {
    Write-DemoLog "Demo app process $recordedPid could not be stopped: $($_.Exception.Message)" 'ERROR'
    throw
  }

  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline) {
    if (-not (Get-Process -Id $recordedPid -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 500
  }
  Remove-Item -LiteralPath $script:InstanceFile -Force -ErrorAction SilentlyContinue
}

function Stop-DemoDatabase {
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-DemoLog 'Docker CLI was not found; the demo database container was not touched.' 'WARN'
    return
  }
  $inspectRaw = & docker inspect $script:ContainerName 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $inspectRaw) {
    Write-DemoLog "Demo database container '$($script:ContainerName)' was not found; nothing to stop."
    return
  }
  $info = @($inspectRaw | ConvertFrom-Json)[0]
  $labels = $info.Config.Labels
  if ([string]$labels.'com.leancube.demo' -ne 'true' -or [string]$labels.'com.leancube.demo.role' -ne 'db') {
    Fail-Demo "Container '$($script:ContainerName)' is not labelled as the LEAN CUBE demo database. Refusing to stop it."
  }
  if (-not $info.State.Running) {
    Write-DemoLog "Demo database container '$($script:ContainerName)' is already stopped. Demo data is preserved."
    return
  }
  Write-DemoLog "Stopping demo database container '$($script:ContainerName)' (data volume preserved)..."
  $stopOut = & docker stop --time 20 $script:ContainerName 2>&1
  if ($LASTEXITCODE -ne 0) {
    Fail-Demo "Failed to stop demo database container: $($stopOut | Out-String)"
  }
  Write-DemoLog 'Demo database container stopped. No container, volume or demo data was deleted.'
}

try {
  Write-DemoLog '=== LEAN CUBE Demo shutdown ==='
  Stop-DemoApp
  Stop-DemoDatabase
  Write-DemoLog 'LEAN CUBE Demo stopped. Demo data was preserved; start again with the LEAN CUBE Demo shortcut.'
  exit 0
} catch {
  $message = $_.Exception.Message
  Write-DemoLog "ERROR: $message" 'ERROR'
  if ($ShowErrorDialog) {
    try {
      Add-Type -AssemblyName System.Windows.Forms
      [System.Windows.Forms.MessageBox]::Show(
        "LEAN CUBE Demo could not stop cleanly.`n`n$message`n`nDetails: $($script:LogFile)",
        'Stop LEAN CUBE Demo',
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Error
      ) | Out-Null
    } catch { }
  }
  exit 1
}
