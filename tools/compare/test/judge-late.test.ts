import { describe, expect, it } from "vitest";
import { fifth, quiet, seventh, sixth, stateFolder } from "./support/state-folder.ts";
import { row, sha } from "./support/stream.ts";

// A row of the uploads' surface (surface 1) that a run judges after the day it was created on was decided marks
// the day of that run, naming the day the row lies on; the old day's file is not written again.
const { go, json, text } = stateFolder();
const wrong = { logId: null, counts: null, answerSha: sha("one"), peerAnswerSha: sha("two") };
/** A row created on 5 December (Brussels), at 23:00 local. */
const late = (over: object = {}) =>
  row({
    createdAt: "2026-12-05T22:00:00.000Z",
    deliveredAt: "2026-12-06T10:30:00.000Z",
    ...wrong,
    ...over,
  });
const at = "2026-12-06T11:30:00.000Z";

describe("a row judged after its day was decided", () => {
  it.each([
    ["an hourly run", undefined, "runs/2026-12-06T11.json"],
    ["an every-day comparison", "every-day", "runs/2026-12-06T11-all.json"],
  ])(
    "is shown by %s on the day of that run, naming the day of the row, and the old day's file stays",
    (_name, mode, record) => {
      go(fifth);
      go(sixth);
      const decided = text("days/2026-12-05.json");
      go(at, mode, quiet(at, { ingest: [late()] }));
      expect(json(record).causes.s1).toEqual(["counted:2026-12-05"]);
      expect(json(record).causes.s2).toEqual([]);
      go(seventh);
      expect(text("days/2026-12-05.json")).toBe(decided);
      expect(json("days/2026-12-06.json")).toMatchObject({
        verdict: "dirty",
        s1: { verdict: "dirty", causes: ["counted:2026-12-05"] },
        s2: { verdict: "clean" },
      });
    },
  );

  it("is shown for a row a surface set aside as well", () => {
    go(fifth);
    go(sixth);
    go(at, undefined, quiet(at, { ingest: [late({ setAsideAt: "2026-12-06T10:31:00.000Z" })] }));
    expect(json("runs/2026-12-06T11.json").causes.s1).toEqual(["refused:2026-12-05"]);
  });

  it("is not shown by the run that decides the day: the day itself holds the row", () => {
    go(fifth);
    go(
      sixth,
      undefined,
      quiet(sixth, { ingest: [late({ deliveredAt: "2026-12-05T22:00:01.000Z" })] }),
    );
    expect(json("runs/2026-12-06T10.json").causes.s1).toEqual([]);
    expect(json("days/2026-12-05.json").s1.causes).toEqual(["counted"]);
    go(seventh);
    expect(json("days/2026-12-06.json").verdict).toBe("clean");
  });

  it("is not shown for a row that is right", () => {
    go(fifth);
    go(sixth);
    go(at, undefined, quiet(at, { ingest: [late({ peerAnswerSha: sha("one") })] }));
    expect(json("runs/2026-12-06T11.json").causes.s1).toEqual([]);
  });
});
