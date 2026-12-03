// The stand-ins of the offline tests of scripts/mapdata/pin-source.sh, which keeps the dated
// copies of the map build's two public sources in the package of the map data. curl, oras and
// unzip answer from files, so nothing the tests do touches the network or a registry; every call
// they get is logged. oras remembers the tags it is given, also one in the reference of a push, and
// shows a manifest only for the reference it has: the pushed digest or one of its tags. A request
// of one stage can be made to fail the way curl does when the host does not answer (exit 7), the
// stage `manifest` the same way from oras; the stages `tags`, `push` and `tag` fail the way oras
// does (exit 1). The stand-in `unzip` reads a "zip" as the list of its members, a first line BAD
// being a damaged one. The script's other tools (node, awk, coreutils) are the real ones.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const script = new URL("./mapdata/pin-source.sh", import.meta.url).pathname;
export const repository = "ghcr.io/jenspenneman/trail-mapdata";
export const waterUrl = "https://osmdata.openstreetmap.de/download/water-polygons-split-3857.zip";
export const pushedDigest = `sha256:${"d".repeat(64)}`;
export const waterZip = ["shp", "shx", "dbf", "prj"]
  .map((suffix) => `water-polygons-split-3857/water_polygons.${suffix}`)
  .join("\n");
export const sha256 = (/** @type {string} */ text) =>
  createHash("sha256").update(text).digest("hex");

const tools = {
  curl: `
echo "curl $*" >>"$STATE/calls"
out='' dump='' head=false url=''
while [ $# -gt 0 ]; do
  case $1 in -o) out=$2; shift ;; -D) dump=$2; shift ;; -I) head=true ;; https://*) url=$1 ;; esac
  shift
done
case $url in
  https://ghcr.io/token*) stage=token ;;
  https://ghcr.io/v2/*) stage=blob ;;
  *) if $head; then stage=head; else stage=get; fi ;;
esac
[ "$stage" != "$(cat "$STATE/fail")" ] || exit 7
case $stage in
  token) cat "$STATE/token" ;;
  blob) cp "$STATE/blob" "$out" ;;
  head) cat "$STATE/head" ;;
  get) cp "$STATE/zip" "$out"; cp "$STATE/got" "$dump" ;;
esac`,
  oras: `
echo "oras $*" >>"$STATE/calls"
case $1 in
  repo) [ "$(cat "$STATE/fail")" != tags ] || exit 1; cat "$STATE/tags" ;;
  manifest)
    [ "$(cat "$STATE/fail")" != manifest ] || exit 7
    [ "$3" = "${repository}@${pushedDigest}" ] || grep -qxF "\${3#${repository}:}" "$STATE/tags" || exit 1
    cat "$STATE/manifest" ;;
  push)
    [ "$(cat "$STATE/fail")" != push ] || exit 1
    for arg; do case $arg in ${repository}:*) echo "\${arg#${repository}:}" >>"$STATE/tags" ;; esac; done
    eval "last=\\\${$#}"; [ -f "\${last%%:*}" ] || exit 1; echo "${pushedDigest}" ;;
  tag) [ "$(cat "$STATE/fail")" != tag ] || exit 1; echo "$3" >>"$STATE/tags" ;;
esac`,
  unzip: `
[ "$(head -n 1 "$2")" != BAD ] || exit 1
[ "$1" = -tq ] || cat "$2"`,
};

/** @param {string} modified */
export const headers = (modified) => `HTTP/2 200\r\ncontent-length: 5\r\n${modified}\r\n\r\n`;
export const modified = (/** @type {string} */ date) => `last-modified: ${date}`;
export const dec3 = "Thu, 03 Dec 2026 01:55:07 GMT";

/**
 * @typedef {object} Case
 * @property {string} [source]
 * @property {string} [zip] the members of the file the host serves
 * @property {string} [head] the headers of the host's answer to a HEAD request
 * @property {string} [got] the headers that come with the file
 * @property {string} [tags] the tags of the package
 * @property {string} [blob] what an anonymous pull of the pushed file gets
 * @property {string} [layer] the registry's layers, as a manifest's JSON
 * @property {string} [manifest] the registry's whole answer, when it is not built from the layer
 * @property {string} [token]
 * @property {"head" | "get" | "token" | "blob" | "manifest" | "tags" | "push" | "tag"} [fail] the request that gets no answer
 * @property {string} [code] the script, when a test pins another SHA-256
 */
/** @param {Case} options */
export function run({
  source = "water-polygons",
  zip = waterZip,
  head = headers(modified(dec3)),
  got = headers(modified(dec3)),
  tags = "monaco\nmonaco-20261203\nwater-polygons-20260901\nwater-polygons-latest\n",
  blob = zip,
  layer = `{"digest":"sha256:${sha256(zip)}","size":${Buffer.byteLength(zip)}}`,
  manifest = `{"layers":[${layer}]}`,
  token = '{"token":"anonymous"}',
  fail,
  code = readFileSync(script, "utf8"),
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pin-source-"));
  try {
    for (const [name, text] of Object.entries(tools)) {
      writeFileSync(join(dir, name), `#!/usr/bin/env bash\nset -eu\n${text}\n`);
      chmodSync(join(dir, name), 0o755);
    }
    const files = {
      zip,
      head,
      got,
      tags,
      blob,
      token,
      fail: fail ?? "",
      manifest,
      calls: "",
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    writeFileSync(join(dir, "script.sh"), code);
    const proc = spawnSync("bash", [join(dir, "script.sh"), source], {
      encoding: "utf8",
      env: {
        PATH: `${dir}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
        STATE: dir,
        GITHUB_STEP_SUMMARY: join(dir, "summary"),
      },
    });
    const calls = readFileSync(join(dir, "calls"), "utf8").split("\n").filter(Boolean);
    let summary = "";
    try {
      summary = readFileSync(join(dir, "summary"), "utf8");
    } catch {
      // no summary is written when nothing is pinned
    }
    return { ...proc, calls, summary, tags: readFileSync(join(dir, "tags"), "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const pushes = (/** @type {string[]} */ calls) =>
  calls.filter((c) => c.startsWith("oras push"));
export const tagCalls = (/** @type {string[]} */ calls) =>
  calls.filter((c) => c.startsWith("oras tag"));
