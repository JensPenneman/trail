import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { emptyState, nextVariables } from "../judge-state.ts";

// The task script cannot run here (Windows PowerShell 5.1, Docker Desktop): these are the properties of its text
// that the note and the rulings fix, read from the file; its first run is the host's (T28), after a trial of
// every stage there. Every mode of it is run under Windows PowerShell 5.1 against a stand-in for `docker` by
// the workflow compare-task.yml (test/stand-in/run-modes.ps1).
// the script is checked out with the line ends of Windows
const text = (name: string) =>
  readFileSync(new URL(`../${name}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const script = text("compare-task.ps1");
const functions = Object.fromEntries(
  script
    .split(/\n(?=function )/)
    .slice(1)
    .map((part) => [/^function ([\w-]+)/.exec(part)?.[1] ?? "", part]),
);
const calls = (pattern: RegExp) => script.match(pattern) ?? [];

describe("the task script's text", () => {
  it("is ASCII and uses nothing Windows PowerShell 5.1 lacks: it reads a file without a byte order mark as ANSI", () => {
    expect([...script].every((character) => character.charCodeAt(0) < 128)).toBe(true);
    expect(
      calls(
        /\?\?|\?\.\w|ForEach-Object -Parallel|-AsHashtable|\$PSStyle|-SkipHttpErrorCheck|Get-Error\b/g,
      ),
    ).toEqual([]);
  });

  it("gives every stage container its caps in one place: a memory cap, the same swap limit and an OOM adjustment of 1000", () => {
    expect(calls(/'--memory'/g)).toHaveLength(1);
    expect(functions["Get-StageFlags"]).toMatch(
      /'--memory', \$Memory,\s*'--memory-swap', \$Memory, '--oom-score-adj', '1000'/,
    );
    // a container is made only by the helpers (or the import's reader, built from the same flags)
    expect(calls(/@\('(?:run|create)'/g)).toHaveLength(2);
    expect(script).toContain(
      "Get-StageFlags -Name 'compare-stage-import' -Network 'none' -Postgres",
    );
    expect(script).toMatch(/--tmpfs', '\/var\/lib\/postgresql'/);
  });

  it("names single fields in every docker inspect, never a configuration or the environment as a whole", () => {
    const templates = calls(/'--format', '([^']*)'/g).map((found) =>
      found.replace("'--format', ", ""),
    );
    expect(templates.length).toBeGreaterThanOrEqual(3);
    // the one label of a container that is asked for by its name: the compose project (the guard of production's containers)
    const label = "{{index .Config.Labels `com.docker.compose.project`}}";
    for (const template of templates.filter((entry) => entry.includes("{{."))) {
      expect(
        template
          .match(/\{\{[^}]*\}\}/g)
          ?.every((field) => /^\{\{\.[A-Za-z]+(\.[A-Za-z]+)*\}\}$/.test(field)),
      ).toBe(true);
      expect(template).not.toMatch(/\.Config|\.Env|json/);
    }
    expect(calls(/\{\{index \.Config\.Labels [^}]*\}\}/g)).toEqual([label]);
    expect(script.replace(label, "")).not.toMatch(/\.Config\b|\.Config\.Env/);
  });

  it("reads a dry run's caps by name between a stage's creation and its start", () => {
    const run = functions["Invoke-Run"] ?? "";
    const create = run.indexOf("'compare-stage-judge'");
    const read = run.indexOf(
      "{{.HostConfig.Memory}} {{.HostConfig.MemorySwap}} {{.HostConfig.OomScoreAdj}}",
    );
    const start = run.indexOf("docker start -a compare-stage-psql");
    expect(create).toBeGreaterThan(0);
    expect(read).toBeGreaterThan(create);
    expect(start).toBeGreaterThan(read);
    expect(run.lastIndexOf("if ($DryRun)", read)).toBeGreaterThan(create);
    expect(run).toContain("caps psql memory=");
  });

  it("lets the sweep read only its own variables: the secret folder (the mark key), the state folder, the volumes' label", () => {
    expect(script).toMatch(
      /\$Dir = @\('COMPARE_SECRET_DIR', 'COMPARE_STATE_DIR', 'COMPARE_EXPORT_LABEL'\)/,
    );
    expect(script).toMatch(/if \(\$Sweep\) \{[^}]*\$Needed = \$Dir/);
    for (const name of [
      "Invoke-Sweep",
      "Test-Live",
      "Get-ProcessMark",
      "Get-Mark",
      "Enter-RunLock",
      "Write-Log",
      "Invoke-Docker",
    ]) {
      const used = [...(functions[name] ?? "").matchAll(/\$Config\.(\w+)/g)].map(
        (found) => found[1],
      );
      expect(
        used.every((variable) =>
          ["COMPARE_SECRET_DIR", "COMPARE_STATE_DIR", "COMPARE_EXPORT_LABEL"].includes(
            String(variable),
          ),
        ),
        name,
      ).toBe(true);
    }
    // the seed keeps the variables of the first round, and takes the five that guard production's containers
    expect(script).toMatch(/'COMPARE_RECORDS_PER_HOUR_ROW', 'COMPARE_SHADOW_BYTES_PER_HOUR_ROW'\)/);
    expect(script).toMatch(
      /\$Needed = \$Dir \+ \$Guard \+ @\('PSQL_IMAGE', 'PRODUCTION_DB_NETWORK'/,
    );
    expect(script).not.toMatch(
      /\$Needed = \$Dir \+ @\('PSQL_IMAGE', 'NODE_IMAGE'[^)]*SHADOW_IMPORT_COMMAND/,
    );
  });

  it("hands compare.sql every variable the judge leaves in the state's `next`, and compare.sql takes each", () => {
    const keys = Object.keys(nextVariables(emptyState()));
    expect(keys).toEqual(["since", "prefix", "logcut", "lost", "owed", "open"]);
    for (const key of keys) {
      expect(functions["Get-NextVariables"], key).toContain(`'${key}'`);
      expect(script, key).toContain(`"${key}=$($next.${key})"`);
      expect(text("compare.sql"), key).toContain(`\\if :{?${key}}`);
    }
  });

  it("puts no folder of the host on a cmd.exe line: a pipe names the containers it starts", () => {
    for (const line of script.split("\n").filter((entry) => entry.includes("cmd.exe /c"))) {
      expect(line).not.toMatch(/COMPARE_(DIR|SECRET_DIR|STATE_DIR)/);
      expect(line).toMatch(/docker (start -a|exec)|\$reader/);
    }
  });

  it("takes the run lock for every mode, opened for exclusive use for the run's life, and writes the busy line of a start while a run is live and ends it", () => {
    expect(script).toMatch(
      /if \(-not \(Enter-RunLock\)\) \{ Write-Log 'busy: code 3'; exit \$\(if \(\$Sweep\) \{ 0 \} else \{ 3 \}\) \}/,
    );
    // opened with no sharing and kept open: the system arbitrates two starts and frees a dead run's lock; no file is ever removed
    expect(functions["Enter-RunLock"]).toContain("[IO.FileShare]::None");
    expect(script).not.toMatch(/Remove-Item[^\n]*\$LockFile/);
    expect(script).toContain("name exactly one mode: -Seed, -Sweep, -DryRun, -Live or -EveryDay");
  });

  it("runs commands inside a container only in the shadow's, after reading its compose project (production is never entered)", () => {
    const execs = calls(/docker exec -i [^\s]+/g);
    expect(execs).toEqual([
      "docker exec -i $shadow",
      "docker exec -i $shadow",
      "docker exec -i $($Config.SHADOW_APP_CONTAINER)",
    ]);
    // the guard stands before the hourly run's commands and before the import, which is checked once more at the moment
    expect(functions["Invoke-Run"]?.indexOf("Get-ShadowRefusal")).toBeLessThan(
      functions["Invoke-Run"]?.indexOf("docker exec") ?? 0,
    );
    expect(calls(/Get-ShadowRefusal/g)).toHaveLength(4);
    expect(functions["Get-ShadowRefusal"]).toContain("PRODUCTION_DB_CONTAINER");
    expect(functions["Get-ShadowRefusal"]).toContain("-cne $Config.SHADOW_COMPOSE_PROJECT");
  });

  it("starts every line of runs.log with the run's start hour (UTC) and its whole minutes", () => {
    expect(functions["Write-Log"]).toContain("'{0:yyyy-MM-ddTHH}Z ' -f $Start");
    expect(functions["Write-Log"]).toContain(
      "[int][math]::Floor(([datetime]::UtcNow - $Start).TotalMinutes)",
    );
    expect(script).toContain("$(if ($Hourly) { 'runs.log' } else { 'seed.log' })");
  });

  it("writes the seed's export size and the whole minutes of its two stages, and the import's count line, to seed.log", () => {
    expect(script).toMatch(/seed: export \$bytes bytes, \$exportMinutes minutes/);
    expect(script).toMatch(
      /seed: import \$\(\[int\]\[math\]::Floor\(\$watch\.Elapsed\.TotalMinutes\)\) minutes/,
    );
    expect(script).toContain("seed: import counts $count");
  });
});

describe("the sessions on production: limits (R42 10, R49 4, R50 1 e)", () => {
  const compare = text("compare.sql");
  const exporting = text("export.sql");

  it("limits the hourly compare.sql to 2 minutes, and the every-day comparison to 30 minutes of statement and of transaction", () => {
    expect(compare).toMatch(
      /\\if :every\nSET statement_timeout = '30min';\nSET transaction_timeout = '30min';\n\\else\nSET transaction_timeout = '2min';\n\\endif\nBEGIN/,
    );
  });

  it("limits the directory export to 2 minutes and leaves the whole export the role's", () => {
    expect(exporting).toMatch(/\\if :directory\nSET transaction_timeout = '2min';\n\\endif\nBEGIN/);
    expect(exporting.match(/transaction_timeout/g)).toHaveLength(1);
  });

  it("sets no statement limit of 30 minutes for the hourly session", () => {
    expect(compare.match(/statement_timeout/g)).toHaveLength(1);
  });
});
