// Offline tests of how scripts/mapdata/build.sh gets the sources of Planetiler's profile: the dated
// copies of Natural Earth and the water polygons from the map data package by their tags, the lake
// centrelines by their address, each kept only when it is the pinned file. The driver takes the
// functions out of build.sh itself (build.sh runs when it is sourced); curl is a stand-in that
// answers from files and logs every call, so nothing here touches the network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const build = new URL("./mapdata/build.sh", import.meta.url).pathname;
const library = new URL("./mapdata/geofabrik.sh", import.meta.url).pathname;
const sha256 = (/** @type {string} */ text) => createHash("sha256").update(text).digest("hex");

const curl = `#!/usr/bin/env bash
set -eu
echo "curl $*" >>"$STATE/calls"
out='' url=''
while [ $# -gt 0 ]; do
  case $1 in -o) out=$2; shift ;; https://*) url=$1 ;; esac
  shift
done
case $url in
  https://ghcr.io/token*) cat "$STATE/token" ;;
  */manifests/*) cat "$STATE/manifest" ;;
  *) cp "$STATE/blob" "$out" ;;
esac
`;
const driver = `
set -euo pipefail
die() { printf 'error: %s\\n' "$*" >&2; exit 1; }
. "${library}"
eval "$(awk '/^(secure=|cached\\(\\))/ { print } /^(fetch_source|fetch_copy)\\(\\) \\{/ { on = 1 } on { print } /^}/ { on = 0 }' "${build}")"
package=jenspenneman/trail-mapdata
cache=$STATE/cache
mkdir -p "$cache/sources"
"$@"
`;

const file = "water-polygons-split-3857.zip";
const zip = "the water polygons";
const pin = sha256(zip);
const tag = "water-polygons-20261203";
const manifest = (/** @type {string[]} */ ...layers) =>
  JSON.stringify({ layers: layers.map((digest) => ({ digest, size: 1 })) });

/**
 * @param {string[]} command what to run in the driver
 * @param {{ blob?: string; token?: string; manifest?: string; cached?: string }} [state]
 */
function run(command, state = {}) {
  const dir = mkdtempSync(join(tmpdir(), "build-sources-"));
  try {
    writeFileSync(join(dir, "curl"), curl);
    chmodSync(join(dir, "curl"), 0o755);
    const files = {
      calls: "",
      blob: state.blob ?? zip,
      token: state.token ?? '{"token":"anonymous"}',
      manifest: state.manifest ?? manifest(`sha256:${pin}`),
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    const sources = join(dir, "cache", "sources");
    if (state.cached !== undefined) {
      mkdirSync(sources, { recursive: true });
      writeFileSync(join(sources, file), state.cached);
    }
    const proc = spawnSync("bash", ["-c", driver, "driver", ...command], {
      encoding: "utf8",
      env: {
        PATH: `${dir}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
        STATE: dir,
      },
    });
    return {
      ...proc,
      calls: readFileSync(join(dir, "calls"), "utf8").split("\n").filter(Boolean),
      cache: existsSync(sources) ? readdirSync(sources) : [],
      kept: existsSync(join(sources, file)) ? readFileSync(join(sources, file), "utf8") : null,
    };
  } finally {
    rmSync(dir, { recursive: true });
  }
}
const copy = (/** @type {Parameters<typeof run>[1]} */ state) =>
  run(["fetch_copy", file, pin, tag], state);

test("a pinned copy is pulled by its tag: token, the tag's manifest, then the blob of the pin", () => {
  const got = copy({});
  assert.equal(got.status, 0, got.stderr);
  assert.deepEqual(got.cache, [file]);
  assert.equal(got.kept, zip);
  assert.deepEqual(
    got.calls.map((call) =>
      call.replace(/^curl --proto =https --proto-redir =https --tlsv1\.2 -fsSL --retry 3 /, ""),
    ),
    [
      "https://ghcr.io/token?service=ghcr.io&scope=repository:jenspenneman/trail-mapdata:pull",
      `-H Authorization: Bearer anonymous -H Accept: application/vnd.oci.image.manifest.v1+json https://ghcr.io/v2/jenspenneman/trail-mapdata/manifests/${tag}`,
      `-H Authorization: Bearer anonymous -o ${got.calls[2]?.match(/-o (\S+\.part)/)?.[1]} https://ghcr.io/v2/jenspenneman/trail-mapdata/blobs/sha256:${pin}`,
    ],
  );
});

test("a file in the cache that is the pinned one is not fetched again, another one is replaced", () => {
  const same = copy({ cached: zip });
  assert.equal(same.status, 0, same.stderr);
  assert.deepEqual(same.calls, []);
  const other = copy({ cached: "an older file" });
  assert.equal(other.status, 0, other.stderr);
  assert.equal(other.kept, zip);
  assert.equal(other.calls.length, 3);
});

const refused = /** @type {[string, Parameters<typeof run>[1], RegExp, number][]} */ ([
  ["a blob that is not the pinned file", { blob: "another file" }, /pinned SHA-256/, 3],
  [
    "a tag that holds another file now",
    { manifest: manifest(`sha256:${"e".repeat(64)}`) },
    /does not hold its pinned file/,
    2,
  ],
  [
    "a tag that holds two layers",
    { manifest: manifest(`sha256:${pin}`, `sha256:${pin}`) },
    /does not hold its pinned file/,
    2,
  ],
  ["a token answer that is not JSON", { token: "<html>" }, /could not get a pull token/, 1],
  [
    "a manifest that is not JSON",
    { manifest: "<html>" },
    /could not read ghcr\.io\/\S+:water-polygons-20261203/,
    2,
  ],
]);
for (const [what, state, message, calls] of refused) {
  test(`${what} is refused, and nothing is kept`, () => {
    const got = copy(state);
    assert.equal(got.status, 1);
    assert.match(got.stderr, message);
    assert.equal(got.calls.length, calls, "the blob is asked for only when the tag holds the pin");
    assert.deepEqual(got.cache, []);
  });
}

test("a source by its address is kept only when it is the pinned file", () => {
  const url = "https://example.test/lake_centerline.shp.zip";
  const fetched = run(["fetch_source", file, pin, url]);
  assert.equal(fetched.status, 0, fetched.stderr);
  assert.equal(fetched.kept, zip);
  const wrong = run(["fetch_source", file, "0".repeat(64), url]);
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /does not match its pinned SHA-256/);
  assert.deepEqual(wrong.cache, []);
});
