// Offline tests of scripts/mapdata/pin-source.sh: every check that stops a run before or after its
// push (the stand-ins are in mapdata-sources-stand-ins.mjs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  dec3,
  headers,
  modified,
  pushedDigest,
  pushes,
  repository,
  run,
  script,
  sha256,
  tagCalls,
  waterUrl,
  waterZip,
} from "./mapdata-sources-stand-ins.mjs";

/** @typedef {import("./mapdata-sources-stand-ins.mjs").Case} Case */

test("Natural Earth is checked against the SHA-256 the build pins, and keeps its own day and licence", () => {
  const zip = "packages/natural_earth_vector.sqlite";
  const pinned = /expected=[0-9a-f]{64}/;
  const date = "Sat, 14 May 2022 05:28:19 GMT";
  const case_ = {
    source: "natural-earth",
    zip,
    head: headers(modified(date)),
    got: headers(modified(date)),
    tags: "",
  };
  const code = readFileSync(script, "utf8").replace(pinned, `expected=${sha256(zip)}`);
  const result = run({ ...case_, code });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^natural-earth-20220514 sha256:/);
  assert.match(pushes(result.calls)[0] ?? "", /licenses=LicenseRef-public-domain/);
  assert.match(
    pushes(result.calls)[0] ?? "",
    /natural_earth_vector\.sqlite\.zip:application\/zip$/,
  );

  const refused = run(case_);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /does not match its pinned SHA-256/);
  assert.equal(pushes(refused.calls).length, 0);
  const inBuild = /^readonly natural_earth_sha256=([0-9a-f]{64})$/m.exec(
    readFileSync(new URL("./mapdata/build.sh", import.meta.url), "utf8"),
  );
  assert.match(readFileSync(script, "utf8"), new RegExp(`expected=${inBuild?.[1]}\n`));
});

test("nothing is pushed for a file that fails a check or whose date is not newer", () => {
  const dec4 = headers(modified("Fri, 04 Dec 2026 01:55:07 GMT"));
  const cases = /** @type {[string, Case, RegExp][]} */ ([
    ["a damaged zip", { zip: `BAD\n${waterZip}` }, /not a sound zip file/],
    ["a zip without its .prj", { zip: waterZip.replace(/.*\.prj$/, "") }, /holds no \.prj member/],
    ["no date in the HEAD answer", { head: headers("") }, /sends no Last-Modified/],
    ["no date with the file", { got: headers("") }, /sent no Last-Modified date with its file/],
    ["a malformed date", { head: headers(modified("tomorrow")) }, /sends no Last-Modified/],
    [
      "a malformed date with the file",
      { got: headers(modified("tomorrow")) },
      /sent no Last-Modified/,
    ],
    [
      "a file of the day of a copy",
      { head: dec4, tags: "water-polygons-20261203\n", got: headers(modified(dec3)) },
      /a pinned copy is never replaced/,
    ],
    [
      "an older file than the newest copy",
      {
        head: dec4,
        tags: "water-polygons-20261101\n",
        got: headers(modified("Thu, 01 Oct 2026 00:00:00 GMT")),
      },
      /a pinned copy is never replaced/,
    ],
  ]);
  for (const [name, options, message] of cases) {
    const result = run(options);
    assert.notEqual(result.status, 0, name);
    assert.match(result.stderr, message, name);
    assert.equal(pushes(result.calls).length, 0, name);
  }
});

test("a date is taken from the form of an HTTP date only", () => {
  for (const date of [
    "Thu, 03 Ja 2027 01:55:07 GMT",
    "Thu, 03 Ma 2027 01:55:07 GMT",
    "Thu, 03 Xyz 2027 01:55:07 GMT",
    "Thu, 00 Dec 2026 01:55:07 GMT",
    "Thu, 32 Dec 2026 01:55:07 GMT",
    "Thu, 3 Dec 2026 01:55:07 GMT",
    "Thu, 03 Dec 26 01:55:07 GMT",
    "Xyz, 03 Dec 2026 01:55:07 GMT",
    "Thu, 03 Dec 2026",
    "Thu, 03 Dec 2026 01:55:07 UTC",
    "03 Dec 2026 01:55:07 GMT",
    "2026-12-03T01:55:07Z",
  ]) {
    const result = run({ head: headers(modified(date)) });
    assert.equal(result.status, 1, date);
    assert.match(result.stderr, /sends no Last-Modified date of the form 'Thu, 03 Dec 2026/, date);
    assert.equal(result.calls.length, 1, date);
  }
  for (const [date, tag] of /** @type {const} */ ([
    ["Fri, 31 Dec 2027 23:59:59 GMT", "20271231"],
    ["Sun, 01 Jan 2023 00:00:00 GMT", "20230101"],
  ])) {
    const result = run({ head: headers(modified(date)), got: headers(modified(date)), tags: "" });
    assert.match(result.stdout, new RegExp(`^water-polygons-${tag} `), date);
  }
});

const store = "ghcr.io did not answer (oras exit 7)";

test("a call that gets no answer is named, and the run ends with 1 and without a stack trace", () => {
  for (const [fail, tags, error, pushed] of /** @type {const} */ ([
    ["head", undefined, "osmdata.openstreetmap.de did not answer (curl exit 7)", 0],
    ["get", undefined, "osmdata.openstreetmap.de did not answer (curl exit 7)", 0],
    ["tags", undefined, `listing the tags of ${repository} failed (oras exit 1)`, 0],
    ["push", undefined, `pushing the file of ${waterUrl} to ${repository} failed (oras exit 1)`, 1],
    ["token", undefined, "ghcr.io did not answer (curl exit 7)", 1],
    ["blob", undefined, "ghcr.io did not answer (curl exit 7)", 1],
    ["manifest", undefined, store, 1],
    ["manifest", "water-polygons-20261203\n", store, 0],
  ])) {
    const name = `${fail} ${tags ?? "after a push"}`;
    const result = run({ fail, ...(tags && { tags }) });
    assert.equal(result.status, 1, name);
    assert.equal(result.stderr.replace(/^==> .*\n/m, ""), `error: ${error}\n`, name);
    assert.equal(result.stdout, "", name);
    assert.equal(pushes(result.calls).length, pushed, name);
    assert.equal(tagCalls(result.calls).length, 0, name);
  }
});

test("an answer that is not understood is named, and the run ends with 1 and without a stack trace", () => {
  const layer = `{"digest":"sha256:${sha256(waterZip)}","size":${Buffer.byteLength(waterZip)}}`;
  for (const [name, options, error] of /** @type {[string, Case, string][]} */ ([
    ["a token that is not JSON", { token: "<html>" }, "the token answer of ghcr.io is not JSON"],
    [
      "a manifest that is not JSON",
      { manifest: "<html>" },
      `the manifest of ${repository}@${pushedDigest} is not JSON`,
    ],
    [
      "a manifest of two layers",
      { layer: `${layer},${layer}` },
      `the manifest of ${repository}@${pushedDigest} does not hold one layer`,
    ],
    [
      "a manifest whose layer is nothing",
      { layer: "null" },
      `the manifest of ${repository}@${pushedDigest} does not hold one layer`,
    ],
  ])) {
    const result = run(options);
    assert.equal(result.status, 1, name);
    assert.equal(result.stderr.replace(/^==> .*\n/m, ""), `error: ${error}\n`, name);
    assert.equal(result.stdout, "", name);
    assert.equal(tagCalls(result.calls).length, 0, name);
  }
});

test("a tag that cannot be set is named, leaves no tag and prints no pin", () => {
  const result = run({ fail: "tag" });
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr.replace(/^==> .*\n/m, ""),
    `error: setting the tag water-polygons-20261203 on ${pushedDigest} failed (oras exit 1)\n`,
  );
  assert.equal(result.stdout, "");
  assert.equal(result.summary, "");
  assert.equal(tagCalls(result.calls).length, 1);
  assert.doesNotMatch(result.tags, /water-polygons-20261203/);
});

test("a push that the registry does not show as it was, or that readers cannot pull, gets no tag", () => {
  const cases = /** @type {[string, Case, RegExp][]} */ ([
    [
      "another layer",
      { layer: `{"digest":"sha256:${"e".repeat(64)}","size":1}` },
      /is not the file that was pushed/,
    ],
    ["no anonymous token", { token: "{}" }, /gave no anonymous pull token/],
    [
      "another blob",
      { blob: `${waterZip}\n` },
      /pulled back from .* is not the file that was pushed/,
    ],
  ]);
  for (const [name, options, message] of cases) {
    const result = run(options);
    assert.equal(result.status, 1, name);
    assert.match(result.stderr, message, name);
    assert.equal(result.stdout, "", name);
    assert.equal(pushes(result.calls).length, 1, name);
    assert.equal(tagCalls(result.calls).length, 0, name);
    assert.doesNotMatch(result.tags, /water-polygons-20261203/, name);
  }
});

test("the next run after a failed check starts as if nothing had been pushed", () => {
  const failed = run({ blob: `${waterZip}\n` });
  assert.equal(failed.status, 1);
  const next = run({ tags: failed.tags });
  assert.equal(next.status, 0, next.stderr);
  assert.equal(pushes(next.calls).length, 1);
  assert.equal(tagCalls(next.calls).length, 1);
  assert.match(next.stdout, /^water-polygons-20261203 sha256:/);
  assert.match(next.tags, /^water-polygons-20261203$/m);
});
