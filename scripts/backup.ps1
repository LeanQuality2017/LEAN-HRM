<#
.SYNOPSIS
    Creates a compressed, checksummed pg_dump backup of the UniHR database.

.DESCRIPTION
    Runs pg_dump -Fc inside the PostgreSQL container, copies the archive to the
    host, verifies its size and custom-format header, writes a .sha256 sidecar,
    and prunes old backup pairs.

    A backup that has never been restored is not a backup.
    Verify each new archive with scripts/restore-test.ps1.

    The script is non-interactive and contains no credentials. pg_dump runs
    inside the container over the local Unix socket, so no password is passed
    on the command line or written to disk.
#>
[CmdletBinding()]
param(
    [string]$OutDir = 'X:\backups',

    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')]
    [string]$DbContainer = 'unihr-db',

    [ValidatePattern('^[A-Za-z_][A-Za-z0-9_]*$')]
    [string]$DbUser = 'unihr',

    [ValidatePattern('^[A-Za-z_][A-Za-z0-9_]*$')]
    [string]$DbName = 'unihr',

    [ValidateRange(1, 3650)]
    [int]$KeepDays = 30
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# A valid custom-format dump starts with the ASCII magic "PGDMP". A production
# UniHR dump is far larger than this floor; anything smaller is truncated.
$MinimumDumpBytes = 10240

$dumpPath = $null
$sidecarPath = $null
$tempDump = $null
$tempSidecar = $null
$remotePath = $null
$createdDump = $false
$hash = $null
$length = 0
$removedCount = 0
$exitCode = 0

try {
    if (-not (Get-Command docker -CommandType Application -ErrorAction SilentlyContinue)) {
        throw "docker CLI was not found on PATH."
    }

    $OutDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
    if (Test-Path -LiteralPath $OutDir -PathType Leaf) {
        throw "Output path '$OutDir' is a file, not a directory."
    }
    if (-not (Test-Path -LiteralPath $OutDir -PathType Container)) {
        New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
    }

    $running = (& docker inspect --format '{{.State.Running}}' $DbContainer 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) {
        throw "Container '$DbContainer' was not found (docker inspect failed)."
    }
    if ($running -ne 'true') {
        throw "Container '$DbContainer' is not running."
    }

    $stamp = Get-Date -Format 'yyyyMMdd-HHmmssfff'
    $baseName = "unihr-$DbName-$stamp.dump"
    $dumpPath = Join-Path $OutDir $baseName
    $sidecarPath = "$dumpPath.sha256"
    $tempDump = Join-Path $OutDir ".$baseName.partial"
    $tempSidecar = "$tempDump.sha256"
    $remotePath = '/tmp/unihr-backup.dump'

    # Do not send the dump to a host file through PowerShell. Redirection
    # encodes the stream as text (UTF-16LE in Windows PowerShell 5.1, UTF-8 in
    # PowerShell 7) and corrupts the binary custom-format archive. Keep the
    # bytes inside the container and copy the file with docker cp instead.
    & docker exec $DbContainer rm -f $remotePath
    if ($LASTEXITCODE -ne 0) {
        throw "Could not remove the previous in-container dump '$remotePath' (exit $LASTEXITCODE)."
    }

    & docker exec $DbContainer pg_dump -U $DbUser -Fc --no-password "--file=$remotePath" $DbName
    if ($LASTEXITCODE -ne 0) {
        throw "pg_dump failed in container '$DbContainer' (exit $LASTEXITCODE)."
    }

    & docker cp "${DbContainer}:$remotePath" $tempDump
    if ($LASTEXITCODE -ne 0) {
        throw "docker cp failed while copying the dump to '$tempDump'."
    }

    # The in-container file is no longer needed once the host copy exists.
    & docker exec $DbContainer rm -f $remotePath 2>$null | Out-Null

    if (-not (Test-Path -LiteralPath $tempDump -PathType Leaf)) {
        throw "The copied dump is missing: '$tempDump'."
    }

    $length = (Get-Item -LiteralPath $tempDump).Length
    if ($length -le $MinimumDumpBytes) {
        throw "Dump is only $length bytes (minimum $MinimumDumpBytes); refusing to keep it."
    }

    $header = New-Object byte[] 5
    $stream = [System.IO.File]::OpenRead($tempDump)
    try {
        $read = $stream.Read($header, 0, 5)
    } finally {
        $stream.Dispose()
    }
    if ($read -ne 5 -or [System.Text.Encoding]::ASCII.GetString($header) -ne 'PGDMP') {
        Remove-Item -LiteralPath $tempDump -Force -ErrorAction SilentlyContinue
        throw "The copied archive is corrupt: its first five bytes are not the 'PGDMP' magic."
    }

    $hash = (Get-FileHash -LiteralPath $tempDump -Algorithm SHA256).Hash.ToLowerInvariant()
    $sidecarText = "$hash  $baseName`n"
    [System.IO.File]::WriteAllText($tempSidecar, $sidecarText, (New-Object System.Text.UTF8Encoding($false)))

    # Move only after both the archive and its checksum sidecar are ready, so a
    # failed run never leaves a zero-byte or unchecksummed .dump behind.
    Move-Item -LiteralPath $tempDump -Destination $dumpPath
    $createdDump = $true
    Move-Item -LiteralPath $tempSidecar -Destination $sidecarPath

    $cutoff = (Get-Date).AddDays(-$KeepDays)
    # Only files created by this script are eligible for pruning; unrelated
    # .dump files in OutDir are never removed.
    $oldDumps = Get-ChildItem -LiteralPath $OutDir -Filter 'unihr-*.dump' -File |
        Where-Object { $_.LastWriteTime -lt $cutoff }

    foreach ($oldDump in $oldDumps) {
        $oldSidecar = "$($oldDump.FullName).sha256"
        Remove-Item -LiteralPath $oldDump.FullName -Force
        if (Test-Path -LiteralPath $oldSidecar -PathType Leaf) {
            Remove-Item -LiteralPath $oldSidecar -Force
        }
        $removedCount++
    }

    $sizeMb = [math]::Round($length / 1MB, 2)
    Write-Host ("[backup] OK {0} ({1} MB, sha256 {2}..., pruned {3} pair(s) older than {4} day(s))" -f `
            $dumpPath, $sizeMb, $hash.Substring(0, 12), $removedCount, $KeepDays)
} catch {
    $exitCode = 1
    [Console]::Error.WriteLine("[backup] FAILED: " + $_.Exception.Message)

    # Do not leave a newly created archive without its sidecar.
    if ($createdDump -and $dumpPath -and (Test-Path -LiteralPath $dumpPath) -and
        $sidecarPath -and -not (Test-Path -LiteralPath $sidecarPath)) {
        Remove-Item -LiteralPath $dumpPath -Force -ErrorAction SilentlyContinue
    }
} finally {
    if ($remotePath) {
        & docker exec $DbContainer rm -f -- $remotePath 2>$null | Out-Null
    }
    foreach ($leftover in @($tempDump, $tempSidecar)) {
        if ($leftover -and (Test-Path -LiteralPath $leftover)) {
            Remove-Item -LiteralPath $leftover -Force -ErrorAction SilentlyContinue
        }
    }
}

exit $exitCode
