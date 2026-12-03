import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { of, tagOf } from "./support/compare";
import { openProduction } from "./support/production";
import { createRole } from "./support/role";
import { compareLines, owner } from "./support/server";
import { feature } from "./support/uploads";

let role: Awaited<ReturnType<typeof createRole>>;
let production: Awaited<ReturnType<typeof openProduction>>;
let person = "";
let device = "";
// the SHA-256 of `{"result":"ok"}`, the answer text of the fixture's uploads
const answer = "1aad36b0fb02621b951649811957ba7ad67d4838c2932d02088f7d6e8db74313";
const upload = () =>
  production.upload(device, person, {
    locations: [feature({ timestamp: "2025-03-01T08:15:02Z" })],
  });
const deliver = (where: string) =>
  owner(
    `UPDATE mirror_outbox SET delivered_at = created_at + interval '2 seconds', peer_answer_sha256 = '${answer}', peer_outcome = 'applied' WHERE ${where}`,
  );
const run = (variables: Record<string, string> = {}) =>
  compareLines({ since: "2999-01-01T00:00:00.000Z", ...variables });
const seqs = (lines: Awaited<ReturnType<typeof run>>) =>
  of(lines, "p.ingest").map((line) => line["seq"]);
const gaps = (lines: Awaited<ReturnType<typeof run>>) =>
  of(lines, "p.gap").map((line) => [line["from"], line["to"]]);

beforeAll(async () => {
  role = await createRole();
});
afterAll(async () => role.drop());
beforeEach(async () => {
  production = await openProduction();
  person = await production.person("span");
  device = await production.device(person, "span");
});
afterEach(async () => production.close());

import { afterEach } from "vitest";

describe("surface 1's span (section 3): the rows judged, the gaps, the prefix", () => {
  it("judges every delivered row above the stored prefix up to the lowest pending one, with the log row's counts and its lag", async () => {
    for (let index = 0; index < 4; index += 1) await upload();
    await deliver("seq <= 2");
    const lines = await run();
    expect(seqs(lines)).toEqual([1, 2]);
    expect(of(lines, "p.head")[0]).toMatchObject({ prefix: 2, pendingRows: 2 });
    const [first] = of(lines, "p.ingest");
    expect(first).toMatchObject({
      seq: 1,
      tag: tagOf(device),
      logId: 1,
      outcome: "applied",
      answerSha: answer,
      peerAnswerSha: answer,
      refusals: 0,
      setAsideAt: null,
      counts: {
        records: 1,
        locations: 1,
        duplicates: 0,
        visits: 0,
        trips: 0,
        events: 0,
        rejected: 0,
      },
    });
    const times = first as { createdAt: string; deliveredAt: string };
    expect(Date.parse(times.deliveredAt) - Date.parse(times.createdAt)).toBe(2000);
    // judged once: the next run starts above the prefix
    expect(seqs(await run({ prefix: "2" }))).toEqual([]);
  });

  it("never moves the prefix back, and takes the highest seq when nothing is pending", async () => {
    await upload();
    await deliver("true");
    expect(of(await run({ prefix: "0" }), "p.head")[0]).toMatchObject({ prefix: 1 });
    expect(of(await run({ prefix: "40" }), "p.head")[0]).toMatchObject({ prefix: 40 });
  });

  it("reports a deleted subject's rows, a burnt identity value and a pruned row as gaps, and again as gaps while the next run lacks them", async () => {
    for (let index = 0; index < 5; index += 1) await upload();
    // seq 2 pruned, seq 5 removed (as a deleted device's rows are), seq 6 burnt by a rolled-back insert's identity value
    await owner("SELECT nextval('mirror_outbox_seq_seq')");
    await upload();
    await owner("DELETE FROM mirror_outbox WHERE seq IN (2, 5)");
    await deliver("true");
    const first = await run();
    expect(gaps(first)).toEqual([
      [2, 2],
      [5, 6],
    ]);
    expect(of(first, "p.head")[0]).toMatchObject({ prefix: 7 });
    expect(of(first, "p.end")[0]).toMatchObject({ counts: { ingest: 4, gap: 2 } });
    // the next run asks for them again as open ranges: still missing, they come back as gaps and nothing is judged twice
    const second = await run({ prefix: "7", open: "2-2,5-6" });
    expect(gaps(second)).toEqual([
      [2, 2],
      [5, 6],
    ]);
    expect(seqs(second)).toEqual([]);
  });

  it("judges in the next run a row that committed below the prefix after a run, and keeps a pending one open", async () => {
    await upload();
    const late = new pg.Client({ connectionString: inject("server").url });
    await late.connect();
    try {
      await late.query("BEGIN");
      await late.query(
        `INSERT INTO mirror_outbox (kind, person_id, device_id) VALUES ('ingest', '${person}', '${device}')`,
      );
      await upload();
      await deliver("true AND person_id IS NOT NULL AND created_at IS NOT NULL AND seq <> 2");
      const first = await run();
      expect(gaps(first)).toEqual([[2, 2]]);
      expect(of(first, "p.head")[0]).toMatchObject({ prefix: 3 });
      await late.query("COMMIT");
    } finally {
      await late.end();
    }
    // appeared, still pending: neither judged nor a gap; the prefix stays
    const pending = await run({ prefix: "3", open: "2-2" });
    expect([seqs(pending), gaps(pending), of(pending, "p.head")[0]?.["prefix"]]).toEqual([
      [],
      [],
      3,
    ]);
    await deliver("seq = 2");
    expect(seqs(await run({ prefix: "3", open: "2-2" }))).toEqual([2]);
  });

  it("judges set-aside rows (a time of setting aside, no outcome), seeded rows (no peer digest) and rows of other kinds", async () => {
    for (let index = 0; index < 3; index += 1) await upload();
    await production.outbox({
      kind: "delete_range",
      personId: person,
      deviceId: device,
      rangeFrom: new Date("2025-03-01T08:00:00Z"),
      rangeTo: new Date("2025-03-01T09:00:00Z"),
    });
    await owner(
      "UPDATE mirror_outbox SET set_aside_at = created_at + interval '10 minutes', refusals = 10 WHERE seq = 1",
    );
    await owner(
      "UPDATE mirror_outbox SET delivered_at = created_at, peer_outcome = 'seeded' WHERE seq = 2",
    );
    await owner(
      `UPDATE mirror_outbox SET delivered_at = created_at, peer_outcome = 'applied' WHERE seq = 3 OR seq = 4`,
    );
    const rows = of(await run(), "p.ingest");
    expect(rows[0]).toMatchObject({
      seq: 1,
      deliveredAt: null,
      outcome: null,
      refusals: 10,
      counts: { records: 1 },
    });
    expect(rows[0]?.["setAsideAt"]).toEqual(expect.stringMatching(/Z$/));
    expect(rows[1]).toMatchObject({
      seq: 2,
      outcome: "seeded",
      peerAnswerSha: null,
      setAsideAt: null,
    });
    expect(rows[3]).toMatchObject({ seq: 4, logId: null, answerSha: null, counts: null });
  });

  it("states the pending rows: their number, their bytes and the age of the oldest", async () => {
    await upload();
    await upload();
    await owner(
      "UPDATE mirror_outbox SET created_at = created_at - interval '90 minutes' WHERE seq = 1",
    );
    const head = of(await run(), "p.head")[0] as {
      snapshotAt: string;
      pendingRows: number;
      pendingBytes: number;
      oldestPendingAgeS: number;
    };
    const [{ created }] = JSON.parse(
      await owner(
        "SELECT json_agg(extract(epoch FROM created_at)) AS created FROM mirror_outbox WHERE seq = 1",
      ).then((out) => `[{"created": ${out}}]`),
    );
    expect(head.pendingRows).toBe(2);
    expect(head.pendingBytes).toBeGreaterThan(0);
    expect(head.oldestPendingAgeS).toBe(
      Math.floor(Date.parse(head.snapshotAt) / 1000 - created[0]),
    );
    expect(of(await run(), "p.end")[0]).toMatchObject({ counts: { ingest: 0 } });
  });
});
