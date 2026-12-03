// Offline tests of scripts/mapdata/geofabrik.sh, which decides what the monthly map build
// downloads: every answer of Geofabrik is canned, so nothing here touches the network. Each
// test names the requests the script is expected to make, and the address it settles on.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const script = new URL("./mapdata/geofabrik.sh", import.meta.url).pathname;
const gf = "https://download.geofabrik.de/europe";
/** @param {string} name */
const flat = (name) => `${gf}/${name}`;
/** @param {string} name */
const dir = (name) => `${gf}/${name}/${name}`;
/** @param {string} host @param {string} name */
const ftp = (host, name) => `https://${host}/pub/misc/openstreetmap/download.geofabrik.de/${name}`;
/** @param {string} name */
const mirror = (name) => ftp("ftp.gwdg.de", name);
/** @param {string} name */
const mirror5 = (name) => ftp("ftp5.gwdg.de", name);
/** @param {number} code @param {string} to */
const redirect = (code, to) => `${code} - ${to} -`;
/** @param {number} size @param {string} modified */
const ok = (size, modified) => `200 ${size} - ${modified}`;
/** @param {string} url Geofabrik writes its own redirects with this scheme */
const http = (url) => url.replace("https:", "http:");
const dated = "Wed, 02 Dec 2026 01:47:47 GMT";

// The driver sources the script with `head_request` replaced by a stand-in that holds a fixed
// list of answers: ANSWERS has lines "url<TAB>answer", the n-th request of a url gets its n-th
// answer ("fail N" is a failed curl with exit status N), and a request that has no answer left
// stops the run at once, so nothing can loop or hang. Every request is logged to LOG.
const driver = `
set -euo pipefail
die() { printf 'error: %s\\n' "$*" >&2; exit 1; }
. "$SCRIPT"
head_request() {
  printf '%s\\n' "$1" >>"$LOG"
  local answer
  answer=$(awk -F'\\t' -v url="$1" -v n="$(grep -cxF -- "$1" "$LOG")" '$1 == url && ++seen == n { print $2 }' "$ANSWERS")
  [ -n "$answer" ] || { printf 'stand-in: no answer left for %s\\n' "$1" >&2; exit 99; }
  case $answer in "fail "*) return "\${answer#fail }" ;; esac
  printf '%s\\n' "$answer"
}
days_ago() { case $1 in 0) echo 261203 ;; 1) echo 261202 ;; 2) echo 261201 ;; *) echo 261130 ;; esac; }
retry_delay=0
geofabrik_path=$REGION
extract=$EXTRACT
resolve_extract
printf 'url=%s\\nsource=%s\\nmirror=%s\\nbase=%s\\n' "$pbf_url" "$pbf_source" "$pbf_mirror" "$geofabrik_base"
`;

/** @param {Record<string, string[]>} answers @param {{ region?: string; extract?: string }} [options] */
function resolve(answers, { region = "europe/belgium", extract = "" } = {}) {
  const work = mkdtempSync(join(tmpdir(), "geofabrik-"));
  try {
    const lines = Object.entries(answers).flatMap(([url, list]) => list.map((a) => `${url}\t${a}`));
    writeFileSync(join(work, "answers"), `${lines.join("\n")}\n`);
    writeFileSync(join(work, "log"), "");
    const run = spawnSync("bash", ["-c", driver], {
      encoding: "utf8",
      env: {
        PATH: process.env["PATH"],
        SCRIPT: script,
        ANSWERS: join(work, "answers"),
        LOG: join(work, "log"),
        REGION: region,
        EXTRACT: extract,
      },
    });
    const requests = readFileSync(join(work, "log"), "utf8").split("\n").filter(Boolean);
    const found = Object.fromEntries(
      run.stdout
        .split("\n")
        .filter(Boolean)
        .map((l) => l.split(/=(.*)/s).slice(0, 2)),
    );
    assert.doesNotMatch(run.stderr, /stand-in:/, "the script asked for more than the test holds");
    for (const request of requests) {
      assert.ok(request.startsWith("https://"), `the script asked over http: ${request}`);
    }
    return {
      ok: run.status === 0,
      status: run.status,
      found,
      requests,
      stderr: run.stderr,
    };
  } finally {
    rmSync(work, { recursive: true });
  }
}

/** @param {ReturnType<typeof resolve>} got @param {RegExp} message */
function refused(got, message) {
  assert.equal(got.ok, false);
  assert.match(got.stderr, message);
}

const belgiumLatest = `${flat("belgium")}-latest.osm.pbf`;
const belgiumDirLatest = `${dir("belgium")}-latest.osm.pbf`;
const belgiumToday = `${dir("belgium")}-261201.osm.pbf`;
// Geofabrik's answers of 3 Dec 2026 as received, scheme included: the flat name 301 to the
// directory over http, the directory's latest file 307 to the dated file over http
const toDirectory = {
  [belgiumLatest]: [redirect(301, http(belgiumDirLatest))],
};
const toToday = {
  [belgiumDirLatest]: [redirect(307, http(belgiumToday))],
  [belgiumToday]: [ok(1, dated)],
};

test("today's answer for Belgium: the directory, then the dated file in it, both followed over https", () => {
  const got = resolve({ ...toDirectory, ...toToday });
  assert.deepEqual(got.found, {
    url: belgiumToday,
    source: belgiumToday,
    mirror: "",
    base: dir("belgium"),
  });
  assert.deepEqual(got.requests, [belgiumLatest, belgiumDirLatest, belgiumToday]);
});

// all six paths of regions.json (world builds europe/monaco), the answers word for word as
// Geofabrik gave them on 3 Dec 2026; only the dated file's size is not from that day
test("every region as Geofabrik answered on 3 Dec 2026", () => {
  for (const name of ["monaco", "luxembourg", "belgium", "netherlands", "france"]) {
    const got = resolve(
      {
        [`${flat(name)}-latest.osm.pbf`]: [
          redirect(301, `http://download.geofabrik.de/europe/${name}/${name}-latest.osm.pbf`),
        ],
        [`${dir(name)}-latest.osm.pbf`]: [
          redirect(307, `http://download.geofabrik.de/europe/${name}/${name}-261201.osm.pbf`),
        ],
        [`${dir(name)}-261201.osm.pbf`]: [ok(1, dated)],
      },
      { region: `europe/${name}` },
    );
    assert.deepEqual(got.found, {
      url: `${dir(name)}-261201.osm.pbf`,
      source: `${dir(name)}-261201.osm.pbf`,
      mirror: "",
      base: dir(name),
    });
  }
});

test("November's answer: the flat dated file, and a latest file that answers 200 itself", () => {
  const flatDated = `${flat("belgium")}-261101.osm.pbf`;
  const got = resolve({
    [belgiumLatest]: [redirect(307, http(flatDated))],
    [flatDated]: [ok(1, dated)],
  });
  assert.deepEqual(got.found, {
    url: flatDated,
    source: flatDated,
    mirror: "",
    base: flat("belgium"),
  });
  const direct = resolve({ [belgiumLatest]: [ok(1, dated)] });
  assert.deepEqual(direct.found, {
    url: belgiumLatest,
    source: belgiumLatest,
    mirror: "",
    base: flat("belgium"),
  });
});

test("a move from the directory back to the flat layout is followed", () => {
  const got = resolve({
    ...toDirectory,
    [belgiumDirLatest]: [redirect(302, http(belgiumLatest))],
    [belgiumLatest]: [
      redirect(301, http(belgiumDirLatest)),
      redirect(308, http(`${flat("belgium")}-261201.osm.pbf`)),
    ],
    [`${flat("belgium")}-261201.osm.pbf`]: [ok(1, dated)],
  });
  assert.equal(got.found["url"], `${flat("belgium")}-261201.osm.pbf`);
  assert.deepEqual(got.requests, [
    belgiumLatest,
    belgiumDirLatest,
    belgiumLatest,
    `${flat("belgium")}-261201.osm.pbf`,
  ]);
});

const germanyLatest = `${flat("germany")}-latest.osm.pbf`;
const germanyDirLatest = `${dir("germany")}-latest.osm.pbf`;
const germanyToday = `${dir("germany")}-261201.osm.pbf`;
const germanyDay = (/** @type {string} */ day) => `${dir("germany")}-${day}.osm.pbf`;
const none = "404 - - -";
const size = 4894998737;
/** @param {(name: string) => string} host @param {Record<string, string[]>} [days] the answers for the last four days' dated files */
const germany = (host, days = {}) => ({
  [germanyLatest]: [redirect(301, http(germanyDirLatest))],
  [germanyDirLatest]: [redirect(307, host("germany-latest.osm.pbf"))],
  [host("germany-latest.osm.pbf")]: [ok(size, dated)],
  [germanyDay("261203")]: [none],
  [germanyDay("261202")]: [none],
  [germanyToday]: [ok(size, dated)],
  [germanyDay("261130")]: [none],
  ...days,
});

test("Germany today (a mirror redirect over https): the mirror ftp.gwdg.de, matched to its dated file by size and time", () => {
  const got = resolve(germany(mirror), { region: "europe/germany" });
  const url = mirror("germany-latest.osm.pbf");
  assert.deepEqual(got.found, {
    url: germanyToday,
    source: url,
    mirror: url,
    base: dir("germany"),
  });
  assert.deepEqual(got.requests.slice(-4), [
    url,
    germanyDay("261203"),
    germanyDay("261202"),
    germanyToday,
  ]);
});

test("Germany in November: the mirror ftp5.gwdg.de, and the flat layout's dated files", () => {
  const flatToday = `${flat("germany")}-261201.osm.pbf`;
  const url = mirror5("germany-latest.osm.pbf");
  const got = resolve(
    {
      [germanyLatest]: [redirect(302, url)],
      [url]: [ok(7, dated)],
      [`${flat("germany")}-261203.osm.pbf`]: [none],
      [`${flat("germany")}-261202.osm.pbf`]: [none],
      [flatToday]: [ok(7, dated)],
    },
    { region: "europe/germany" },
  );
  assert.equal(got.found["source"], url);
  assert.equal(got.found["base"], flat("germany"));
});

// the mirror's file is a dated file of the last four days when size and time are the same
const lookup = (/** @type {Record<string, string[]>} */ days) =>
  resolve(germany(mirror, days), { region: "europe/germany" });
const lastFour = /none of Geofabrik's dated extracts of the last four days/;

test("the mirror's file may be the dated file of the fourth day", () => {
  const got = lookup({
    [germanyToday]: [none],
    [germanyDay("261130")]: [ok(size, dated)],
  });
  assert.equal(got.found["url"], germanyDay("261130"));
  assert.equal(got.requests.length, 7);
});

test("a mirror file whose dated file has another time is refused", () => {
  const got = lookup({
    [germanyToday]: [ok(size, "Tue, 01 Dec 2026 01:47:47 GMT")],
  });
  refused(got, lastFour);
  assert.equal(got.requests.length, 7);
});

test("a mirror file whose dated file has another size is refused", () => {
  const got = lookup({ [germanyToday]: [ok(size + 1, dated)] });
  refused(got, lastFour);
  assert.equal(got.requests.length, 7);
});

test("a mirror file that Geofabrik has no dated file for, or that the mirror refuses, is refused", () => {
  refused(lookup({ [germanyToday]: [none] }), lastFour);
  refused(
    resolve(
      { ...germany(mirror), [mirror("germany-latest.osm.pbf")]: ["403 - - -"] },
      { region: "europe/germany" },
    ),
    /mirror answered 403/,
  );
});

test("--extract takes the directory layout first, then the flat one, else it names both", () => {
  const inDirectory = resolve(
    { [`${dir("belgium")}-261027.osm.pbf`]: [ok(1, dated)] },
    { extract: "261027" },
  );
  assert.equal(inDirectory.found["base"], dir("belgium"));
  const inFlat = resolve(
    {
      [`${dir("belgium")}-261027.osm.pbf`]: [none],
      [`${flat("belgium")}-261027.osm.pbf`]: [ok(1, dated)],
    },
    { extract: "261027" },
  );
  assert.equal(inFlat.found["url"], `${flat("belgium")}-261027.osm.pbf`);
  assert.deepEqual(inFlat.requests, [
    `${dir("belgium")}-261027.osm.pbf`,
    `${flat("belgium")}-261027.osm.pbf`,
  ]);
  refused(
    resolve(
      {
        [`${dir("belgium")}-261027.osm.pbf`]: [none],
        [`${flat("belgium")}-261027.osm.pbf`]: [none],
      },
      { extract: "261027" },
    ),
    /no europe\/belgium-261027\.osm\.pbf, in either layout \(last answer 404\)/,
  );
});

// each refusal is one redirect from the flat address; the script must stop at once, name the
// answer it received (as received: with the scheme http when it came so), and never ask the
// address it was sent to. The two forms Geofabrik may send to are each refused when changed in
// every way that matters: the scheme, the host, the user information, text after the name, the
// region, whether sent over https or over http.
/** @param {string} text */
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** @param {string} what @param {string} to */
function refusedRedirect(what, to) {
  test(`refused: ${what}`, () => {
    const got = resolve({ [belgiumLatest]: [redirect(301, to)] });
    refused(
      got,
      new RegExp(`Geofabrik sent .*-latest.osm.pbf to ${literal(to)}, which is none of the forms`),
    );
    assert.deepEqual(got.requests, [belgiumLatest]);
  });
}

/** @type {Record<string, (url: string) => string>} */
const changes = {
  "over another scheme": (url) => url.replace("https:", "ftp:"),
  "on a look-alike host": (url) => url.replace("geofabrik.de", "geofabrik.de.example.org"),
  "on another host": (url) => url.replace("download.geofabrik.de", "example.org"),
  "with user information": (url) => url.replace("geofabrik.de/", "geofabrik.de@example.org/"),
  "with a query string": (url) => `${url}?x=1`,
  "with a fragment": (url) => `${url}#x`,
  "for another region": (url) => url.replaceAll("belgium", "luxembourg"),
};

for (const [form, to] of Object.entries({
  "the latest file": belgiumDirLatest,
  "a dated file": belgiumToday,
})) {
  for (const [change, apply] of Object.entries(changes)) {
    refusedRedirect(`${form} ${change}`, apply(to));
    refusedRedirect(`${form} ${change}, sent over http`, http(apply(to)));
  }
}

for (const [what, to] of Object.entries({
  "a date of seven digits": `${dir("belgium")}-2612011.osm.pbf`,
  "a date of five digits": `${dir("belgium")}-26120.osm.pbf`,
  "a date with a letter": `${dir("belgium")}-26120a.osm.pbf`,
  "the poly file": `${dir("belgium")}.poly`,
  "the .md5 file": `${dir("belgium")}-261201.osm.pbf.md5`,
  "the flat file in a folder of another name": `${gf}/other/belgium-latest.osm.pbf`,
})) {
  refusedRedirect(what, to);
  refusedRedirect(`${what}, sent over http`, http(to));
}
refusedRedirect("an unknown address", "-");

const mirrorRefusals = {
  "the mirror's dated name": mirror("germany-261201.osm.pbf"),
  "a mirror path with ..": ftp("ftp.gwdg.de", "../germany-latest.osm.pbf"),
  "a directory in the mirror's path": mirror("europe/germany-latest.osm.pbf"),
  "a mirror host that is not listed": ftp("ftp6.gwdg.de", "germany-latest.osm.pbf"),
  "the mirror with a query string": `${mirror("germany-latest.osm.pbf")}?x=1`,
  "the mirror's file of another region": mirror("france-latest.osm.pbf"),
};

for (const [what, to] of Object.entries(mirrorRefusals)) {
  for (const sent of [to, http(to)]) {
    test(`refused: ${what}${sent === to ? "" : ", sent over http"}`, () => {
      const got = resolve({ [germanyLatest]: [redirect(307, sent)] }, { region: "europe/germany" });
      refused(got, new RegExp(`to ${literal(sent)}, which is none of the forms`));
      assert.deepEqual(got.requests, [germanyLatest]);
    });
  }
}

// the cap of three redirects is the only thing that ends a loop: the stand-in holds exactly
// the four answers the script may ask for, and stops the run at a fifth
test("refused: a loop, at the fourth redirect", () => {
  const loop = resolve({
    [belgiumLatest]: [redirect(301, http(belgiumDirLatest)), redirect(301, http(belgiumDirLatest))],
    [belgiumDirLatest]: [redirect(301, http(belgiumLatest)), redirect(301, http(belgiumLatest))],
  });
  refused(loop, /a fourth redirect/);
  assert.equal(loop.requests.length, 4);
});

test("refused: an answer that is not a redirect or a 200", () => {
  refused(resolve({ [belgiumLatest]: ["403 - - -"] }), /Geofabrik answered 403 for/);
});

// A redirect with the scheme http to an accepted host and form is followed over https at the
// same host and path (the resolver's stand-in fails on a request that names http); the same
// redirect over https is accepted as it always was. When the address over https does not lead to
// the file, the run stops and names both what was sent and what was asked.
test("the same redirects over https are followed as well, and the mirror over http over https", () => {
  const got = resolve({
    [belgiumLatest]: [redirect(301, belgiumDirLatest)],
    [belgiumDirLatest]: [redirect(307, belgiumToday)],
    [belgiumToday]: [ok(1, dated)],
  });
  assert.equal(got.found["url"], belgiumToday);
  const sentOverHttp = resolve(
    {
      ...germany(mirror),
      [germanyDirLatest]: [redirect(307, http(mirror("germany-latest.osm.pbf")))],
    },
    { region: "europe/germany" },
  );
  assert.equal(sentOverHttp.found["source"], mirror("germany-latest.osm.pbf"));
});

test("an address over https that does not lead to the file ends the run and names what was sent", () => {
  const sentAs = (/** @type {string} */ url) => new RegExp(`, sent as ${literal(http(url))}$`, "m");
  const latest = resolve({ ...toDirectory, [belgiumDirLatest]: [none] });
  refused(
    latest,
    new RegExp(`^error: Geofabrik answered 404 for ${literal(belgiumDirLatest)}`, "m"),
  );
  assert.match(latest.stderr, sentAs(belgiumDirLatest));
  assert.deepEqual(latest.requests, [belgiumLatest, belgiumDirLatest]);
  const file = resolve({
    ...toDirectory,
    [belgiumDirLatest]: [redirect(307, http(belgiumToday))],
    [belgiumToday]: [none],
  });
  refused(file, new RegExp(`^error: Geofabrik answered 404 for ${literal(belgiumToday)}`, "m"));
  assert.match(file.stderr, sentAs(belgiumToday));
  assert.deepEqual(file.requests, [belgiumLatest, belgiumDirLatest, belgiumToday]);
  const url = mirror("germany-latest.osm.pbf");
  const gone = resolve(
    {
      ...germany(mirror),
      [germanyDirLatest]: [redirect(307, http(url))],
      [url]: ["404 - - -"],
    },
    { region: "europe/germany" },
  );
  refused(gone, /^error: the mirror answered 404 for \S+/m);
  assert.match(gone.stderr, sentAs(url));
  // a redirect that came over https is named as asked, with nothing "sent as"
  const plain = resolve({
    [belgiumLatest]: [redirect(301, belgiumDirLatest)],
    [belgiumDirLatest]: [none],
  });
  assert.doesNotMatch(plain.stderr, /sent as/);
  // ... also when the redirect before it came over http
  const mixed = resolve({
    ...toDirectory,
    [belgiumDirLatest]: [redirect(307, belgiumToday)],
    [belgiumToday]: [none],
  });
  refused(mixed, /^error: Geofabrik answered 404 for /m);
  assert.doesNotMatch(mixed.stderr, /sent as/);
});

// curl's exit statuses: 6 host not resolved, 28 timed out, 56 connection lost
for (const [status, reason] of [
  [6, "the host could not be resolved"],
  [28, "the request timed out"],
  [56, "the connection was lost"],
]) {
  test(`curl exit status ${status} is tried again three times, then refused once with the address`, () => {
    const got = resolve({ [belgiumLatest]: Array(4).fill(`fail ${status}`) });
    assert.equal(got.requests.length, 4);
    assert.match(
      got.stderr,
      new RegExp(`retry 3 of 3 for ${literal(belgiumLatest)} in 0 s: ${reason}`),
    );
    assert.deepEqual(
      got.stderr.split("\n").filter((l) => l.startsWith("error:")),
      [`error: no answer from ${belgiumLatest}: ${reason}, after three retries`],
    );
    assert.equal(got.ok, false);
  });
}

test("a 5xx answer is tried again three times, then refused once with the address", () => {
  const got = resolve({ [belgiumLatest]: Array(4).fill("503 - - -") });
  assert.equal(got.requests.length, 4);
  assert.deepEqual(
    got.stderr.split("\n").filter((l) => l.startsWith("error:")),
    [`error: no answer from ${belgiumLatest}: answered 503, after three retries`],
  );
});

test("a retry succeeds on the answer after the failures", () => {
  const got = resolve({
    ...toDirectory,
    [belgiumLatest]: ["fail 28", "503 - - -", redirect(301, http(belgiumDirLatest))],
    ...toToday,
  });
  assert.equal(got.found["url"], belgiumToday);
  assert.deepEqual(got.requests.slice(0, 3), [belgiumLatest, belgiumLatest, belgiumLatest]);
  assert.match(got.stderr, /retry 1 of 3 for \S+ in 0 s: the request timed out/);
  assert.match(got.stderr, /retry 2 of 3 for \S+ in 0 s: answered 503/);
});

test("the address named when the retries run out is the one asked, a mirror's included", () => {
  const url = mirror("germany-latest.osm.pbf");
  const got = resolve(
    { ...germany(mirror), [url]: Array(4).fill("fail 28") },
    { region: "europe/germany" },
  );
  assert.deepEqual(
    got.stderr.split("\n").filter((l) => l.startsWith("error:")),
    [`error: no answer from ${url}: the request timed out, after three retries`],
  );
});

// every other failure ends the matter at once: a certificate failure (60), a failed TLS
// handshake (35), a refused protocol (1), and the answers that are not a 5xx
for (const status of [60, 35, 1]) {
  test(`curl exit status ${status} is not tried again`, () => {
    const got = resolve({ [belgiumLatest]: [`fail ${status}`] });
    assert.deepEqual(got.requests, [belgiumLatest]);
    assert.doesNotMatch(got.stderr, /retry/);
    assert.deepEqual(
      got.stderr.split("\n").filter((l) => l.startsWith("error:")),
      [`error: no answer from ${belgiumLatest}: curl failed with exit status ${status}`],
    );
  });
}

test("a 4xx answer and a 429 are not tried again", () => {
  assert.equal(resolve({ [belgiumLatest]: ["429 - - -"] }).requests.length, 1);
  assert.equal(resolve({ [belgiumLatest]: ["404 - - -"] }).requests.length, 1);
});

// curl exit status 7 (refused, or no route) ends the process with status 3 at once, on whichever
// request it comes: a fresh runner is the remedy, not another try from this one. The stand-in
// holds one answer per request and stops the run at a second try.
const refusedAt = (/** @type {string} */ url) =>
  new RegExp(`^error: no answer from ${literal(url)}: could not connect \\(curl exit 7\\)$`, "m");
/** @type {[string, Record<string, string[]>, string, string[], { region?: string; extract?: string }?][]} */
const refusals = [
  ["the first request", { [belgiumLatest]: ["fail 7"] }, belgiumLatest, [belgiumLatest]],
  [
    "the request after a redirect",
    { ...toDirectory, [belgiumDirLatest]: ["fail 7"] },
    belgiumDirLatest,
    [belgiumLatest, belgiumDirLatest],
  ],
  [
    "the dated file a redirect names",
    {
      ...toDirectory,
      [belgiumDirLatest]: [redirect(307, http(belgiumToday))],
      [belgiumToday]: ["fail 7"],
    },
    belgiumToday,
    [belgiumLatest, belgiumDirLatest, belgiumToday],
  ],
  [
    "the dated file asked for",
    { [`${dir("belgium")}-261201.osm.pbf`]: ["fail 7"] },
    `${dir("belgium")}-261201.osm.pbf`,
    [`${dir("belgium")}-261201.osm.pbf`],
    { extract: "261201" },
  ],
  [
    "the mirror",
    { ...germany(mirror), [mirror("germany-latest.osm.pbf")]: ["fail 7"] },
    mirror("germany-latest.osm.pbf"),
    [germanyLatest, germanyDirLatest, mirror("germany-latest.osm.pbf")],
    { region: "europe/germany" },
  ],
];
for (const [where, answers, url, requests, options] of refusals) {
  test(`a refused connection on ${where} ends with status 3, with one error line and no second try`, () => {
    const got = resolve(answers, options);
    assert.equal(got.status, 3);
    assert.deepEqual(got.requests, requests);
    assert.doesNotMatch(got.stderr, /retry/);
    assert.match(got.stderr, refusedAt(url));
    assert.equal(got.stderr.split("\n").filter((l) => l.startsWith("error:")).length, 1);
  });
}

test("every failure that is not a refused connection ends with status 1", () => {
  for (const answers of [
    { [belgiumLatest]: ["fail 60"] },
    { [belgiumLatest]: ["fail 28", "fail 28", "fail 28", "fail 28"] },
    { [belgiumLatest]: ["403 - - -"] },
  ]) {
    assert.equal(resolve(answers).status, 1);
  }
});
