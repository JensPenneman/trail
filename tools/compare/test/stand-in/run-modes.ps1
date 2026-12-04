<#
.SYNOPSIS
  Runs every mode of compare-task.ps1 against the stand-in for docker (docker.cmd, docker.mjs) and checks
  what each run did. Meant for Windows PowerShell 5.1 (the workflow compare-task.yml); exit 1 when a check fails.

.DESCRIPTION
  The stand-in answers with made-up values and appends every call it gets to a log, so each check reads
  which commands the script gave and to which container. Nothing here touches a real container, a server
  or a file outside the folder this script makes for itself and removes at the end.
#>
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Task = (Get-Item (Join-Path $Here '../../compare-task.ps1')).FullName
$Shell = (Get-Process -Id $PID).Path
$Root = Join-Path ([IO.Path]::GetTempPath()) ('compare-standin-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Root | Out-Null
$Failures = New-Object System.Collections.ArrayList
$Cases = 0
$Output = @()
$env:PATH = $Here + [IO.Path]::PathSeparator + $env:PATH

# the shadow's log: two error lines (a level of 50, a level of "fatal" at the top of an object) among lines that are none
$LogLines = @(
  '{"level":50,"msg":"one"}',
  '{"level":30,"msg":"two","err":{"level":50}}',
  '{"msg":"three","context":{"level":60}}',
  '{"msg":"\"level\":50"}',
  'error: not a JSON line',
  '{"level":"fatal","msg":"four"}',
  '{"level":30,"msg":"five"}'
)
$Production = 'trail'
$Shadow = 'trail-next'

function Assert-That {
  param([string]$Name, [bool]$Ok, [string]$Detail = '')
  if ($Ok) { Write-Host "ok   $Name" } else {
    Write-Host "FAIL $Name $Detail"
    $script:Output | Select-Object -Last 15 | ForEach-Object { Write-Host "     | $_" }
    [void]$Failures.Add($Name)
  }
}

function New-Case {
  # a folder of its own: state, the stand-in's log and state, and the variables every mode is given
  $script:Cases++
  $dir = Join-Path $Root ("case$script:Cases")
  foreach ($name in 'state', 'standin', 'compare') { New-Item -ItemType Directory -Path (Join-Path $dir $name) | Out-Null }
  $secret = Join-Path $Root 'secret'
  if (-not (Test-Path $secret)) {
    New-Item -ItemType Directory -Path $secret | Out-Null
    [IO.File]::WriteAllText((Join-Path $secret 'mark-key'), ('0123456789abcdef' * 4))
  }
  $shadowLog = Join-Path $dir 'shadow.log'
  [IO.File]::WriteAllText($shadowLog, (($LogLines -join "`n") + "`n"))
  return @{
    Dir = $dir
    State = Join-Path $dir 'state'
    Log = Join-Path $dir 'standin.log'
    Env = @{
      COMPARE_SECRET_DIR = $secret
      COMPARE_STATE_DIR = Join-Path $dir 'state'
      COMPARE_EXPORT_LABEL = 'compare.export'
      COMPARE_DIR = Join-Path $dir 'compare'
      PSQL_IMAGE = 'psql-image'
      NODE_IMAGE = 'node-image'
      PRODUCTION_DB_NETWORK = 'production-network'
      PRODUCTION_DB_HOST = 'production-db-host'
      PRODUCTION_DB_NAME = 'trail'
      COMPARE_ROLE = 'compare-role'
      SHADOW_APP_CONTAINER = 'shadow-app'
      PRODUCTION_APP_CONTAINER = 'production-app'
      PRODUCTION_DB_CONTAINER = 'production-db'
      SHADOW_COMPOSE_PROJECT = $Shadow
      PRODUCTION_COMPOSE_PROJECT = $Production
      SHADOW_REPORT_COMMAND = 'report'
      SHADOW_SYNC_COMMAND = 'sync'
      SHADOW_IMPORT_COMMAND = 'import'
      DOCKER_DISK_DRIVE = $(if ($env:OS -eq 'Windows_NT') { 'C' } else { '/' })
      COMPARE_DUTY_LIMIT_S = '93600'
      COMPARE_KEEP_DAYS = '120'
      COMPARE_DISK_FLOOR_GB = '1'
      COMPARE_RECORDS_PER_HOUR_ROW = '1000'
      COMPARE_SHADOW_BYTES_PER_HOUR_ROW = '1000'
      COMPARE_LINE_BYTES_PERSON = '100'
      COMPARE_LINE_BYTES_DEVICE = '100'
      COMPARE_LINE_BYTES_POSITION = '100'
      COMPARE_LINE_BYTES_VISIT = '100'
      COMPARE_LINE_BYTES_TRIP = '100'
      COMPARE_LINE_BYTES_EVENT = '100'
      COMPARE_LINE_BYTES_REJECT = '100'
      COMPARE_LINE_BYTES_LOG = '100'
      COMPARE_LINE_BYTES_OUTBOX = '100'
      STANDIN_LOG = Join-Path $dir 'standin.log'
      STANDIN_STATE = Join-Path $dir 'standin'
      STANDIN_LOG_FILE = $shadowLog
      STANDIN_PROJECTS = "shadow-app=$Shadow;production-app=$Production;production-db=$Production"
    }
  }
}

function Use-Environment {
  # the case's variables (and what overrides them) set for the processes started next; `Without` removes some
  param([hashtable]$Case, [hashtable]$Over = @{}, [string[]]$Without = @())
  $values = $Case.Env.Clone()
  foreach ($name in $Over.Keys) { $values[$name] = $Over[$name] }
  foreach ($name in $Without) { $values.Remove($name) }
  foreach ($name in @($Case.Env.Keys) + @($Over.Keys)) { [Environment]::SetEnvironmentVariable($name, $values[$name]) }
}

function Clear-Environment {
  param([hashtable]$Case, [hashtable]$Over = @{})
  foreach ($name in @($Case.Env.Keys) + @($Over.Keys)) { [Environment]::SetEnvironmentVariable($name, $null) }
}

function Invoke-Task {
  # the script in one mode, in a process of its own (its variables inherited); its exit code
  param([hashtable]$Case, [string]$Mode, [hashtable]$Over = @{}, [string[]]$Without = @())
  Use-Environment $Case $Over $Without
  $saved = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $script:Output = @(& $Shell -NoProfile -ExecutionPolicy Bypass -File $Task "-$Mode" 2>&1 | ForEach-Object { "$_" })
    return $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $saved
    Clear-Environment $Case $Over
  }
}

function Read-Lines {
  param([string]$Path)
  if (Test-Path -LiteralPath $Path) { return @(Get-Content -LiteralPath $Path) }
  return @()
}
function Get-Calls { param([hashtable]$Case, [string]$Pattern) return @(Read-Lines $Case.Log | Where-Object { $_ -match $Pattern }) }
function Get-Runs { param([hashtable]$Case) return @(Read-Lines (Join-Path $Case.State 'runs.log')) }
function Get-Seeds { param([hashtable]$Case) return @(Read-Lines (Join-Path $Case.State 'seed.log')) }
function Get-Facts { param([hashtable]$Case) return Get-Content -LiteralPath (Join-Path $Case.State 'facts.json') -Raw | ConvertFrom-Json }

try {
  # ---- the hourly modes
  $case = New-Case
  $code = Invoke-Task $case 'DryRun'
  $runs = @(Get-Runs $case)
  Assert-That 'dry run: exit 0' ($code -eq 0) "code $code"
  Assert-That 'dry run: one line of runs.log with the stage numbers and the caps of the psql stage' (
    $runs.Count -eq 1 -and $runs[0] -match '^\d{4}-\d\d-\d\dT\d\dZ \d+m dryrun: psql=0 sync=- judge=0 caps psql memory=268435456 swap=268435456 oom=1000$') ($runs -join ' | ')
  $exec = @(Get-Calls $case '^docker exec')
  Assert-That 'dry run: the shadow''s report is the only command inside a container' (
    $exec.Count -eq 1 -and $exec[0] -match '^docker exec -i shadow-app report ') ($exec -join ' | ')
  Assert-That 'dry run: the judge gets production''s lines and then the shadow''s, unchanged through the pipes' (
    (Get-Calls $case '^docker start -a -i compare-stage-judge <<\{"line":"p.head"\} \{"line":"p.end"\} \{"line":"s.end"\}$').Count -eq 1)
  $facts = Get-Facts $case
  Assert-That 'dry run: the shadow''s error lines are those with a level of 50 or 60 at the top of an object' ($facts.shadow.errorLines -eq 2) "$($facts.shadow.errorLines)"
  Assert-That 'dry run: the facts name both containers' ($facts.shadow.id -eq 'id-shadow-app' -and $facts.production.id -eq 'id-production-app')
  Assert-That 'dry run: no lock is held afterwards' ((Get-Item (Join-Path $case.State 'run.lock')).Length -eq 0)
  Assert-That 'dry run: every stage container is removed by its name at the end' ((Get-Calls $case '^docker rm -f compare-stage-judge$').Count -eq 2)

  foreach ($sync in 0, 1, 2) {
    $case = New-Case
    $code = Invoke-Task $case 'Live' @{ STANDIN_SYNC_CODE = "$sync" }
    $runs = @(Get-Runs $case)
    Assert-That "live, sync exit code ${sync}: exit 0 and the raw code in runs.log and facts.json" (
      $code -eq 0 -and $runs[0] -match "live: psql=0 sync=$sync judge=0$" -and (Get-Facts $case).sync.code -eq $sync) ($runs -join ' | ')
    $exec = @(Get-Calls $case '^docker exec')
    Assert-That "live, sync exit code ${sync}: the sync runs before the report, both in the shadow only" (
      $exec.Count -eq 2 -and $exec[0] -match '^docker exec -i shadow-app sync ' -and $exec[1] -match '^docker exec -i shadow-app report ') ($exec -join ' | ')
  }

  $case = New-Case
  $code = Invoke-Task $case 'EveryDay'
  Assert-That 'every-day: exit 0, every day planned, the judge told' (
    $code -eq 0 -and (Get-Calls $case '^docker create .*alldays=on').Count -eq 1 -and (Get-Calls $case '^docker create .* node /compare/judge.ts every-day$').Count -eq 1)

  # ---- the seed
  $case = New-Case
  $code = Invoke-Task $case 'Seed'
  $seeds = @(Get-Seeds $case)
  Assert-That 'seed: exit 0' ($code -eq 0) "code $code"
  Assert-That 'seed: the export size, the import and its counts, the code' (
    @($seeds | Where-Object { $_ -match 'seed: export 1234 bytes' }).Count -eq 1 -and
    @($seeds | Where-Object { $_ -match 'seed: import counts \{"person":1,' }).Count -eq 1 -and $seeds[-1] -match 'seed: code 0$') ($seeds -join ' | ')
  Assert-That 'seed: seed.log holds no instant and no member of the import''s line but the counts' (
    @($seeds | Where-Object { $_ -match '\d\d:\d\d|snapshotAt|imported' }).Count -eq 0) ($seeds -join ' | ')
  $exec = @(Get-Calls $case '^docker exec')
  Assert-That 'seed: the import is the only command inside a container, in the shadow' (
    $exec.Count -eq 1 -and $exec[0] -match '^docker exec -i shadow-app import ') ($exec -join ' | ')
  Assert-That 'seed: its volume is created and removed' (
    (Get-Calls $case '^docker volume create .*compare-export-').Count -eq 1 -and (Get-Calls $case '^docker volume rm -f compare-export-').Count -eq 1)

  # ---- the sweep, with its own three variables only
  $case = New-Case
  $others = @($case.Env.Keys | Where-Object { $_ -notin 'COMPARE_SECRET_DIR', 'COMPARE_STATE_DIR', 'COMPARE_EXPORT_LABEL', 'STANDIN_LOG', 'STANDIN_STATE', 'STANDIN_VOLUMES' })
  $dead = 'old-volume compare.owner=999999.' + ('0' * 64)
  $code = Invoke-Task $case 'Sweep' @{ STANDIN_VOLUMES = $dead } $others
  Assert-That 'sweep: exit 0 with no other variable, the volume of a dead run removed' (
    $code -eq 0 -and (Get-Calls $case '^docker volume rm -f old-volume$').Count -eq 1) "code $code"

  # ---- production is never entered
  $refusals = [ordered]@{
    'the shadow container is production''s app container' = @{ SHADOW_APP_CONTAINER = 'production-app'; STANDIN_PROJECTS = "production-app=$Shadow;production-db=$Production" }
    'the shadow container is production''s database container' = @{ SHADOW_APP_CONTAINER = 'production-db'; STANDIN_PROJECTS = "production-db=$Shadow;production-app=$Production" }
    'the container is in production''s compose project' = @{ STANDIN_PROJECTS = "shadow-app=$Production;production-app=$Production;production-db=$Production" }
    'the container is in another compose project' = @{ STANDIN_PROJECTS = "shadow-app=other;production-app=$Production;production-db=$Production" }
    'the shadow''s project is told as production''s' = @{ SHADOW_COMPOSE_PROJECT = $Production; STANDIN_PROJECTS = "shadow-app=$Production;production-app=$Production;production-db=$Production" }
    'the container does not exist' = @{ STANDIN_PROJECTS = "production-app=$Production;production-db=$Production" }
  }
  foreach ($reason in $refusals.Keys) {
    foreach ($mode in 'DryRun', 'Live', 'Seed') {
      $case = New-Case
      $code = Invoke-Task $case $mode $refusals[$reason]
      $written = @(Get-Runs $case) + @(Get-Seeds $case)
      Assert-That "$mode refused, $reason`: exit 17 with a plain message" (
        $code -eq 17 -and @($written | Where-Object { $_ -match 'refused: the shadow' }).Count -ge 1) "code $code $($written -join ' | ')"
      Assert-That "$mode refused, $reason`: no command runs in a container, none is started and no volume is made" (
        (Get-Calls $case '^docker (exec|start|run|create|volume create)').Count -eq 0) ((Get-Calls $case '^docker (exec|start|run|create|volume create)') -join ' | ')
    }
  }

  # ---- a run that could not read production: the sync is given the cut list and refuses it
  $case = New-Case
  $code = Invoke-Task $case 'Live' @{ STANDIN_DIRECTORY_FAIL = '1' }
  $runs = @(Get-Runs $case)
  Assert-That 'live, the directory export cut off: the shadow''s reader refuses it (sync code 1, in runs.log and facts.json) and the run goes on to its judge' (
    $code -eq 0 -and $runs[0] -match 'live: psql=0 sync=1 judge=0$' -and (Get-Facts $case).sync.code -eq 1 -and
    (Get-Calls $case '^docker exec -i shadow-app sync <<\{"line":"state"\}$').Count -eq 1) ($runs -join ' | ')

  # ---- the run lock: a second start never waits, it writes its busy line and ends; a dead run's lock is free
  $case = New-Case
  $gate = Join-Path $case.Dir 'gate'
  Use-Environment $case @{ STANDIN_GATE = $gate }
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $Shell
  $info.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$Task`" -DryRun"
  $info.UseShellExecute = $false
  $info.RedirectStandardError = $true
  $first = [Diagnostics.Process]::Start($info)
  try {
    # the first run prints a line on standard error when its psql stage waits at the gate, so it holds the lock by
    # then: the read blocks until the line comes
    $line = $first.StandardError.ReadLine()
    Assert-That 'lock: the first run prints its line at the gate' ($line -eq 'standin: the psql stage waits at the gate') "$line"
    $before = @(Get-ChildItem -LiteralPath $case.State -File | Where-Object { $_.Name -notin 'run.lock', 'runs.log' } | ForEach-Object { '{0} {1}' -f $_.Name, (Get-FileHash -LiteralPath $_.FullName).Hash })
    $calls = @(Read-Lines $case.Log).Count
    $second = Invoke-Task $case 'EveryDay' @{ STANDIN_GATE = '' }
    $after = @(Get-ChildItem -LiteralPath $case.State -File | Where-Object { $_.Name -notin 'run.lock', 'runs.log' } | ForEach-Object { '{0} {1}' -f $_.Name, (Get-FileHash -LiteralPath $_.FullName).Hash })
    Assert-That 'lock: a start while a run holds the lock ends at once with code 3, writes its busy line to runs.log, runs nothing and changes no kept file' (
      $second -eq 3 -and @(Read-Lines $case.Log).Count -eq $calls -and ($before -join '|') -eq ($after -join '|') -and
      @(Get-Runs $case).Count -eq 1 -and @(Get-Runs $case)[0] -match '^\d{4}-\d\d-\d\dT\d\dZ \d+m busy: code 3$') "code $second $((Get-Runs $case) -join ' | ')"
    # the first run is ended from outside, with the lock still held and its mark in the file
    $first.Kill()
    $first.WaitForExit()
    $third = Invoke-Task $case 'DryRun' @{ STANDIN_GATE = '' }
    Assert-That 'lock: after the first run was ended from outside, the next start runs, and records that it took the lock over' (
      $third -eq 0 -and @(Get-Runs $case | Where-Object { $_ -match 'the lock of a dead run was taken over' }).Count -eq 1 -and
      @(Get-Runs $case | Where-Object { $_ -match 'dryrun: psql=0' }).Count -eq 1 -and (Get-Item (Join-Path $case.State 'run.lock')).Length -eq 0) ((Get-Runs $case) -join ' | ')
  } finally {
    # what the ended run left waiting at the gate goes on and ends; the read ends when the last of them closed standard error
    [IO.File]::WriteAllText($gate, '')
    [void]$first.StandardError.ReadToEnd()
    Clear-Environment $case @{ STANDIN_GATE = $gate }
  }

  $case = New-Case
  [IO.File]::WriteAllText((Join-Path $case.State 'run.lock'), '999999.dead')
  $code = Invoke-Task $case 'DryRun'
  Assert-That 'lock: the file of a run that is not alive is taken over, and recorded' (
    $code -eq 0 -and @(Get-Runs $case | Where-Object { $_ -match 'the lock of a dead run was taken over' }).Count -eq 1) ((Get-Runs $case) -join ' | ')
} finally {
  Remove-Item -LiteralPath $Root -Recurse -Force -ErrorAction SilentlyContinue
}

if ($Failures.Count -gt 0) {
  Write-Host "$($Failures.Count) of the checks failed"
  exit 1
}
Write-Host 'every check passed'
exit 0
