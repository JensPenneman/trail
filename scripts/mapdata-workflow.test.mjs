// What the Map data workflows promise and a reader of the files can check: the chain of fetch
// attempts is bounded by the file itself, nothing but the publish job may write, and a pull
// request, a run on another branch or a run with simulated refusals cannot publish. The
// workflows' conditions cannot be run offline; their text is read here, comments left out.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/** @param {string} name */
const read = (name) =>
  readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8").replace(
    /#.*$/gm,
    "",
  );
const main = read("mapdata.yml");
const region = read("mapdata-region.yml");

/** @param {string} text @param {string} job */
const jobOf = (text, job) =>
  text.split(new RegExp(`^ {2}${job}:\\n`, "m"))[1]?.split(/^ {2}\S/m)[0] ?? "";

test("the chain is four fetch jobs on Arm, each after the one before and only when it was refused", () => {
  assert.deepEqual(region.split("\njobs:\n")[1]?.match(/^ {2}[a-z0-9-]+:$/gm), [
    "  fetch-1:",
    "  fetch-2:",
    "  fetch-3:",
    "  fetch-4:",
    "  build:",
  ]);
  for (const attempt of [1, 2, 3, 4]) {
    const job = jobOf(region, `fetch-${attempt}`);
    assert.match(job, /runs-on: ubuntu-24\.04-arm\n/);
    assert.match(job, new RegExp(`ATTEMPT: "${attempt}"`));
    if (attempt > 1) {
      assert.match(job, new RegExp(`needs: fetch-${attempt - 1}\\n`));
      assert.match(
        job,
        new RegExp(`if: needs\\.fetch-${attempt - 1}\\.outputs\\.outcome == 'refused'\\n`),
      );
    }
  }
  assert.match(region, /^ {2}build:\n {4}needs: \[fetch-1, fetch-2, fetch-3, fetch-4\]\n/m);
  assert.match(jobOf(region, "build"), /runs-on: ubuntu-24\.04\n/);
  // no loop, no re-run, no way to start another run
  assert.doesNotMatch(main + region, /\bactions: write|rerun|gh run|gh workflow/i);
});

test("no job but the publish job may write; the region workflow reads the repository only", () => {
  assert.match(region, /^permissions:\n {2}contents: read\n/m);
  assert.deepEqual(region.match(/^ {4}permissions:\n {6}contents: read\n/gm)?.length, 5);
  assert.doesNotMatch(region, /: write\b|secrets\.|id-token|packages/);
  assert.match(main, /^permissions:\n {2}contents: read\n/m);
  assert.match(jobOf(main, "region"), /^ {4}permissions:\n {6}contents: read\n/m);
  assert.deepEqual(main.match(/^\s+\w[\w-]*: write$/gm), [
    "      packages: write",
    "      id-token: write",
    "      attestations: write",
  ]);
  assert.match(
    jobOf(main, "publish"),
    /^ {4}permissions:\n {6}contents: read\n {6}packages: write\n/m,
  );
});

test("a pull request, a run with simulated refusals and a scheduled run never simulate or publish by mistake", () => {
  const publish = jobOf(main, "publish");
  assert.match(publish, /if: \$\{\{ !cancelled\(\) && github\.event_name != 'pull_request' && /);
  assert.match(publish, /needs\.regions\.outputs\.publish != '\[\]' \}\}/);
  // only a dispatch can ask for refusals, and a run that does publishes nothing
  assert.match(main, /if \[ "\$EVENT" != workflow_dispatch \]; then SIMULATE=0; fi/);
  assert.match(
    main,
    /if \[ "\$EVENT" = pull_request \] \|\| \[ "\$\{SIMULATE:-0\}" != 0 \]; then\n {12}publish='\[\]'/,
  );
  assert.match(
    main,
    /simulate-refusals:\n {8}description: .*\n {8}type: choice\n {8}options: \["0", "1", "2", "3", "4"\]/,
  );
  assert.match(main, /simulate-refusals: \$\{\{ needs\.regions\.outputs\.simulate \}\}/);
  assert.match(main, /^ {2}workflow_dispatch:\n {4}inputs:/m);
});

test("every action is pinned by its commit, and the sources cache that never hit is gone", () => {
  for (const action of (main + region).matchAll(/uses: (\S+)/g)) {
    assert.match(
      action[1] ?? "",
      /^(\.\/\.github\/workflows\/mapdata-region\.yml|\S+@[0-9a-f]{40})$/,
    );
  }
  assert.doesNotMatch(main + region, /actions\/cache|mapdata-sources-/);
});
