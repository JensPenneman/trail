import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { of, planned, tagOf } from "./support/compare";
import { openProduction } from "./support/production";
import { createRole } from "./support/role";
import { compareLines, owner } from "./support/server";
import { feature } from "./support/uploads";

let role: Awaited<ReturnType<typeof createRole>>;
let production: Awaited<ReturnType<typeof openProduction>>;
let person = "";
let device = "";
const far = "2999-01-01T00:00:00.000Z";
const run = (variables: Record<string, string> = {}) => compareLines({ since: far, ...variables });
const point = (timestamp: string) => ({ locations: [feature({ timestamp })] });
const logIds = (lines: Awaited<ReturnType<typeof run>>) =>
  of(lines, "p.lost").map((line) => line["logId"]);

beforeAll(async () => {
  role = await createRole();
});
afterAll(async () => role.drop());
beforeEach(async () => {
  production = await openProduction();
  person = await production.person("lost");
  device = await production.device(person, "lost");
});
afterEach(async () => production.close());

describe("a lost upload (section 4.1), found exactly in production's own tables (test 24)", () => {
  it("finds an upload whose queue write failed and one stored while the switch was unread, and no other", async () => {
    const other = await production.device(person, "other", "owntracks");
    await production.upload(device, person, point("2025-03-01T08:00:00Z"));
    await production.upload(device, person, point("2025-03-01T08:01:00Z"), "refused");
    await production.upload(device, person, point("2025-03-01T08:02:00Z"), "unqueued");
    await production.upload(other, person, point("2025-03-01T08:03:00Z"), "unqueued");
    await production.upload(device, person, point("2025-03-01T08:04:00Z"));
    const lines = await run();
    // log rows 1 and 5 were queued (the last still pending), 4 is another app's: lost are 2 and 3
    expect(of(lines, "p.lost")).toEqual([
      {
        line: "p.lost",
        logId: 2,
        tag: tagOf(device),
        receivedAt: expect.stringMatching(/Z$/),
        counts: {
          records: 1,
          locations: 1,
          duplicates: 0,
          visits: 0,
          trips: 0,
          events: 0,
          rejected: 0,
        },
      },
      expect.objectContaining({ logId: 3, tag: tagOf(device) }),
    ]);
    expect(of(lines, "p.end")[0]).toMatchObject({ counts: { lost: 2 } });
  });

  it("reads the log from the cut on, and the ids of the lost list wherever they lie; an id that was queued is never lost", async () => {
    await production.upload(device, person, point("2025-03-01T08:00:00Z"), "unqueued");
    await production.upload(device, person, point("2025-03-01T08:01:00Z"), "refused");
    await production.upload(device, person, point("2025-03-01T08:02:00Z"));
    expect(logIds(await run({ logcut: "2999-01-01T00:00:00.000Z" }))).toEqual([]);
    expect(logIds(await run({ logcut: "2999-01-01T00:00:00.000Z", lost: "2,3" }))).toEqual([2]);
    expect(logIds(await run({ logcut: "2000-01-01T00:00:00.000Z" }))).toEqual([1, 2]);
  });

  it("states the mark the failed write made: the failed writes and the event of the mirror's log, by count", async () => {
    await production.upload(device, person, point("2025-03-01T08:01:00Z"), "refused");
    await production.mirror.flush();
    const head = of(await run(), "p.head")[0] as {
      failedWrites: number;
      log: { event: string; count: number }[];
    };
    expect(head.failedWrites).toBe(1);
    expect(head.log).toEqual([expect.objectContaining({ event: "write_failed", count: 1 })]);
  });
});

describe("the window of a lost upload (section 4.1): the days it planned and the positions without its rows (test 25)", () => {
  /** Three uploads of one device: a queued one, the lost one with positions of three earlier days, a queued one. */
  async function threeUploads() {
    await production.upload(device, person, point("2025-03-05T08:00:00Z"));
    await production.upload(
      device,
      person,
      {
        locations: [
          "2025-03-01T08:00:00Z",
          "2025-03-02T08:00:00Z",
          "2025-03-03T08:00:00Z",
          "2025-03-03T08:30:00Z",
        ].map((at) => feature({ timestamp: at })),
      },
      "refused",
    );
    await production.upload(device, person, point("2025-03-06T08:00:00Z"));
  }
  const cell = (line: Record<string, unknown> | undefined, kind: string) =>
    line?.[kind] as { n: number; sha: string };

  it("plans the days of the lost upload's rows, `loss`, and gives the positions without exactly its rows", async () => {
    await threeUploads();
    const first = await run();
    const days = planned(first);
    for (const day of ["2025-03-01", "2025-03-02", "2025-03-03"])
      expect(days[`${tagOf(device)}/${day}`]).toContain("loss");
    expect(days[`${tagOf(device)}/2025-03-05`]).toBeUndefined();
    const dayLines = of(first, "p.day").filter((line) => String(line["day"]) < "2025-03-04");
    expect(dayLines).toHaveLength(3);
    expect(dayLines.map((line) => cell(line, "positions").n)).toEqual([1, 1, 2]);
    expect(dayLines.map((line) => cell(line, "positionsKept").n)).toEqual([0, 0, 0]);
  });

  it("makes the kept digest that of the day without the lost rows, where queued rows share the day", async () => {
    await production.upload(device, person, point("2025-03-03T07:00:00Z"));
    await production.upload(device, person, point("2025-03-03T08:00:00Z"), "refused");
    // the next queued upload, which began after the lost one's window ended, shares the day too: it stays in the kept digest
    await production.upload(device, person, {
      locations: [
        feature({ timestamp: "2025-03-03T09:00:00Z" }),
        feature({ timestamp: "2025-03-04T08:00:00Z" }),
      ],
    });
    const [day] = of(await run(), "p.day").filter((line) => line["day"] === "2025-03-03");
    expect(cell(day, "positions").n).toBe(3);
    expect(cell(day, "positionsKept").n).toBe(2);
    // the kept digest is that of the one queued position: the same rows' digest once the lost one is deleted
    await owner(
      `DELETE FROM locations WHERE device_id = '${device}' AND recorded_at = '2025-03-03T08:00:00Z'`,
    );
    const [after] = of(await run({ logcut: far, alldays: "on" }), "p.day").filter(
      (line) => line["day"] === "2025-03-03",
    );
    expect(cell(day, "positionsKept")).toEqual(cell(after, "positions"));
    expect(cell(after, "positionsKept")).toBeNull();
  });

  it("changes nothing of a lost upload that held duplicates only: no day is planned for it, no kept digest", async () => {
    await production.upload(device, person, point("2025-03-01T08:00:00Z"));
    await production.upload(device, person, point("2025-03-01T08:00:00Z"), "refused");
    await production.upload(device, person, point("2025-03-02T08:00:00Z"));
    const lines = await run();
    expect(logIds(lines)).toEqual([2]);
    expect(
      of(lines, "p.day").every(
        (line) => line["positionsKept"] === null && !(line["reasons"] as string[]).includes("loss"),
      ),
    ).toBe(true);
  });

  it("keeps a day equal as it is where the lost first copy's second copy was queued: the positions are in production and the shadow", async () => {
    await production.upload(device, person, point("2025-03-01T08:00:00Z"), "refused");
    await production.upload(device, person, point("2025-03-01T08:00:00Z"));
    const [day] = of(await run(), "p.day").filter((line) => line["day"] === "2025-03-01");
    // the rows stay in the day's digest whatever the lost window holds
    expect(cell(day, "positions")).toEqual({ n: 1, sha: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(cell(day, "positionsKept")).toEqual({ n: 0, sha: "" });
  });

  it("plans at most seven loss days of a device a run", async () => {
    const at = Array.from({ length: 9 }, (_, index) =>
      feature({ timestamp: `2025-02-${String(10 + index).padStart(2, "0")}T08:00:00Z` }),
    );
    await production.upload(device, person, { locations: at }, "refused");
    await production.upload(device, person, point("2025-03-06T08:00:00Z"));
    const lossDays = Object.entries(planned(await run()))
      .filter(([, reasons]) => reasons.includes("loss"))
      .map(([key]) => key.slice(9));
    expect(lossDays).toEqual(expect.arrayContaining(["2025-02-18", "2025-02-12"]));
    expect(lossDays).toHaveLength(7);
  });
});
