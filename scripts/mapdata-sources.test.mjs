// Offline tests of scripts/mapdata/pin-source.sh: what a run pushes, and when it leaves things as
// they are (the stand-ins are in mapdata-sources-stand-ins.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dec3,
  headers,
  modified,
  pushedDigest,
  pushes,
  repository,
  run,
  sha256,
  tagCalls,
  waterUrl,
  waterZip,
} from "./mapdata-sources-stand-ins.mjs";

test("a newer file is checked, pushed without a tag, pulled back anonymously, then tagged with its day and reported", () => {
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const pin = `water-polygons-20261203 sha256:${sha256(waterZip)} ${Buffer.byteLength(waterZip)} bytes`;
  assert.equal(result.stdout, `${pin}\n`);
  assert.equal(result.summary, `    ${pin}\n\n`);
  const [push, ...more] = pushes(result.calls);
  assert.equal(more.length, 0);
  assert.ok(
    push?.startsWith(
      `oras push ${repository} --artifact-type application/vnd.trail.mapdata.source.v1 `,
    ),
  );
  for (const annotation of [
    "org.opencontainers.image.licenses=ODbL-1.0",
    `com.jenspenneman.trail.mapdata.origin=${waterUrl}`,
    `com.jenspenneman.trail.mapdata.last-modified=${dec3} --annotation com.jenspenneman.trail.mapdata.origin`,
    "com.jenspenneman.trail.mapdata.attribution=© OpenStreetMap contributors (https://www.openstreetmap.org/copyright)",
  ]) {
    assert.ok(push?.includes(`--annotation ${annotation}`), annotation);
  }
  assert.ok(push?.endsWith(" water-polygons-split-3857.zip:application/zip"));
  const curls = result.calls.filter((c) => c.startsWith("curl"));
  for (const call of curls) {
    assert.match(
      call,
      /--proto =https --proto-redir =https --tlsv1\.2 --max-redirs 3 -fsSL /,
      call,
    );
  }
  assert.deepEqual(
    curls.map((call) => call.includes("--max-time 60")),
    [true, false, true, false],
  );
  // The tag is the last thing that happens, after the blob has been pulled back
  assert.match(
    result.calls.at(-2) ?? "",
    new RegExp(
      `-H Authorization: Bearer anonymous .*/v2/jenspenneman/trail-mapdata/blobs/sha256:${sha256(waterZip)}$`,
    ),
  );
  assert.deepEqual(tagCalls(result.calls), [
    `oras tag ${repository}@${pushedDigest} water-polygons-20261203`,
  ]);
  assert.equal(result.calls.at(-1), tagCalls(result.calls)[0]);
});

test("the tag is the day of the file that came, not of the answer to the HEAD request", () => {
  const result = run({ got: headers(modified("Fri, 04 Dec 2026 01:55:07 GMT")) });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^water-polygons-20261204 /);
  assert.match(tagCalls(result.calls)[0] ?? "", /^oras tag \S+ water-polygons-20261204$/);
});

test("a copy of the file's day or a later one is left as it is, and its pin is reported", () => {
  const tags =
    "water-polygons-20260901\nwater-polygons-20261203\nwater-polygons-latest\nmonaco-20261204\n";
  for (const date of [dec3, "Tue, 01 Dec 2026 01:55:07 GMT"]) {
    const result = run({ tags, head: headers(modified(date)) });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /expression/);
    assert.equal(
      result.stdout,
      `water-polygons-20261203 sha256:${sha256(waterZip)} ${Buffer.byteLength(waterZip)} bytes\n`,
    );
    assert.deepEqual(
      result.calls.map((c) => c.split(" ").slice(0, 3).join(" ")),
      ["curl --proto =https", `oras repo tags`, "oras manifest fetch"],
    );
  }
});

test("only the two sources of the build are known", () => {
  for (const source of ["", "monaco", "water-polygons-20261203"]) {
    const result = run({ source });
    assert.notEqual(result.status, 0, source);
    assert.match(result.stderr, /usage: pin-source\.sh/);
    assert.deepEqual(result.calls, []);
  }
});
