<#
.SYNOPSIS
  The comparer's task on the home server (Windows PowerShell 5.1, Docker Desktop). It only starts
  containers, moves bytes and cleans up: every decision lies in the SQL files, the shadow's own
  programs and the judge (judge.ts).

.DESCRIPTION
  -DryRun    One hourly run without the sync: compare.sql | the shadow's report | the judge. Its psql
             container's memory cap, swap limit and OOM adjustment are read by name between its creation
             and its start, and written to runs.log.
  -Live      The same after the directory export, piped into the shadow's sync (hourly, by the scheduler).
  -EveryDay  The every-day comparison: compare.sql plans every day; the judge writes its run, the rows it leaves lagging as owed, and the status only to end a loss of its files.
             Started by hand; the same run lock as the hourly run.
  -Seed      The whole export of production, written under the read-only role into a throwaway
             Docker volume, then piped from a container without a network into the shadow's import.
             The volume and the stage containers are removed on every path.
  -Sweep     What a killed run left behind (stage containers, volumes of a dead process) is removed;
             meant for the logon and start-up of the account, so it waits for Docker's engine. It reads
             only its own variables.

  Every server value is an environment variable of the account that runs the task; the repository
  names them and holds no value. A run is told apart from a dead one by its mark: the process id
  and the HMAC-SHA-256 of its start time under the mark key (written by p2-secret.ts).

  Production is never entered: the only commands run inside a container are the shadow's three
  programs (report, sync, import, `docker exec` into SHADOW_APP_CONTAINER). Before any of them the
  script reads that container's compose project and stops unless it is SHADOW_COMPOSE_PROJECT, which
  differs from PRODUCTION_COMPOSE_PROJECT, and unless the container is neither production's app nor
  its database container.

  Two runs never run at once: a start that finds the run lock taken (opened with no sharing for the
  run's life, so the system frees it when its process ends, however it ends) does not wait; it writes
  the line `busy: code 3` to the run log, changes nothing else and ends with exit code 3 (0 for the
  sweep). The judge counts that line as no run.
#>
[CmdletBinding()]
param([switch]$Seed, [switch]$Sweep, [switch]$DryRun, [switch]$Live, [switch]$EveryDay)

$ErrorActionPreference = 'Stop'
$Start = [datetime]::UtcNow
$Mode = @('Seed', 'Sweep', 'DryRun', 'Live', 'EveryDay') | Where-Object { [bool](Get-Variable -Name $_ -ValueOnly) }
if (@($Mode).Count -ne 1) { throw 'name exactly one mode: -Seed, -Sweep, -DryRun, -Live or -EveryDay' }
$Hourly = $Mode -in 'DryRun', 'Live', 'EveryDay'

$StageNames = 'compare-stage-counts', 'compare-stage-df', 'compare-stage-export', 'compare-stage-size',
  'compare-stage-import', 'compare-stage-directory', 'compare-stage-psql', 'compare-stage-judge'
$OwnerLabel = 'compare.owner'
# the kinds of the export's `end` line, with the variable that holds T24's bytes per line of each
$Kinds = 'person', 'device', 'position', 'visit', 'trip', 'event', 'reject', 'log', 'outbox'
$Dir = @('COMPARE_SECRET_DIR', 'COMPARE_STATE_DIR', 'COMPARE_EXPORT_LABEL')
# what the shadow's container is checked against before a command runs in it
$Guard = @('SHADOW_APP_CONTAINER', 'PRODUCTION_APP_CONTAINER', 'PRODUCTION_DB_CONTAINER', 'SHADOW_COMPOSE_PROJECT', 'PRODUCTION_COMPOSE_PROJECT')
if ($Sweep) {
  # the sweep task runs with the variables of the first round: it reads its own and no other
  $Needed = $Dir
} elseif ($Seed) {
  $Needed = $Dir + $Guard + @('PSQL_IMAGE', 'PRODUCTION_DB_NETWORK', 'PRODUCTION_DB_HOST', 'PRODUCTION_DB_NAME',
    'COMPARE_ROLE', 'COMPARE_DIR', 'SHADOW_IMPORT_COMMAND', 'DOCKER_DISK_DRIVE',
    'COMPARE_DISK_FLOOR_GB', 'COMPARE_RECORDS_PER_HOUR_ROW', 'COMPARE_SHADOW_BYTES_PER_HOUR_ROW')
  $Needed += $Kinds | ForEach-Object { 'COMPARE_LINE_BYTES_' + $_.ToUpper() }
} else {
  $Needed = $Dir + $Guard + @('PSQL_IMAGE', 'NODE_IMAGE', 'PRODUCTION_DB_NETWORK', 'PRODUCTION_DB_HOST',
    'PRODUCTION_DB_NAME', 'COMPARE_ROLE', 'COMPARE_DIR', 'SHADOW_REPORT_COMMAND', 'SHADOW_SYNC_COMMAND',
    'DOCKER_DISK_DRIVE', 'COMPARE_DUTY_LIMIT_S', 'COMPARE_KEEP_DAYS')
}
$Config = @{}
foreach ($name in $Needed) {
  $value = [Environment]::GetEnvironmentVariable($name)
  # the values reach a cmd.exe line: none may carry a character cmd.exe or a quote would read
  if (-not $value -or $value -match '["&|<>^%!\r\n]') { throw "variable $name is missing or unusable" }
  $Config[$name] = $value
}
if ($Hourly -and (($Config.COMPARE_DUTY_LIMIT_S -notmatch '^\d+$') -or ($Config.COMPARE_KEEP_DAYS -notmatch '^\d+$'))) {
  throw 'COMPARE_DUTY_LIMIT_S and COMPARE_KEEP_DAYS must be whole numbers'
}
$LogFile = Join-Path $Config.COMPARE_STATE_DIR $(if ($Hourly) { 'runs.log' } else { 'seed.log' })
$LockFile = Join-Path $Config.COMPARE_STATE_DIR 'run.lock'
$dockerRc = 0

function Write-Log {
  # codes, counts and durations only; a line begins with the run's start hour (UTC), in runs.log
  # with the run's whole minutes after it
  param([string]$Message)
  $line = '{0:yyyy-MM-ddTHH}Z ' -f $Start
  if ($Hourly) { $line += '{0}m ' -f [int][math]::Floor(([datetime]::UtcNow - $Start).TotalMinutes) }
  $line += $Message
  Write-Host $line
  Add-Content -LiteralPath $LogFile -Value $line
}

function Write-Atomic {
  # UTF-8 without a byte order mark, to a temporary name and renamed: the judge never reads half a file
  param([string]$Path, [string]$Text)
  [IO.File]::WriteAllText("$Path.tmp", $Text, (New-Object Text.UTF8Encoding $false))
  Move-Item -LiteralPath "$Path.tmp" -Destination $Path -Force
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
  # the lock file is opened for the run's whole life with no sharing: a second start cannot open it while
  # its run lives, the system closes it when the run dies, so the file of a dead run is opened again and
  # nothing is ever removed from a live run. It holds the mark of the run only while the run holds it.
  try {
    $script:LockStream = [IO.File]::Open($LockFile, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
  } catch [IO.IOException] {
    return $false
  }
  if ($script:LockStream.Length -gt 0) { Write-Log 'the lock of a dead run was taken over' }
  $script:LockStream.SetLength(0)
  $bytes = [Text.Encoding]::ASCII.GetBytes($RunMark)
  $script:LockStream.Write($bytes, 0, $bytes.Length)
  $script:LockStream.Flush()
  return $true
}

function Exit-RunLock {
  # emptied before it is closed, so that a file with a mark in it is always a dead run's
  $script:LockStream.SetLength(0)
  $script:LockStream.Dispose()
}

function Get-ShadowRefusal {
  # production is never entered: the plain reason the shadow's container is not to be run commands in, or ''
  $shadow = $Config.SHADOW_APP_CONTAINER
  if ($shadow -ieq $Config.PRODUCTION_APP_CONTAINER -or $shadow -ieq $Config.PRODUCTION_DB_CONTAINER) {
    return 'the shadow container is production''s app or database container'
  }
  if ($Config.SHADOW_COMPOSE_PROJECT -ieq $Config.PRODUCTION_COMPOSE_PROJECT) {
    return 'the shadow''s compose project is production''s'
  }
  $project = Invoke-Docker @('inspect', '--format', '{{index .Config.Labels `com.docker.compose.project`}}', $shadow)
  if ($dockerRc -ne 0 -or $project.Count -ne 1 -or "$($project[0])" -cne $Config.SHADOW_COMPOSE_PROJECT) {
    return 'the shadow container is not in the shadow''s compose project'
  }
  return ''
}

function Get-StageFlags {
  # every stage container: a fixed name, no log, a read-only root, no capability, a memory cap with the
  # same swap limit and an OOM adjustment that makes it die before production's containers do
  param([string]$Name, [string]$Network, [string]$Memory = '256m', [switch]$Postgres)
  $flags = @('--name', $Name, '--network', $Network, '--log-driver', 'none', '--read-only', '--tmpfs', '/tmp')
  # the postgres image declares a volume there: a stage removed by the sweep would leak an anonymous one
  if ($Postgres) { $flags += @('--tmpfs', '/var/lib/postgresql') }
  return $flags + @('--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--memory', $Memory,
    '--memory-swap', $Memory, '--oom-score-adj', '1000')
}

function Get-MountFlags {
  param([string[]]$Mounts)
  return @($Mounts | ForEach-Object { '--mount'; $_ })
}

function Invoke-Stage {
  # one stage container run to its end (psql image): the mounts and command it is given
  param([string]$Name, [string]$Network, [string[]]$Mounts, [string[]]$Command)
  $flags = Get-StageFlags -Name $Name -Network $Network -Postgres
  return , (Invoke-Docker (@('run', '--rm') + $flags + (Get-MountFlags $Mounts) + @($Config.PSQL_IMAGE) + $Command))
}

function New-Stage {
  # one stage container created, not started: the pipes of a run start it by its name
  param([string]$Name, [string]$Image, [string]$Network, [string]$Memory, [string[]]$Mounts, [string[]]$Options, [string[]]$Command)
  $flags = Get-StageFlags -Name $Name -Network $Network -Memory $Memory -Postgres:($Image -eq $Config.PSQL_IMAGE)
  $null = Invoke-Docker (@('create') + $Options + $flags + (Get-MountFlags $Mounts) + @($Image) + $Command)
  return ($dockerRc -eq 0)
}

function Get-Mounts {
  param([switch]$Secret)
  $mounts = @("type=bind,source=$($Config.COMPARE_DIR),target=/compare,readonly")
  if ($Secret) { $mounts += "type=bind,source=$($Config.COMPARE_SECRET_DIR),target=/secret,readonly" }
  return , $mounts
}

function Get-PsqlCommand {
  # a script of COMPARE_DIR under the role; the password file is copied where libpq accepts it
  param([string]$File, [string[]]$Variables = @(), [string]$Output = '')
  $text = 'cp /secret/pgpass /tmp/pgpass && chmod 600 /tmp/pgpass && PGPASSFILE=/tmp/pgpass psql -X -q' +
    " -h $($Config.PRODUCTION_DB_HOST) -U $($Config.COMPARE_ROLE) -d $($Config.PRODUCTION_DB_NAME)"
  foreach ($variable in $Variables) { $text += " -v $variable" }
  $text += " -f /compare/$File"
  if ($Output) { $text += " -o $Output" }
  return , @('sh', '-c', $text)
}

function Invoke-Sweep {
  # called with the run lock: no other run lives, so every stage container is a leftover
  foreach ($name in $StageNames) { $null = Invoke-Docker @('rm', '-f', $name) }
  $volumes = Invoke-Docker @('volume', 'ls', '--filter', "label=$($Config.COMPARE_EXPORT_LABEL)", '--format', '{{.Name}} {{.Labels}}')
  if ($dockerRc -ne 0) { throw 'the volumes cannot be listed' }
  foreach ($row in $volumes) {
    $name, $labels = "$row".Split(' ', 2)
    $owner = if ($labels -match "$OwnerLabel=([^,]+)") { $Matches[1] } else { '' }
    if (-not (Test-Live $owner)) { $null = Invoke-Docker @('volume', 'rm', '-f', $name) }
  }
}

function Get-DockerVm {
  # Docker's disk and memory as a stage container sees them (container roots and volumes share
  # Docker's one file system): free bytes, memory available and swap in use, in MiB
  $out = Invoke-Stage 'compare-stage-df' 'none' @() @('sh', '-c', "df -Pk / | tail -n 1; grep -E '^(MemAvailable|SwapTotal|SwapFree):' /proc/meminfo")
  if ($dockerRc -ne 0 -or $out.Count -lt 4) { return $null }
  $memory = @{}
  foreach ($row in ($out | Select-Object -Skip 1)) {
    if ("$row" -match '^(\w+):\s+(\d+)') { $memory[$Matches[1]] = [double]$Matches[2] }
  }
  return @{
    InsideBytes = 1024 * [double](("$($out[0])".Trim()) -split '\s+')[3]
    MemAvailMb = [math]::Floor($memory['MemAvailable'] / 1024)
    SwapUsedMb = [math]::Floor(($memory['SwapTotal'] - $memory['SwapFree']) / 1024)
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
  $vm = Get-DockerVm
  if ($null -eq $vm) { return 15 }
  $driveBytes = [double](Get-PSDrive -Name $Config.DOCKER_DISK_DRIVE).Free
  if ($vm.InsideBytes -lt $growth -or $driveBytes - $growth -lt [double]$Config.COMPARE_DISK_FLOOR_GB * 1GB) { return 10 }
  return 0
}

function Invoke-Psql {
  # export.sql in one mode under the role
  param([string]$Name, [string]$Mode, [string[]]$ExtraMounts = @(), [string]$Output = '')
  $command = Get-PsqlCommand 'export.sql' @("mode=$Mode") $Output
  return , (Invoke-Stage $Name $Config.PRODUCTION_DB_NETWORK ((Get-Mounts -Secret) + $ExtraMounts) $command)
}

function Get-Stamp {
  # a time cut to the hour, with its mark (HMAC-SHA-256 of the whole value): "changed or not" stays readable
  param([datetime]$Time)
  $utc = $Time.ToUniversalTime()
  return @{ hour = ('{0:yyyy-MM-ddTHH}' -f $utc); mark = (Get-Mark ($utc.ToString('o'))) }
}

function ConvertFrom-DockerTime {
  param([string]$Text)
  # Docker writes nine fractional digits, .NET reads seven
  $trimmed = $Text -replace '(\.\d{1,7})\d*Z$', '$1Z'
  return [datetime]::Parse($trimmed, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal)
}

function Test-ErrorLine {
  # a line of the shadow's log at error level: a JSON object whose own member `level` is 50 or 60 (or error,
  # fatal); a `level` deeper in a line, or a line that is not an object, is not one
  param([string]$Line)
  if ($Line -notmatch '^\s*\{') { return $false }
  try { $level = ($Line | ConvertFrom-Json).level } catch { return $false }
  return "$level" -in '50', '60', 'error', 'fatal'
}

function Get-ContainerFacts {
  # single fields only, never a container's configuration or environment as a whole
  param([string]$Name, [switch]$Errors)
  $none = @{ hour = ''; mark = '' }
  $out = Invoke-Docker @('inspect', '--format', '{{.Id}} {{.Image}} {{.State.Status}} {{.RestartCount}} {{.State.StartedAt}} {{.State.FinishedAt}}', $Name)
  if ($dockerRc -ne 0 -or $out.Count -lt 1) {
    return @{ id = ''; image = ''; status = 'missing'; restarts = 0; started = $none; finished = $null }
  }
  $field = "$($out[0])" -split ' '
  $facts = @{
    id = $field[0]; image = $field[1]; status = $field[2]; restarts = [int]$field[3]
    started = (Get-Stamp (ConvertFrom-DockerTime $field[4]))
    finished = $null
  }
  if ($field[5] -notmatch '^0001-') { $facts.finished = Get-Stamp (ConvertFrom-DockerTime $field[5]) }
  if ($Errors) {
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $lines = @(& docker logs --since 61m $Name 2>&1) } finally { $ErrorActionPreference = $saved }
    # counted, never kept: a log line can quote a value
    $facts.errorLines = @($lines | Where-Object { Test-ErrorLine "$_" }).Count
  }
  return $facts
}

function Get-HostFacts {
  $boot = (Get-CimInstance -ClassName Win32_OperatingSystem).LastBootUpTime.ToUniversalTime()
  $shutdown = $null
  try {
    $entry = Get-WinEvent -FilterHashtable @{ LogName = 'System'; Id = 6006, 6008; EndTime = $boot.ToLocalTime() } -MaxEvents 1 -ErrorAction Stop
    $shutdown = Get-Stamp $entry.TimeCreated
  } catch { $shutdown = $null }
  $vm = Get-DockerVm
  return @{
    boot = (Get-Stamp $boot); shutdown = $shutdown
    diskFreeGb = [math]::Round((Get-PSDrive -Name $Config.DOCKER_DISK_DRIVE).Free / 1GB, 1)
    memAvailMb = $(if ($null -eq $vm) { 0 } else { $vm.MemAvailMb })
    swapUsedMb = $(if ($null -eq $vm) { 0 } else { $vm.SwapUsedMb })
  }
}

function Get-NextVariables {
  # what the judge left for this run's compare.sql in state.json: the hour, the prefix, the log cut, the lost ids, the open ranges, the device-days owed
  $next = @{ since = ''; prefix = '0'; logcut = ''; lost = ''; open = ''; owed = '' }
  $file = Join-Path $Config.COMPARE_STATE_DIR 'state.json'
  if (-not (Test-Path -LiteralPath $file)) { return $next }
  try {
    $state = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    $found = @{}
    foreach ($key in 'since', 'prefix', 'logcut', 'lost', 'open', 'owed') {
      $text = "$($state.next.$key)"
      if ($text -notmatch '^[0-9A-Za-z:.,\-]*$') { return $next }
      $found[$key] = $text
    }
    return $found
  } catch { return $next }
}

function Get-SafeLine {
  # the sync's one line (counts, or a code): kept only when it holds nothing else
  param([string[]]$Lines)
  $last = @($Lines | Where-Object { "$_".Trim() } | Select-Object -Last 1)
  if ($last.Count -eq 1 -and "$($last[0])" -match '^[\w\s:=,.{}\[\]"\-]{1,500}$') { return "$($last[0])".Trim() }
  return ''
}

function Get-ImportCounts {
  # the import prints one line, its counts and the seed's instant: the counts member only, numbers only
  param([string[]]$Lines)
  $last = @($Lines | Where-Object { "$_".Trim() } | Select-Object -Last 1)
  try { $counts = ("$($last[0])" | ConvertFrom-Json).counts } catch { return '' }
  if ($null -eq $counts) { return '' }
  $pairs = @($counts.PSObject.Properties | Where-Object { $_.Name -match '^\w{1,32}$' -and "$($_.Value)" -match '^\d{1,15}$' } |
    ForEach-Object { '"{0}":{1}' -f $_.Name, $_.Value })
  return '{' + ($pairs -join ',') + '}'
}

function Invoke-Run {
  # one hourly run (the note, 7): facts, the sync (-Live), then compare.sql | the shadow's report | the judge
  $refusal = Get-ShadowRefusal
  if ($refusal) { return 17, "refused: $refusal" }
  $codes = [ordered]@{ psql = '-'; sync = '-'; judge = '-' }
  $extra = ''
  $facts = $null
  Remove-Item -LiteralPath (Join-Path $Config.COMPARE_STATE_DIR 'facts.json') -ErrorAction SilentlyContinue
  try {
    $facts = @{ host = (Get-HostFacts); shadow = (Get-ContainerFacts $Config.SHADOW_APP_CONTAINER -Errors); production = (Get-ContainerFacts $Config.PRODUCTION_APP_CONTAINER) }
  } catch { Write-Log 'the facts could not be read' }
  $shadow = $Config.SHADOW_APP_CONTAINER
  if ($Live) {
    $command = Get-PsqlCommand 'export.sql' @('mode=directory')
    if (New-Stage 'compare-stage-directory' $Config.PSQL_IMAGE $Config.PRODUCTION_DB_NETWORK '256m' (Get-Mounts -Secret) @() $command) {
      $out = @(& cmd.exe /c "docker start -a compare-stage-directory | docker exec -i $shadow $($Config.SHADOW_SYNC_COMMAND)")
      $codes.sync = $LASTEXITCODE
      if ($null -ne $facts) { $facts.sync = @{ code = $codes.sync; line = (Get-SafeLine $out) } }
    } else { $codes.sync = 16 }
  }
  if ($null -ne $facts) { Write-Atomic (Join-Path $Config.COMPARE_STATE_DIR 'facts.json') ($facts | ConvertTo-Json -Depth 6 -Compress) }
  $next = Get-NextVariables
  $variables = @("since=$($next.since)", "prefix=$($next.prefix)", "logcut=$($next.logcut)", "lost=$($next.lost)", "open=$($next.open)", "owed=$($next.owed)")
  if ($EveryDay) { $variables += 'alldays=on' }
  $stateMount = "type=bind,source=$($Config.COMPARE_STATE_DIR),target=/state"
  $judgeOptions = @('-i', '--user', 'node', '-e', 'COMPARE_STATE_DIR=/state', '-e', "COMPARE_DUTY_LIMIT_S=$($Config.COMPARE_DUTY_LIMIT_S)", '-e', "COMPARE_KEEP_DAYS=$($Config.COMPARE_KEEP_DAYS)")
  $judgeCommand = @('node', '/compare/judge.ts') + $(if ($EveryDay) { 'every-day' } else { @() })
  $made = (New-Stage 'compare-stage-psql' $Config.PSQL_IMAGE $Config.PRODUCTION_DB_NETWORK '256m' (Get-Mounts -Secret) @() (Get-PsqlCommand 'compare.sql' $variables)) -and
    (New-Stage 'compare-stage-judge' $Config.NODE_IMAGE 'none' '512m' ((Get-Mounts) + @($stateMount)) $judgeOptions $judgeCommand)
  if (-not $made) { return 16, "stage-not-created psql=$($codes.psql) sync=$($codes.sync)" }
  if ($DryRun) {
    # the three numbers of the stage's own limits, read by name before it starts (single fields)
    $caps = Invoke-Docker @('inspect', '--format', '{{.HostConfig.Memory}} {{.HostConfig.MemorySwap}} {{.HostConfig.OomScoreAdj}}', 'compare-stage-psql')
    $number = "$($caps[0])" -split ' '
    $extra = " caps psql memory=$($number[0]) swap=$($number[1]) oom=$($number[2])"
  }
  # a pipe between Docker clients holds the bytes in memory only; the judge has no network
  $null = & cmd.exe /c "docker start -a compare-stage-psql | docker exec -i $shadow $($Config.SHADOW_REPORT_COMMAND) | docker start -a -i compare-stage-judge"
  $codes.judge = $LASTEXITCODE
  $exit = Invoke-Docker @('inspect', '--format', '{{.State.ExitCode}}', 'compare-stage-psql')
  if ($dockerRc -eq 0) { $codes.psql = "$($exit[0])" }
  return $codes.judge, ("psql=$($codes.psql) sync=$($codes.sync) judge=$($codes.judge)$extra")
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

if (-not (Enter-RunLock)) { Write-Log 'busy: code 3'; exit $(if ($Sweep) { 0 } else { 3 }) }
$volume = $null
$code = 0
try {
  Invoke-Sweep
  if ($Hourly) {
    $code, $summary = Invoke-Run
    Write-Log "$($Mode.ToLower()): $summary"
  }
  if ($Seed) {
    $refusal = Get-ShadowRefusal
    if ($refusal) { Write-Log "seed: refused: $refusal"; $code = 17 }
    if ($code -eq 0) { $code = Test-Room }
    if ($code -eq 0) {
      $volume = 'compare-export-' + [guid]::NewGuid().ToString('N')
      $null = Invoke-Docker @('volume', 'create', '--label', $Config.COMPARE_EXPORT_LABEL, '--label', "$OwnerLabel=$RunMark", $volume)
      if ($dockerRc -ne 0) { $code = 14 }
    }
    if ($code -eq 0) {
      # production's snapshot ends with this step: the import below no longer holds it
      $watch = [Diagnostics.Stopwatch]::StartNew()
      $null = Invoke-Psql 'compare-stage-export' 'whole' @("type=volume,source=$volume,target=/export") '/export/export.jsonl'
      if ($dockerRc -ne 0) { $code = 11 }
      $exportMinutes = [int][math]::Floor($watch.Elapsed.TotalMinutes)
    }
    if ($code -eq 0) {
      $size = Invoke-Stage 'compare-stage-size' 'none' @("type=volume,source=$volume,target=/export,readonly") @('stat', '-c', '%s', '/export/export.jsonl')
      $bytes = $(if ($dockerRc -eq 0 -and "$($size[0])" -match '^\d+$') { $size[0] } else { 'unknown' })
      Write-Log "seed: export $bytes bytes, $exportMinutes minutes"
      # the import runs in the shadow's container: checked again at the moment, the export may have taken hours
      $refusal = Get-ShadowRefusal
      if ($refusal) { Write-Log "seed: refused: $refusal"; $code = 17 }
    }
    if ($code -eq 0) {
      # a pipe between two Docker clients keeps the bytes in memory only; the import has no network
      $flags = (Get-StageFlags -Name 'compare-stage-import' -Network 'none' -Postgres) -join ' '
      $reader = "docker run --rm $flags --mount type=volume,source=$volume,target=/export,readonly $($Config.PSQL_IMAGE) cat /export/export.jsonl"
      $watch = [Diagnostics.Stopwatch]::StartNew()
      $out = @(& cmd.exe /c "$reader | docker exec -i $($Config.SHADOW_APP_CONTAINER) $($Config.SHADOW_IMPORT_COMMAND)")
      if ($LASTEXITCODE -ne 0) { $code = 12 }
      Write-Log "seed: import $([int][math]::Floor($watch.Elapsed.TotalMinutes)) minutes"
      $count = Get-ImportCounts $out
      if ($count) { Write-Log "seed: import counts $count" }
    }
    Write-Log "seed: code $code"
  }
} finally {
  foreach ($name in $StageNames) { $null = Invoke-Docker @('rm', '-f', $name) }
  if ($volume) { $null = Invoke-Docker @('volume', 'rm', '-f', $volume) }
  Exit-RunLock
}
exit $code
