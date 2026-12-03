// Offline tests of scripts/mapdata/fetch.sh, which downloads a region's extract for the monthly
// map build, and of check_extract (geofabrik.sh), with which build.sh checks it again before it
// reads a byte. curl and date are stand-ins: every answer is canned, the clock stands at
// 3 December 2026, and every call is logged, so nothing here touches the network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const fetchScript = new URL("./mapdata/fetch.sh", import.meta.url).pathname;
const library = new URL("./mapdata/geofabrik.sh", import.meta.url).pathname;
const hash = (/** @type {string} */ algorithm, /** @type {string} */ text) =>
  createHash(algorithm).update(text).digest("hex");

// curl answers from files named after the request's address: head.<key> and head.<key>.<n> (the
// headers of the n-th HEAD request), head-fail.<key> (the exit status of a HEAD request that gets
// no answer), body.<key> and body.<key>.<n> (what the n-th download brings), get-fail.<key> (one
// exit status per line, for the 1st, 2nd, ... download; a download beyond the lines succeeds) and
// no-range.<key> (a server that cannot continue a file). A download that is lost (18, 56) leaves
// four bytes more of the file, and one told to continue (-C -) goes on after the bytes it holds.
// Told to retry refused connections, curl asks again in place: the stand-in logs the three more
// calls it would make. The clock's `date +%s` is fixed; sleep only logs, so nothing waits.
const tools = {
  curl: `
all=$*
echo "curl $all" >>"$STATE/calls"
out='' head=false url='' resume=false
while [ $# -gt 0 ]; do
  case $1 in -o) out=$2; shift ;; -I) head=true ;; -C) resume=true; shift ;; https://*) url=$1 ;; esac
  shift
done
key=\${url//[^a-zA-Z0-9]/_}
nth() { n=$(($(cat "$STATE/$1.$key" 2>/dev/null || echo 0) + 1)); echo "$n" >"$STATE/$1.$key"; }
fail() {
  if [ "$1" = 7 ]; then
    case $all in *--retry-connrefused* | *--retry-all-errors*) for _ in 1 2 3; do echo "curl $all" >>"$STATE/calls"; done ;; esac
  fi
  exit "$1"
}
if $head; then
  nth head-n
  [ ! -f "$STATE/head-fail.$key" ] || fail "$(cat "$STATE/head-fail.$key")"
  answer=$STATE/head.$key.$n
  [ -f "$answer" ] || answer=$STATE/head.$key
  [ -f "$answer" ] || { echo "stand-in: no answer for $url" >&2; exit 99; }
  cat "$answer"
  exit 0
fi
nth get-n
status=$(sed -n "$n p" "$STATE/get-fail.$key" 2>/dev/null || true)
case $status in '' | 18 | 56) ;; *) fail "$status" ;; esac
if $resume && [ -f "$STATE/no-range.$key" ]; then exit 33; fi
body=$STATE/body.$key.$n
[ -f "$body" ] || body=$STATE/body.$key
[ -f "$body" ] || { echo "stand-in: no answer for $url" >&2; exit 99; }
if ! $resume; then : >"$out"; fi
held=$(wc -c <"$out" | tr -d ' ')
if [ -n "$status" ]; then tail -c +$((held + 1)) "$body" | head -c 4 >>"$out"; fail "$status"; fi
tail -c +$((held + 1)) "$body" >>"$out"`,
  sleep: `
echo "sleep $*" >>"$STATE/sleeps"`,
  date: `
if [ "$*" = +%s ]; then echo ${Date.UTC(2026, 11, 3, 12) / 1000}; else exec /bin/date "$@"; fi`,
};
const environment = (/** @type {string} */ dir) => ({
  PATH: `${dir}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
  STATE: dir,
});

const gf = "https://download.geofabrik.de/europe";
const key = (/** @type {string} */ url) => url.replace(/[^a-zA-Z0-9]/g, "_");
const redirect = (/** @type {number} */ code, /** @type {string} */ to) =>
  `HTTP/2 ${code}\r\nlocation: ${to}\r\n\r\n`;
// Geofabrik writes most of its redirects with the scheme http; the script follows them over https
const http = (/** @type {string} */ url) => url.replace("https:", "http:");
const found = (/** @type {number} */ size, /** @type {string} */ modified) =>
  `HTTP/2 200\r\ncontent-length: ${size}\r\nlast-modified: ${modified}\r\n\r\n`;

/**
 * @typedef {object} World
 * @property {Record<string, string | string[]>} [heads] the headers of a HEAD request to an address
 * @property {Record<string, string | string[]>} [gets] what a download of an address brings
 * @property {Record<string, number>} [headFails] curl's exit status for a HEAD request
 * @property {Record<string, number | number[]>} [getFails] curl's exit status for the downloads
 * @property {string[]} [noRange] addresses of servers that cannot continue a file
 */
/** @param {World} world @param {string[]} [args] */
function fetch(world, args = ["monaco"]) {
  const dir = mkdtempSync(join(tmpdir(), "fetch-"));
  try {
    for (const [name, text] of Object.entries(tools)) {
      writeFileSync(join(dir, name), `#!/usr/bin/env bash\nset -eu\n${text}\n`);
      chmodSync(join(dir, name), 0o755);
    }
    const write = (/** @type {string} */ name, /** @type {string | number} */ text) =>
      writeFileSync(join(dir, name), String(text));
    for (const name of ["calls", "sleeps"]) write(name, "");
    // a list of answers is the 1st, 2nd, ... of an address
    const answers = (/** @type {string} */ kind, /** @type {Record<string, unknown>} */ map) => {
      for (const [url, answer] of Object.entries(map)) {
        for (const [i, text] of [answer].flat().entries()) {
          write(
            Array.isArray(answer) ? `${kind}.${key(url)}.${i + 1}` : `${kind}.${key(url)}`,
            String(text),
          );
        }
      }
    };
    answers("head", world.heads ?? {});
    answers("body", world.gets ?? {});
    for (const [url, status] of Object.entries(world.headFails ?? {})) {
      write(`head-fail.${key(url)}`, status);
    }
    for (const [url, status] of Object.entries(world.getFails ?? {})) {
      write(`get-fail.${key(url)}`, [status].flat().join("\n"));
    }
    for (const url of world.noRange ?? []) write(`no-range.${key(url)}`, "");
    const to = join(dir, "extract");
    const proc = spawnSync("bash", [fetchScript, "--to", to, ...args], {
      encoding: "utf8",
      env: environment(dir),
    });
    const lines = (/** @type {string} */ name) =>
      readFileSync(join(dir, name), "utf8").split("\n").filter(Boolean);
    const record = join(to, "extract.json");
    // no request of the script ever names http, whatever Geofabrik's redirects say
    for (const call of lines("calls")) assert.doesNotMatch(call, /http:/, call);
    return {
      ...proc,
      calls: lines("calls"),
      sleeps: lines("sleeps"),
      files: existsSync(to) ? readdirSync(to).sort() : [],
      record: existsSync(record) ? JSON.parse(readFileSync(record, "utf8")) : null,
    };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

// Monaco as Geofabrik answers today (3 Dec 2026, as received): the flat name 301 to the directory
// and the directory's latest file 307 to the dated file, both over http, and the dated file 200
const pbf = "the extract's bytes";
const poly = "monaco\n1\n 7.4 43.7\nEND\nEND\n";
const dated = `${gf}/monaco/monaco-261201.osm.pbf`;
const polyUrl = `${gf}/monaco/monaco.poly`;
const md5File = (/** @type {string} */ name, /** @type {string} */ bytes = pbf) =>
  `${hash("md5", bytes)}  ${name}\n`;
const monaco = {
  heads: {
    [`${gf}/monaco-latest.osm.pbf`]: redirect(301, http(`${gf}/monaco/monaco-latest.osm.pbf`)),
    [`${gf}/monaco/monaco-latest.osm.pbf`]: redirect(307, http(dated)),
    [dated]: found(705665, "Wed, 02 Dec 2026 01:37:44 GMT"),
  },
  gets: {
    [dated]: pbf,
    [`${dated}.md5`]: md5File("monaco-261201.osm.pbf"),
    [polyUrl]: poly,
  },
};
const sums = {
  geofabrik: "europe/monaco",
  url: dated,
  mirror: "",
  md5: hash("md5", pbf),
  sha256: hash("sha256", pbf),
  bytes: Buffer.byteLength(pbf),
  polySha256: hash("sha256", poly),
};

test("the extract is checked against Geofabrik's MD5, and extract.json records what was fetched", () => {
  const got = fetch(monaco);
  assert.equal(got.status, 0, got.stderr);
  assert.deepEqual(got.files, ["extract.json", "monaco-261201.osm.pbf", "region.poly"]);
  assert.deepEqual(got.record, sums);
  assert.deepEqual(
    got.calls.map((call) => call.split(" ").at(-1)),
    [
      `${gf}/monaco-latest.osm.pbf`,
      `${gf}/monaco/monaco-latest.osm.pbf`,
      dated,
      dated,
      `${dated}.md5`,
      polyUrl,
    ],
  );
  // every request: HTTPS only, no redirect followed, and the downloads' bounded retry
  for (const call of got.calls) {
    assert.match(call, /^curl --proto =https --tlsv1\.2 -\S*[sS]+ .*--max-redirs 0 /, call);
    assert.equal(call.includes("--retry 3"), !call.includes(" -I "), call);
  }
});

test("a mirror's file is checked against the .md5 of Geofabrik's dated file, and recorded", () => {
  const germany = `${gf}/germany`;
  const mirror =
    "https://ftp.gwdg.de/pub/misc/openstreetmap/download.geofabrik.de/germany-latest.osm.pbf";
  const day = `${germany}/germany-261203.osm.pbf`;
  const world = {
    heads: {
      [`${gf}/germany-latest.osm.pbf`]: redirect(301, http(`${germany}/germany-latest.osm.pbf`)),
      [`${germany}/germany-latest.osm.pbf`]: redirect(307, mirror),
      [mirror]: found(7, "Thu, 03 Dec 2026 01:47:47 GMT"),
      [day]: found(7, "Thu, 03 Dec 2026 01:47:47 GMT"),
    },
    gets: {
      [mirror]: pbf,
      [`${day}.md5`]: md5File("germany-261203.osm.pbf"),
      [`${germany}/germany.poly`]: poly,
    },
  };
  const got = fetch(world, ["germany"]);
  assert.equal(got.status, 0, got.stderr);
  assert.deepEqual(got.record, {
    ...sums,
    geofabrik: "europe/germany",
    url: day,
    mirror,
  });
  assert.deepEqual(got.files, ["extract.json", "germany-261203.osm.pbf", "region.poly"]);
  // the file changed to the next day's during the download: once more, against that day's .md5
  const changed = fetch({ ...world, gets: { ...world.gets, [mirror]: ["another file", pbf] } }, [
    "germany",
  ]);
  assert.equal(changed.status, 0, changed.stderr);
  assert.match(changed.stdout, /does not match .*; once more/);
  assert.deepEqual(changed.record, got.record);
  // ... and when it is still not the file, the run ends
  const never = fetch({ ...world, gets: { ...world.gets, [mirror]: ["one", "two"] } }, ["germany"]);
  assert.equal(never.status, 1);
  assert.match(never.stderr, /from the mirror does not match/);
});

test("a mirror that moves on to the next day leaves the earlier day's file behind", () => {
  const germany = `${gf}/germany`;
  const mirror =
    "https://ftp.gwdg.de/pub/misc/openstreetmap/download.geofabrik.de/germany-latest.osm.pbf";
  const today = `${germany}/germany-261203.osm.pbf`;
  const yesterday = `${germany}/germany-261202.osm.pbf`;
  const before = "Wed, 02 Dec 2026 01:47:47 GMT";
  const after = "Thu, 03 Dec 2026 01:47:47 GMT";
  const got = fetch(
    {
      heads: {
        [`${gf}/germany-latest.osm.pbf`]: redirect(301, http(`${germany}/germany-latest.osm.pbf`)),
        [`${germany}/germany-latest.osm.pbf`]: redirect(307, mirror),
        [mirror]: [found(7, before), found(8, after)],
        [today]: [found(99, before), found(8, after)],
        [yesterday]: found(7, before),
      },
      gets: {
        [mirror]: ["another file", pbf],
        [`${yesterday}.md5`]: md5File("germany-261202.osm.pbf"),
        [`${today}.md5`]: md5File("germany-261203.osm.pbf"),
        [`${germany}/germany.poly`]: poly,
      },
    },
    ["germany"],
  );
  assert.equal(got.status, 0, got.stderr);
  assert.match(got.stdout, /once more/);
  assert.equal(got.record?.url, today);
  assert.deepEqual(got.files, ["extract.json", "germany-261203.osm.pbf", "region.poly"]);
});

// A connection that is refused ends with status 3 on whichever request it comes, with one error
// line that names the address, and nothing is asked after it
const flatLatest = `${gf}/monaco-latest.osm.pbf`;
const dirLatest = `${gf}/monaco/monaco-latest.osm.pbf`;
const germanyMirror =
  "https://ftp5.gwdg.de/pub/misc/openstreetmap/download.geofabrik.de/germany-latest.osm.pbf";
const refusals = /** @type {[string, World, string][]} */ ([
  ["the first request", { headFails: { [flatLatest]: 7 } }, flatLatest],
  ["the request after a redirect", { headFails: { [dirLatest]: 7 } }, dirLatest],
  ["the dated file's header request", { headFails: { [dated]: 7 } }, dated],
  ["the download", { getFails: { [dated]: 7 } }, dated],
  ["the .md5", { getFails: { [`${dated}.md5`]: 7 } }, `${dated}.md5`],
  ["the polygon", { getFails: { [polyUrl]: 7 } }, polyUrl],
]);
for (const [where, failing, address] of refusals) {
  test(`a refused connection on ${where} ends with status 3`, () => {
    const got = fetch({ ...monaco, ...failing, gets: { ...monaco.gets } });
    assert.equal(got.status, 3, got.stderr);
    assert.equal(got.calls.at(-1)?.split(" ").at(-1), address);
    // once: a curl told to retry refused connections would ask again in place
    const same = got.calls.filter(
      (call) =>
        call.endsWith(` ${address}`) && call.includes(" -I ") === Boolean(failing.headFails),
    );
    assert.equal(same.length, 1);
    assert.deepEqual(got.sleeps, []);
    assert.deepEqual(got.files, got.files.includes("monaco-261201.osm.pbf") ? [got.files[0]] : []);
    assert.equal(got.record, null);
    assert.equal(got.stderr, `error: no answer from ${address}: could not connect (curl exit 7)\n`);
  });
}

test("a refused connection to the mirror ends with status 3, on its first request and on its download", () => {
  const heads = {
    [`${gf}/germany-latest.osm.pbf`]: redirect(302, germanyMirror),
    [germanyMirror]: found(7, "Thu, 03 Dec 2026 01:47:47 GMT"),
    [`${gf}/germany-261203.osm.pbf`]: found(7, "Thu, 03 Dec 2026 01:47:47 GMT"),
  };
  const first = fetch({ heads, headFails: { [germanyMirror]: 7 } }, ["germany"]);
  assert.equal(first.status, 3);
  assert.equal(first.calls.length, 2);
  const download = fetch({ heads, getFails: { [germanyMirror]: 7 } }, ["germany"]);
  assert.equal(download.status, 3);
  assert.equal(download.calls.at(-1)?.split(" ").at(-1), germanyMirror);
  assert.equal(download.calls.filter((call) => call.endsWith(` ${germanyMirror}`)).length, 2);
});

// A connection lost during a download (curl 18, a partial file; 56, a failure while receiving) is
// tried again in place, at most three times, continuing where the file stopped (-C -) or from the
// start when the server cannot continue (curl 33); the checksum afterwards judges the bytes
const asked = (/** @type {string[]} */ calls, /** @type {string} */ address) =>
  calls.filter((call) => call.endsWith(` ${address}`) && !call.includes(" -I "));
for (const status of [18, 56]) {
  test(`a download lost with curl ${status} goes on where it stopped`, () => {
    const got = fetch({ ...monaco, getFails: { [dated]: [status, status] } });
    assert.equal(got.status, 0, got.stderr);
    // the bytes are the whole file, whatever the two losses left
    assert.deepEqual(got.record, sums);
    assert.deepEqual(got.files, ["extract.json", "monaco-261201.osm.pbf", "region.poly"]);
    assert.deepEqual(
      asked(got.calls, dated).map((call) => call.includes(" -C - ")),
      [false, true, true],
    );
    assert.deepEqual(got.sleeps, ["sleep 10", "sleep 10"]);
    assert.match(
      got.stderr,
      new RegExp(`retry 2 of 3 for ${dated} in 10 s: curl exit status ${status}`),
    );
  });
}

test("a download lost, whose server cannot continue the file, starts again from the first byte", () => {
  const got = fetch({ ...monaco, getFails: { [dated]: 56 }, noRange: [dated] });
  assert.equal(got.status, 0, got.stderr);
  assert.deepEqual(got.record, sums);
  assert.deepEqual(
    asked(got.calls, dated).map((call) => call.includes(" -C - ")),
    [false, true, false],
  );
  assert.deepEqual(got.sleeps, ["sleep 10", "sleep 10"]);
});

test("the .md5 and the polygon are downloaded again after a lost connection too, and leave no file", () => {
  const got = fetch({
    ...monaco,
    getFails: { [`${dated}.md5`]: 56, [polyUrl]: 18 },
  });
  assert.equal(got.status, 0, got.stderr);
  assert.deepEqual(got.record, sums);
  assert.deepEqual(got.files, ["extract.json", "monaco-261201.osm.pbf", "region.poly"]);
});

test("a download lost four times ends with status 1, after three retries", () => {
  const got = fetch({ ...monaco, getFails: { [dated]: [56, 18, 56, 56] } });
  assert.equal(got.status, 1);
  assert.equal(asked(got.calls, dated).length, 4);
  assert.equal(got.sleeps.length, 3);
  assert.match(
    got.stderr,
    new RegExp(`could not download ${dated}: curl exit status 56, after three retries`),
  );
  assert.equal(got.record, null);
});

test("a refusal between lost connections ends the attempt as refused", () => {
  const got = fetch({ ...monaco, getFails: { [dated]: [56, 7] } });
  assert.equal(got.status, 3, got.stderr);
  assert.equal(asked(got.calls, dated).length, 2);
  assert.equal(got.sleeps.length, 1);
  assert.equal(
    got.stderr.split("\n").filter(Boolean).at(-1),
    `error: no answer from ${dated}: could not connect (curl exit 7)`,
  );
  assert.equal(got.record, null);
});

// Everything else ends with status 1 and a message: nothing here is for a fresh runner
const failures = /** @type {[string, World, RegExp][]} */ ([
  [
    "a time-out of the download",
    { getFails: { [dated]: 28 } },
    /could not download .*curl exit status 28/,
  ],
  [
    "a 404 of the download",
    { getFails: { [dated]: 22 } },
    /could not download .*curl exit status 22/,
  ],
  ["a certificate failure on the .md5", { getFails: { [`${dated}.md5`]: 60 } }, /exit status 60/],
  ["a 404 of the polygon", { getFails: { [polyUrl]: 22 } }, /could not download .*\.poly/],
  [
    "an .md5 that names another file",
    {
      gets: {
        ...monaco.gets,
        [`${dated}.md5`]: md5File("monaco-261130.osm.pbf"),
      },
    },
    /names another file/,
  ],
  [
    "bytes that are not the .md5's",
    { gets: { ...monaco.gets, [dated]: "damaged" } },
    /does not match .*\.md5/,
  ],
  [
    "a redirect to another host",
    {
      heads: {
        ...monaco.heads,
        [dirLatest]: redirect(307, "https://example.org/monaco-261201.osm.pbf"),
      },
    },
    /none of the forms this script downloads from/,
  ],
  [
    "a redirect to another host sent over http",
    {
      heads: {
        ...monaco.heads,
        [dirLatest]: redirect(307, "http://example.org/monaco-261201.osm.pbf"),
      },
    },
    /to http:\/\/example\.org\/monaco-261201\.osm\.pbf, which is none of the forms/,
  ],
  [
    "a dated file that is not there over https, though it was sent over http",
    { heads: { ...monaco.heads, [dated]: "HTTP/2 404\r\n\r\n" } },
    /Geofabrik answered 404 for \S+monaco-261201\.osm\.pbf, sent as http:\/\/\S+monaco-261201\.osm\.pbf/,
  ],
]);
for (const [what, change, message] of failures) {
  test(`${what} ends with status 1`, () => {
    const got = fetch({ ...monaco, ...change });
    assert.equal(got.status, 1);
    assert.match(got.stderr, message);
    assert.equal(got.record, null);
  });
}

test("a region that regions.json lacks, a bad day and a missing argument end before any request", () => {
  for (const args of [["nowhere"], ["--extract", "2612", "monaco"], ["--bogus", "monaco"]]) {
    const got = fetch(monaco, args);
    assert.equal(got.status, 1, args.join(" "));
    assert.deepEqual(got.calls, []);
  }
});

// check_extract: what build.sh does before anything reads the extract. The driver sources the
// library with the directory of a fetch (extract, polygon and record, made here) and prints what
// the function sets.
const driver = `
set -euo pipefail
die() { printf 'error: %s\\n' "$*" >&2; exit 1; }
. "${library}"
geofabrik_path=europe/monaco
check_extract "$1"
printf '%s\\n' "$pbf_url" "$pbf_mirror" "$pbf_md5" "$pbf_file" "$pbf_sha256" "$pbf_bytes" "$poly_file"
`;
/** @param {(dir: string) => void} [spoil] */
function check(spoil = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), "check-extract-"));
  try {
    writeFileSync(join(dir, "monaco-261201.osm.pbf"), pbf);
    writeFileSync(join(dir, "region.poly"), poly);
    writeFileSync(join(dir, "extract.json"), JSON.stringify(sums));
    spoil(dir);
    const proc = spawnSync("bash", ["-c", driver, "driver", dir], {
      encoding: "utf8",
      env: environment(dir),
    });
    return { ...proc, dir, lines: proc.stdout.split("\n").slice(0, -1) };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test("check_extract accepts what fetch.sh recorded and sets what the build needs", () => {
  const got = check();
  assert.equal(got.status, 0, got.stderr);
  assert.deepEqual(got.lines, [
    dated,
    "",
    sums.md5,
    `${got.dir}/monaco-261201.osm.pbf`,
    sums.sha256,
    String(sums.bytes),
    `${got.dir}/region.poly`,
  ]);
});

const spoiled = /** @type {[string, (dir: string) => void, RegExp][]} */ ([
  [
    "bytes that are not Geofabrik's MD5",
    (dir) => writeFileSync(join(dir, "monaco-261201.osm.pbf"), "damaged"),
    /does not match Geofabrik's MD5/,
  ],
  [
    "bytes of Geofabrik's MD5 but not the recorded SHA-256",
    (dir) =>
      writeFileSync(join(dir, "extract.json"), JSON.stringify({ ...sums, sha256: "0".repeat(64) })),
    /does not match the SHA-256 that fetch\.sh recorded/,
  ],
  [
    "a polygon that is not the recorded one",
    (dir) => writeFileSync(join(dir, "region.poly"), "another polygon"),
    /region\.poly does not match the SHA-256/,
  ],
  [
    "an extract under another name",
    (dir) => renameSync(join(dir, "monaco-261201.osm.pbf"), join(dir, "monaco-261130.osm.pbf")),
    /holds no monaco-261201\.osm\.pbf/,
  ],
  [
    "the extract of another region, whole and with its own record",
    (dir) =>
      writeFileSync(
        join(dir, "extract.json"),
        JSON.stringify({ ...sums, geofabrik: "europe/belgium" }),
      ),
    /holds the extract of europe\/belgium, not of europe\/monaco/,
  ],
  [
    "a record that is missing",
    (dir) => rmSync(join(dir, "extract.json")),
    /holds no extract\.json/,
  ],
  [
    "a record that is not JSON",
    (dir) => writeFileSync(join(dir, "extract.json"), "<html>"),
    /extract\.json cannot be read/,
  ],
]);
for (const [what, spoil, message] of spoiled) {
  test(`check_extract refuses ${what}`, () => {
    const got = check(spoil);
    assert.equal(got.status, 1);
    assert.match(got.stderr, message);
    assert.equal(got.stdout, "");
  });
}
