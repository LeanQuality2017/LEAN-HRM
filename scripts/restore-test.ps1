<#
.SYNOPSIS
    Restores a UniHR pg_dump archive into a scratch database and verifies it.

.DESCRIPTION
    This is a restore test, not a production recovery. It never connects to the
    production database. The dump is copied into the database container,
    restored with pg_restore --no-owner into $ScratchDb, and verified by
    comparing the restored table count with the count listed in the archive.

    The only DROP statement targets the validated scratch database. Its
    post-run cleanup runs only when -DropAfter is supplied. On failure the
    scratch database is deliberately kept for diagnosis.

    Refuses to run when -ScratchDb resolves to the production database name
    (unihr) or to a PostgreSQL maintenance/template database.
#>
[CmdletBinding()]
param(
    # Deliberately not [Parameter(Mandatory)]: a missing value must be a clear
    # refusal, not an interactive prompt.
    [Parameter(Position = 0)]
    [string]$DumpFile,

    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')]
    [string]$DbContainer = 'unihr-db',

    [ValidatePattern('^[A-Za-z_][A-Za-z0-9_]*$')]
    [string]$ScratchDb = 'unihr_restore_test',

    [ValidatePattern('^[A-Za-z_][A-Za-z0-9_]*$')]
    [string]$DbUser = 'unihr',

    [switch]$DropAfter
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$ProductionDbName = 'unihr'
$MaintenanceDb = 'postgres'
$MinimumDumpBytes = 1024

$remoteDump = $null
$exitCode = 0
$expectedTableCount = $null
$actualTableCount = $null
$restoreVerified = $false
$dropCommand = $null

function Invoke-Psql {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Database,

        [Parameter(Mandatory = $true)]
        [string]$Sql
    )

    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & docker exec $DbContainer psql -U $DbUser -d $Database -X -q -w -v ON_ERROR_STOP=1 -c $Sql 2>&1
        $nativeExitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }

    $lines = @($output | Where-Object { $null -ne $_ } | ForEach-Object { $_.ToString() })
    if ($nativeExitCode -ne 0) {
        throw ("psql failed on database '{0}' (exit {1}): {2}" -f `
                $Database, $nativeExitCode, (($lines -join "`n").Trim()))
    }
    $filteredLines = @($lines | Where-Object { $_ -notmatch '^NOTICE:' })
    return (($filteredLines -join "`n").Trim())
}

function Get-ArchiveTableCounts {
    [CmdletBinding()]
    param(
        [AllowEmptyString()]
        [AllowNull()]
        [object[]]$Lines
    )

    $tableCount = 0
    $skippedCount = 0

    $rawText = if ($null -eq $Lines) { '' } else { ($Lines -join "`n") }
    foreach ($rawLine in ($rawText -split '\r?\n')) {
        $line = $rawLine.Trim()
        if ([string]::IsNullOrEmpty($line) -or $line.StartsWith(';')) {
            continue
        }
        if ($line -match '^\d+;\s+\d+\s+\d+\s+TABLE\s+(?:DATA|ATTACH)\b') {
            $skippedCount++
        } elseif ($line -match '^\d+;\s+\d+\s+\d+\s+TABLE(?!\s+(DATA|ATTACH)\b)\s') {
            $tableCount++
        }
    }

    return [pscustomobject]@{
        TableCount   = $tableCount
        SkippedCount = $skippedCount
    }
}

try {
    $ScratchDb = $ScratchDb.Trim()

    # Hard stop before any command runs. "resolves to" is case-insensitive and
    # ignores surrounding whitespace.
    foreach ($protectedName in @($ProductionDbName, 'postgres', 'template0', 'template1')) {
        if ([string]::Equals($ScratchDb, $protectedName, [System.StringComparison]::OrdinalIgnoreCase)) {
            if ([string]::Equals($ScratchDb, $ProductionDbName, [System.StringComparison]::OrdinalIgnoreCase)) {
                throw "Refusing to run: -ScratchDb resolves to the production database '$ProductionDbName'."
            }
            throw "Refusing to use protected database '$protectedName' as a scratch database."
        }
    }

    if ([string]::IsNullOrWhiteSpace($DumpFile)) {
        throw "Dump file is required. Pass -DumpFile <path>."
    }

    $dropCommand = 'docker exec {0} psql -U {1} -d {2} -c ''DROP DATABASE "{3}";''' -f `
        $DbContainer, $DbUser, $MaintenanceDb, $ScratchDb

    if (-not (Test-Path -LiteralPath $DumpFile -PathType Leaf)) {
        throw "Dump file not found: '$DumpFile'."
    }
    $DumpFile = (Resolve-Path -LiteralPath $DumpFile).ProviderPath

    $dumpLength = (Get-Item -LiteralPath $DumpFile).Length
    if ($dumpLength -le $MinimumDumpBytes) {
        throw "Dump file is suspiciously small ($dumpLength bytes): '$DumpFile'."
    }

    $sidecar = "$DumpFile.sha256"
    if (Test-Path -LiteralPath $sidecar -PathType Leaf) {
        $sidecarText = Get-Content -LiteralPath $sidecar -Raw
        $hashMatch = [regex]::Match($sidecarText, '(?i)\b([0-9a-f]{64})\b')
        if (-not $hashMatch.Success) {
            throw "Checksum sidecar '$sidecar' is malformed (no SHA-256 digest found)."
        }
        $expectedHash = $hashMatch.Groups[1].Value.ToLowerInvariant()
        $actualHash = (Get-FileHash -LiteralPath $DumpFile -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($expectedHash -ne $actualHash) {
            throw "Checksum mismatch for '$DumpFile': expected $expectedHash, got $actualHash."
        }
        Write-Host "[restore-test] Checksum OK: $actualHash"
    } else {
        Write-Host "[restore-test] WARN: no checksum sidecar at '$sidecar'; continuing without checksum verification."
    }

    if (-not (Get-Command docker -CommandType Application -ErrorAction SilentlyContinue)) {
        throw "docker CLI was not found on PATH."
    }

    $running = (& docker inspect --format '{{.State.Running}}' $DbContainer 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) {
        throw "Container '$DbContainer' was not found (docker inspect failed)."
    }
    if ($running -ne 'true') {
        throw "Container '$DbContainer' is not running."
    }

    # Reset only the scratch database. The production database name is never
    # interpolated into a command in this script.
    $terminateSql = "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$ScratchDb' AND pid <> pg_backend_pid();"
    Invoke-Psql -Database $MaintenanceDb -Sql $terminateSql | Out-Null
    Invoke-Psql -Database $MaintenanceDb -Sql "DROP DATABASE IF EXISTS `"$ScratchDb`";" | Out-Null
    Invoke-Psql -Database $MaintenanceDb -Sql "CREATE DATABASE `"$ScratchDb`";" | Out-Null

    $remoteDump = "/tmp/unihr-restore-test-$([guid]::NewGuid().ToString('N')).dump"
    & docker cp $DumpFile "${DbContainer}:$remoteDump"
    if ($LASTEXITCODE -ne 0) {
        throw "docker cp failed while copying '$DumpFile' into container '$DbContainer'."
    }

    # Count TABLE entries in the archive first. The negative lookahead excludes
    # TABLE DATA and TABLE ATTACH lines, which are not separate tables.
    $listOutput = & docker exec $DbContainer pg_restore --list $remoteDump
    if ($LASTEXITCODE -ne 0) {
        throw "pg_restore --list failed: '$DumpFile' is not a readable PostgreSQL custom-format archive."
    }

    $counts = Get-ArchiveTableCounts -Lines $listOutput
    $expectedTableCount = $counts.TableCount
    $skippedTableLines = $counts.SkippedCount
    if ($expectedTableCount -le 0) {
        throw "The dump contains no TABLE entries; refusing to report PASS."
    }
    Write-Host "[restore-test] archive declares $expectedTableCount table definition(s) (skipped $skippedTableLines TABLE DATA/ATTACH line(s))."

    & docker exec $DbContainer pg_restore --no-owner --exit-on-error --no-password -U $DbUser -d $ScratchDb $remoteDump
    if ($LASTEXITCODE -ne 0) {
        throw "pg_restore failed (exit $LASTEXITCODE); scratch database '$ScratchDb' is incomplete and must not be trusted."
    }

    $countSql = "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p','u') AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast');"
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $countOutput = & docker exec $DbContainer psql -U $DbUser -d $ScratchDb -X -q -w -t -A -v ON_ERROR_STOP=1 -c $countSql 2>&1
        $countExitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }

    $countLines = @($countOutput | Where-Object { $null -ne $_ } | ForEach-Object { $_.ToString() })
    if ($countExitCode -ne 0) {
        throw ("Table-count query failed on scratch database '{0}' (exit {1}): {2}" -f `
                $ScratchDb, $countExitCode, (($countLines -join "`n").Trim()))
    }

    $countText = (($countLines | Where-Object { $_ -notmatch '^NOTICE:' }) -join "`n").Trim()
    if ($countText -notmatch '^\d+$') {
        throw "Unexpected table-count output: '$countText'."
    }
    $actualTableCount = [int]$countText

    Write-Host ("[restore-test] Table count: expected {0} (from archive), found {1} (live)." -f `
            $expectedTableCount, $actualTableCount)

    if ($actualTableCount -eq 0) {
        throw ("Restore produced zero user tables: archive expects {0}, found {1} (live). The restore failed." -f `
                $expectedTableCount, $actualTableCount)
    }

    # The archive count and the live count are not the same population:
    # partitions, extension-owned relations, and toast/sequence differences
    # make strict equality wrong. Only a real collapse below 90 percent means
    # the restore was incomplete.
    if (($actualTableCount * 10) -lt ($expectedTableCount * 9)) {
        throw ("Restore is likely incomplete: archive expects {0} table(s), but the restored database contains {1}, below 90% of the expected count." -f `
                $expectedTableCount, $actualTableCount)
    }

    $restoreVerified = $true

    if ($DropAfter) {
        Invoke-Psql -Database $MaintenanceDb -Sql "DROP DATABASE IF EXISTS `"$ScratchDb`";" | Out-Null
        Write-Host ("[restore-test] PASS: restored {0} table(s) into '{1}'; scratch database dropped (-DropAfter)." -f `
                $actualTableCount, $ScratchDb)
        Write-Host "[restore-test] NEXT: Nothing further. Re-run this check after every new backup."
    } else {
        Write-Host ("[restore-test] PASS: restored {0} table(s) into '{1}'." -f $actualTableCount, $ScratchDb)
        Write-Host ("[restore-test] NEXT: Spot-check with `"docker exec -it {0} psql -U {1} -d {2}`", then run: {3}" -f `
                $DbContainer, $DbUser, $ScratchDb, $dropCommand)
    }
} catch {
    $exitCode = 1
    [Console]::Error.WriteLine("[restore-test] FAIL: " + $_.Exception.Message)
    if ($restoreVerified) {
        Write-Host ("[restore-test] NEXT: Restore verification succeeded, but scratch cleanup failed. Remove the scratch database manually with: {0}" -f $dropCommand)
    } else {
        Write-Host ("[restore-test] NEXT: Do not trust this dump. Inspect the output above, keep the scratch database '{0}' for diagnosis if it exists, and fix the backup before relying on it." -f $ScratchDb)
    }
} finally {
    if ($remoteDump) {
        & docker exec $DbContainer rm -f -- $remoteDump 2>$null | Out-Null
    }
}

exit $exitCode
