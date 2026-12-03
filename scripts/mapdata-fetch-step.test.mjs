// The fetch step of .github/workflows/mapdata-region.yml: how the exit status of
// scripts/mapdata/fetch.sh becomes the attempt's outcome and the job's result. The step's own
// script is taken from the workflow and run as GitHub runs it (bash -eo pipefail) beside a
// stand-in fetch.sh that only exits with a chosen status; nothing here touches the network.
//
//   status 0 -> outcome `fetched`, job green
//   status 3 -> outcome `refused`, job green on attempts 1 to 3, red on attempt 4
//   any other -> job red at once with that status, no outcome, so no attempt follows
//   simulate-refusals N -> attempts 1 to N are refused without calling fetch.sh
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// the `run` of the step with `id: fetch`: its lines, indented ten spaces
const workflow = readFileSync(
  new URL("../.github/workflows/mapdata-region.yml", import.meta.url),
  "utf8",
).split("\n");
const start = workflow.indexOf("      - id: fetch");
const run = workflow.indexOf("        run: |", start);
assert.ok(start > 0 && run > start, "the fetch step is not where this test reads it");
const body = workflow.slice(run + 1);
const end = body.findIndex((line) => line !== "" && !line.startsWith("          "));
const script = body
  .slice(0, end)
  .map((line) => line.slice(10))
  .join("\n");

/**
 * @param {{ attempt: number; simulate?: number; status?: number; extract?: string }} step
 */
function runStep({ attempt, simulate = 0, status = 0, extract = "" }) {
  const dir = mkdtempSync(join(tmpdir(), "fetch-step-"));
  try {
    mkdirSync(join(dir, "scripts/mapdata"), { recursive: true });
    mkdirSync(join(dir, "temp"));
    const standIn = join(dir, "scripts/mapdata/fetch.sh");
    // what it is told reaches it through the environment: CALLS, STATUS
    writeFileSync(
      standIn,
      '#!/usr/bin/env bash\necho "$*" >>"$CALLS"\necho "stand-in fetch.sh ended with $STATUS"\nexit "$STATUS"\n',
    );
    chmodSync(standIn, 0o755);
    for (const name of ["calls", "output", "summary"]) writeFileSync(join(dir, name), "");
    const proc = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
      cwd: dir,
      encoding: "utf8",
      env: {
        PATH: "/usr/bin:/bin",
        CALLS: join(dir, "calls"),
        STATUS: String(status),
        ATTEMPT: String(attempt),
        SIMULATE: String(simulate),
        EXTRACT: extract,
        REGION: "monaco",
        RUNNER_TEMP: join(dir, "temp"),
        RUNNER_OS: "Linux",
        RUNNER_ARCH: "ARM64",
        GITHUB_OUTPUT: join(dir, "output"),
        GITHUB_STEP_SUMMARY: join(dir, "summary"),
      },
    });
    const lines = (/** @type {string} */ name) =>
      readFileSync(join(dir, name), "utf8").split("\n").filter(Boolean);
    return {
      code: proc.status,
      stdout: proc.stdout,
      calls: lines("calls").map((call) => call.replaceAll(dir, "")),
      output: lines("output"),
      summary: readFileSync(join(dir, "summary"), "utf8"),
    };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const notice = (/** @type {number} */ attempt) =>
  `::notice title=Map data::monaco: attempt ${attempt} was refused; the next one runs on a fresh runner.`;
const exhausted =
  "::error title=Map data::monaco: could not connect to Geofabrik from four runners.";

test("fetch.sh's success is the outcome fetched, and the job is green", () => {
  const got = runStep({ attempt: 1 });
  assert.equal(got.code, 0);
  assert.deepEqual(got.output, ["outcome=fetched"]);
  assert.match(
    got.summary,
    /^monaco, attempt 1, Linux ARM64, .*: fetched \(\d+ s\): stand-in fetch\.sh ended with 0\n/,
  );
  assert.doesNotMatch(got.stdout, /::(notice|error)/);
});

test("fetch.sh's status 3 is the outcome refused: green on attempts 1 to 3, red on attempt 4", () => {
  for (const attempt of [1, 2, 3]) {
    const got = runStep({ attempt, status: 3 });
    assert.equal(got.code, 0, `attempt ${attempt}`);
    assert.deepEqual(got.output, ["outcome=refused"]);
    assert.ok(got.stdout.includes(notice(attempt)), `attempt ${attempt}: ${got.stdout}`);
    assert.doesNotMatch(got.stdout, /::error/);
    assert.match(got.summary, /: refused \(\d+ s\): stand-in fetch\.sh ended with 3\n/);
  }
  const last = runStep({ attempt: 4, status: 3 });
  assert.equal(last.code, 1);
  assert.deepEqual(last.output, []);
  assert.ok(last.stdout.includes(exhausted), last.stdout);
  assert.match(last.summary, /: refused \(\d+ s\):/);
});

test("every other status fails the job at once with that status and no outcome", () => {
  for (const status of [1, 2, 22, 28, 124]) {
    for (const attempt of [1, 4]) {
      const got = runStep({ attempt, status });
      assert.equal(got.code, status, `status ${status}, attempt ${attempt}`);
      assert.deepEqual(got.output, [], `status ${status}, attempt ${attempt}`);
      assert.doesNotMatch(got.stdout, /::(notice|error)/);
      assert.match(got.summary, /: failed \(\d+ s\):/);
      assert.equal(got.calls.length, 1);
    }
  }
});

test("exactly as many attempts are refused without a call as simulate-refusals says", () => {
  for (const simulate of [0, 1, 2, 3, 4]) {
    for (const attempt of [1, 2, 3, 4]) {
      const where = `simulate ${simulate}, attempt ${attempt}`;
      const got = runStep({ attempt, simulate });
      if (simulate < attempt) {
        // a real download, which the stand-in ends well
        assert.deepEqual(got.calls.length, 1, where);
        assert.equal(got.code, 0, where);
        assert.deepEqual(got.output, ["outcome=fetched"], where);
      } else {
        assert.deepEqual(got.calls, [], where);
        assert.match(got.summary, /: refused \(\d+ s\): error: simulated refusal/, where);
        if (attempt < 4) {
          assert.equal(got.code, 0, where);
          assert.deepEqual(got.output, ["outcome=refused"], where);
        } else {
          assert.equal(got.code, 1, where);
          assert.deepEqual(got.output, [], where);
          assert.ok(got.stdout.includes(exhausted), where);
        }
      }
    }
  }
});

test("fetch.sh is called for the region into the runner's temp directory, with the day only when asked", () => {
  assert.deepEqual(runStep({ attempt: 1 }).calls, ["--to /temp/extract monaco"]);
  assert.deepEqual(runStep({ attempt: 1, extract: "261201" }).calls, [
    "--to /temp/extract --extract 261201 monaco",
  ]);
});
