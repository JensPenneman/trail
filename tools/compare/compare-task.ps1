<#
.SYNOPSIS
  The comparer's task on the home server (Windows PowerShell 5.1, Docker Desktop). It only starts
  containers, moves bytes and cleans up: every decision lies in export.sql, p2-role.sql and
  the shadow's own program. This round has two modes; the hourly ones come with the judge.

.DESCRIPTION
  -Seed   The whole export of production, written under the read-only role into a throwaway
          Docker volume, then piped from a container without a network into the shadow's import.
          The volume and the stage containers are removed on every path.
  -Sweep  What a killed run left behind (stage containers, volumes of a dead process) is removed;
          meant for the logon and start-up of the account, so it waits for Docker's engine.

  Every server value is an environment variable of the account that runs the task; the repository
  names them and holds no value. A run is told apart from a dead one by its mark: the process id
  and the HMAC-SHA-256 of its start time under the mark key (written by p2-secret.ts).
#>
[CmdletBinding()]
param([switch]$Seed, [switch]$Sweep)

$ErrorActionPreference = 'Stop'
if ([bool]$Seed -eq [bool]$Sweep) { throw 'name exactly one mode: -Seed or -Sweep' }

$StageNames = 'compare-stage-counts', 'compare-stage-df', 'compare-stage-export', 'compare-stage-import'
$OwnerLabel = 'compare.owner'
# the kinds of the export's `end` line, with the variable that holds T24's bytes per line of each
$Kinds = 'person', 'device', 'position', 'visit', 'trip', 'event', 'reject', 'log', 'outbox'
$Names = @('PSQL_IMAGE', 'PRODUCTION_DB_NETWORK', 'PRODUCTION_DB_HOST', 'PRODUCTION_DB_NAME',
  'COMPARE_ROLE', 'COMPARE_DIR', 'COMPARE_SECRET_DIR', 'COMPARE_STATE_DIR', 'COMPARE_EXPORT_LABEL',
  'SHADOW_APP_CONTAINER', 'SHADOW_IMPORT_COMMAND', 'DOCKER_DISK_DRIVE', 'COMPARE_DISK_FLOOR_GB',
  'COMPARE_RECORDS_PER_HOUR_ROW', 'COMPARE_SHADOW_BYTES_PER_HOUR_ROW')
$Names += $Kinds | ForEach-Object { 'COMPARE_LINE_BYTES_' + $_.ToUpper() }
$Config = @{}
foreach ($name in $Names) {
  $value = [Environment]::GetEnvironmentVariable($name)
  # the values reach a cmd.exe line: none may carry a character cmd.exe or a quote would read
  if (-not $value -or $value -match '["&|<>^%!\r\n]') { throw "variable $name is missing or unusable" }
  $Config[$name] = $value
}
$LogFile = Join-Path $Config.COMPARE_STATE_DIR 'seed.log'
$LockFile = Join-Path $Config.COMPARE_STATE_DIR 'run.lock'
$dockerRc = 0

function Write-Log {
  # codes and counts only, the time cut to the hour
  param([string]$Message)
  $line = '{0:yyyy-MM-ddTHH}Z {1}' -f (Get-Date).ToUniversalTime(), $Message
  Write-Host $line
  Add-Content -LiteralPath $LogFile -Value $line
}

function Invoke-Docker {
  # PowerShell 5.1 turns a native command's stderr into errors: lowered around the call, success
  # is the exit code alone, left in $script:dockerRc. Returns the stdout lines.
  param([string[]]$DockerArgs)
  $saved = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = @(& docker @DockerArgs 2>$null)
    $script:dockerRc = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $saved
  }
  return , @($out | ForEach-Object { "$_" })
}

function Get-Mark {
  param([string]$Value)
  $hex = (Get-Content -LiteralPath (Join-Path $Config.COMPARE_SECRET_DIR 'mark-key') -Raw).Trim()
  $key = [byte[]](0..31 | ForEach-Object { [Convert]::ToByte($hex.Substring(2 * $_, 2), 16) })
  $hmac = New-Object System.Security.Cryptography.HMACSHA256 -ArgumentList (, $key)
  return ([BitConverter]::ToString($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes($Value))) -replace '-').ToLower()
}

function Get-ProcessMark {
  # '<id>.<mark>' of a live process, $null when there is none
  param([int]$ProcessId)
  $process = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  if (-not $process) { return $null }
  return '{0}.{1}' -f $ProcessId, (Get-Mark ('{0}|{1}' -f $ProcessId, $process.StartTime.ToUniversalTime().Ticks))
}

function Test-Live {
  param([string]$Owner)
  return ($Owner -match '^(\d+)\.[0-9a-f]{64}$') -and ($Owner -eq (Get-ProcessMark ([int]$Matches[1])))
}

function Enter-RunLock {
  # the file is created in one step that fails when it exists (two runs that start together cannot
  # both get it); it holds the mark of the run; the lock of a dead process is deleted and taken once more
  foreach ($attempt in 1, 2) {
    try {
      $stream = [IO.File]::Open($LockFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::Read)
      try {
        $bytes = [Text.Encoding]::ASCII.GetBytes($RunMark)
        $stream.Write($bytes, 0, $bytes.Length)
      } finally { $stream.Dispose() }
      return $true
    } catch [IO.IOException] {
      if (-not (Test-Path -LiteralPath $LockFile)) { continue }
    }
    $holder = try { (Get-Content -LiteralPath $LockFile -Raw -ErrorAction Stop) } catch { $null }
    # a file that is empty is one whose run is writing its mark; an unreadable one is held
    if ($null -eq $holder -or -not $holder.Trim()) {
      if ((Get-Item -LiteralPath $LockFile).LastWriteTime -gt (Get-Date).AddMinutes(-1)) { return $false }
    } elseif (Test-Live $holder.Trim()) { return $false }
    Write-Log 'a lock of a dead run was broken'
    Remove-Item -LiteralPath $LockFile -Force
  }
  return $false
}

function Invoke-Stage {
  # one stage container: a fixed name, section 7's flags, the mounts and command it is given
  param([string]$Name, [string]$Network, [string[]]$Mounts, [string[]]$Command)
  $flags = '--rm', '--name', $Name, '--network', $Network, '--log-driver', 'none', '--read-only',
    '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--memory', '256m'
  $mountFlags = $Mounts | ForEach-Object { '--mount'; $_ }
  return , (Invoke-Docker (@('run') + $flags + $mountFlags + @($Config.PSQL_IMAGE) + $Command))
}

function Get-Mounts {
  param([switch]$Secret)
  $mounts = @("type=bind,source=$($Config.COMPARE_DIR),target=/compare,readonly")
  if ($Secret) { $mounts += "type=bind,source=$($Config.COMPARE_SECRET_DIR),target=/secret,readonly" }
  return , $mounts
}

function Invoke-Psql {
  # export.sql in one mode under the role; the password file is copied where libpq accepts it
  param([string]$Name, [string]$Mode, [string[]]$ExtraMounts = @(), [string]$Output = '')
  $out = if ($Output) { " -o $Output" } else { '' }
  $psql = "cp /secret/pgpass /tmp/pgpass && chmod 600 /tmp/pgpass && PGPASSFILE=/tmp/pgpass psql -X -q" +
    " -h $($Config.PRODUCTION_DB_HOST) -U $($Config.COMPARE_ROLE) -d $($Config.PRODUCTION_DB_NAME)" +
    " -v mode=$Mode -f /compare/export.sql$out"
  return , (Invoke-Stage $Name $Config.PRODUCTION_DB_NETWORK ((Get-Mounts -Secret) + $ExtraMounts) @('sh', '-c', $psql))
}

function Invoke-Sweep {
  # called with the run lock: no other run lives, so every stage container is a leftover
  foreach ($name in $StageNames) { $null = Invoke-Docker @('rm', '-f', $name) }
  $volumes = Invoke-Docker @('volume', 'ls', '--filter', "label=$($Config.COMPARE_EXPORT_LABEL)", '--format', '{{.Name}}|{{.Labels}}')
  if ($dockerRc -ne 0) { throw 'the volumes cannot be listed' }
  foreach ($row in $volumes) {
    $name, $labels = "$row".Split('|', 2)
    $owner = if ($labels -match "$OwnerLabel=([^,]+)") { $Matches[1] } else { '' }
    if (-not (Test-Live $owner)) { $null = Invoke-Docker @('volume', 'rm', '-f', $name) }
  }
}

function Test-Room {
  # the seed's free-space check (the note, 6.2): the export's volume and the shadow's growth must
  # fit in Docker's disk, and the drive must keep COMPARE_DISK_FLOOR_GB free after the growth
  $counts = Invoke-Psql 'compare-stage-counts' 'counts'
  if ($dockerRc -ne 0) { return 15 }
  $end = ($counts | Select-Object -Last 1 | ConvertFrom-Json).counts
  $lineBytes = ($Kinds | ForEach-Object { [double]$end.$_ * [double]$Config['COMPARE_LINE_BYTES_' + $_.ToUpper()] } | Measure-Object -Sum).Sum
  $records = [double]$end.position + $end.visit + $end.trip + $end.event
  $growth = 1.5 * $lineBytes + $records / [double]$Config.COMPARE_RECORDS_PER_HOUR_ROW * [double]$Config.COMPARE_SHADOW_BYTES_PER_HOUR_ROW
  $df = Invoke-Stage 'compare-stage-df' 'none' @() @('df', '-Pk', '/')
  if ($dockerRc -ne 0) { return 15 }
  $insideBytes = 1024 * [double](($df | Select-Object -Last 1) -split '\s+')[3]
  $driveBytes = [double](Get-PSDrive -Name $Config.DOCKER_DISK_DRIVE).Free
  if ($insideBytes -lt $growth -or $driveBytes - $growth -lt [double]$Config.COMPARE_DISK_FLOOR_GB * 1GB) { return 10 }
  return 0
}

New-Item -ItemType Directory -Force -Path $Config.COMPARE_STATE_DIR | Out-Null
$RunMark = Get-ProcessMark $PID

if ($Sweep) {
  # the account's logon or start-up: Docker's engine may not run yet, wait for it at most 10 minutes
  $deadline = (Get-Date).AddMinutes(10)
  do {
    $null = Invoke-Docker @('version')
    if ($dockerRc -eq 0) { break }
    Start-Sleep -Seconds 10
  } while ((Get-Date) -lt $deadline)
  if ($dockerRc -ne 0) { Write-Log 'sweep: the engine did not answer'; exit 1 }
}

if (-not (Enter-RunLock)) { Write-Log 'a run is live'; exit $(if ($Sweep) { 0 } else { 3 }) }
$volume = $null
$code = 0
try {
  Invoke-Sweep
  if ($Seed) {
    $code = Test-Room
    if ($code -eq 0) {
      $volume = 'compare-export-' + [guid]::NewGuid().ToString('N')
      $null = Invoke-Docker @('volume', 'create', '--label', $Config.COMPARE_EXPORT_LABEL, '--label', "$OwnerLabel=$RunMark", $volume)
      if ($dockerRc -ne 0) { $code = 14 }
    }
    if ($code -eq 0) {
      # production's snapshot ends with this step: the import below no longer holds it
      $null = Invoke-Psql 'compare-stage-export' 'whole' @("type=volume,source=$volume,target=/export") '/export/export.jsonl'
      if ($dockerRc -ne 0) { $code = 11 }
    }
    if ($code -eq 0) {
      # a pipe between two Docker clients keeps the bytes in memory only; the import has no network
      $reader = 'docker run --rm --name compare-stage-import --network none --log-driver none --read-only' +
        " --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --memory 256m --mount type=volume,source=$volume,target=/export,readonly $($Config.PSQL_IMAGE) cat /export/export.jsonl"
      & cmd.exe /c "$reader | docker exec -i $($Config.SHADOW_APP_CONTAINER) $($Config.SHADOW_IMPORT_COMMAND)"
      if ($LASTEXITCODE -ne 0) { $code = 12 }
    }
    Write-Log "seed: code $code"
  }
} finally {
  foreach ($name in $StageNames) { $null = Invoke-Docker @('rm', '-f', $name) }
  if ($volume) { $null = Invoke-Docker @('volume', 'rm', '-f', $volume) }
  if ((Test-Path -LiteralPath $LockFile) -and (Get-Content -LiteralPath $LockFile -Raw).Trim() -eq $RunMark) {
    Remove-Item -LiteralPath $LockFile
  }
}
exit $code
