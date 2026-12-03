// What keeps the dated copies of the build's sources (scripts/mapdata/pin-source.sh, started by
// .github/workflows/mapdata-sources.yml) out of the reach of everything else: the retention
// script refuses their names, no region has one, and the workflow starts by hand only, with the
// one write permission, and touches no region's artefact. Nothing here starts a tool of the
// registry: retain.sh runs with an empty PATH, so it stops at the first tool it would need.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

/** @param {string} path */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const workflow = read("../.github/workflows/mapdata-sources.yml");
const code = workflow.replace(/#.*$/gm, "");
const sources = [...read("./mapdata/pin-source.sh").matchAll(/^ {2}([a-z-]+)\)$/gm)].map(
  (m) => m[1] ?? "",
);

/** @param {string} region */
function retain(region) {
  const empty = mkdtempSync(join(tmpdir(), "retain-"));
  try {
    return spawnSync(
      "bash",
      [
        "-c",
        'PATH=$EMPTY exec "$BASH" "$0" "$@"',
        new URL("./mapdata/retain.sh", import.meta.url).pathname,
        "--owner",
        "someone",
        "--region",
        region,
      ],
      { encoding: "utf8", env: { PATH: process.env["PATH"], EMPTY: empty } },
    );
  } finally {
    rmSync(empty, { recursive: true });
  }
}

test("the script knows the two sources the workflow copies", () => {
  assert.deepEqual(sources, ["water-polygons", "natural-earth"]);
  assert.match(workflow, /^ {8}source: \[water-polygons, natural-earth\]$/m);
});

test("retain.sh refuses a source's name as a region, and no region has one", () => {
  for (const source of sources) {
    const result = retain(source);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /is a pinned source of the build/);
  }
  const regions = Object.keys(JSON.parse(read("./mapdata/regions.json")));
  assert.deepEqual(
    regions.filter((region) => sources.includes(region)),
    [],
  );
  for (const region of regions) {
    assert.doesNotMatch(retain(region).stderr, /pinned source/, `${region} is refused as a source`);
  }
});

test("the workflow starts by hand only, and takes no input", () => {
  assert.match(workflow, /^on:\n {2}workflow_dispatch:\n\npermissions:/m);
  assert.doesNotMatch(workflow, /^\s+(?:inputs|schedule|push|pull_request\w*|workflow_call):/m);
  assert.doesNotMatch(workflow, /inputs\./);
});

test("the one permission to write is the package's, in the one job, which runs on the default branch only and one run per source at a time", () => {
  assert.match(code, /^permissions:\n {2}contents: read\n\n/m);
  assert.deepEqual(code.match(/^\s+\w[\w-]*: write$/gm), ["      packages: write"]);
  assert.equal(code.split("\njobs:\n")[1]?.match(/^ {2}\w[\w-]*:$/gm)?.length, 1);
  // Only this keeps two runs of one source from pushing and tagging one day twice
  assert.match(
    code,
    /^ {4}concurrency:\n {6}group: mapdata-source-\$\{\{ matrix\.source \}\}\n {6}cancel-in-progress: false$/m,
  );
  assert.match(
    code,
    /^ {4}if: \$\{\{ github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\) \}\}$/m,
  );
});

test("it runs pin-source.sh with a source's name and nothing that moves a region's tag", () => {
  assert.deepEqual(code.match(/scripts\/mapdata\/\S+/g), ["scripts/mapdata/pin-source.sh"]);
  assert.doesNotMatch(code, /publish\.sh|retain\.sh|oras (?:push|tag|copy)|gh api/);
  for (const action of workflow.matchAll(/uses: (\S+)/g)) {
    assert.match(action[1] ?? "", /@[0-9a-f]{40}$/, "an action is pinned by its commit");
  }
});
