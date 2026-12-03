import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { main } from "../judge.ts";
import { fifth, quiet, seventh, sixth, stateFolder } from "./support/state-folder.ts";
import { cell, device, pday, syncOf } from "./support/stream.ts";

// An every-day comparison is ended by making the machine stop at the next move of a file into place, once
// `moves` of them are done (every kept file is replaced by such a move, judge-store.ts).
const stop = vi.hoisted(() => ({ moves: Infinity, done: 0 }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    renameSync: (from: string, to: string) => {
      if (stop.done >= stop.moves) throw new Error("stopped");
      stop.done += 1;
      fs.renameSync(from, to);
    },
  };
});

const folder = stateFolder();
const { go, json, names, text } = folder;
const dir = () => folder.dir();

describe("a state that cannot be read", () => {
  const lose = (content = '{"since":') => {
    go(fifth);
    go(sixth);
    writeFileSync(join(dir(), "state.json"), content);
    go("2026-12-06T11:30:00.000Z");
  };

  it("is set aside under its name and the hour, never deleted, and the judge begins again without deciding a day twice", () => {
    go(fifth);
    go(sixth);
    const decided = text("days/2026-12-05.json");
    expect(json("status.json")).toMatchObject({ counters: { s1: 1, s2: 1 } });
    writeFileSync(join(dir(), "state.json"), '{"since":');
    go("2026-12-06T11:30:00.000Z");
    expect(text("state.json.unreadable-2026-12-06T11")).toBe('{"since":');
    expect(json("state.json")).toMatchObject({ decided: "2026-12-05", prefix: 0 });
    // the days' files are the record: 5 December stays decided once, its counters counted once
    expect(text("days/2026-12-05.json")).toBe(decided);
    expect(json("status.json")).toMatchObject({ counters: { s1: 1, s2: 1 } });
    expect(json("status.json").last.map((day: { day: string }) => day.day)).toEqual(["2026-12-05"]);
  });

  it("marks the day of that run with the cause `state-lost` on both surfaces, and keeps the hour in the status", () => {
    lose();
    expect(json("runs/2026-12-06T11.json")).toMatchObject({
      lostFrom: "2026-12-06",
      causes: { s1: [], s2: [] },
    });
    expect(json("status.json").stateLost).toBe("2026-12-06T11");
    go(seventh);
    expect(json("days/2026-12-06.json")).toMatchObject({
      verdict: "dirty",
      s1: { causes: ["state-lost"] },
      s2: { causes: ["state-lost"] },
    });
    expect(json("status.json")).toMatchObject({
      counters: { s1: 0, s2: 0 },
      stateLost: "2026-12-06T11",
    });
    // the next runs do not end it, the summary shows it: the hour, and that an every-day comparison is owed
    expect(main("summary", () => "", new Date(seventh))).toBe(
      '{"counters":{"s1":0,"s2":0},"refusedSyncLines":0,"stateLost":"2026-12-06T11","note":"an every-day comparison is owed"}\n',
    );
  });

  it("is taken for lost when it is valid JSON without the state's members, and when it is gone while the status and the days remain", () => {
    lose("{}");
    expect(text("state.json.unreadable-2026-12-06T11")).toBe("{}");
    expect(json("status.json").stateLost).toBe("2026-12-06T11");
    rmSync(join(dir(), "state.json"));
    go("2026-12-06T12:30:00.000Z");
    expect(json("status.json").stateLost).toBe("2026-12-06T12");
    expect(json("state.json")).toMatchObject({ decided: "2026-12-05" });
  });

  it("is lost on the first day too once a run's file exists: both files gone, no day decided yet", () => {
    go(fifth);
    rmSync(join(dir(), "state.json"));
    rmSync(join(dir(), "status.json"));
    go("2026-12-05T11:30:00.000Z");
    expect(json("runs/2026-12-05T11.json").lostFrom).toBe("");
    expect(json("status.json").stateLost).toBe("2026-12-05T11");
  });

  it("is not lost before any record exists: a first run finds nothing and marks nothing", () => {
    go(fifth);
    expect(json("runs/2026-12-05T10.json").causes).toEqual({ s1: [], s2: [] });
    expect(json("status.json").stateLost).toBeNull();
    expect(names().filter((name) => name.includes("unreadable"))).toEqual([]);
  });

  it("does not overwrite what it set aside: a second loss in the same hour is kept under its own name", () => {
    lose();
    writeFileSync(join(dir(), "state.json"), "{second");
    go("2026-12-06T11:45:00.000Z");
    expect(text("state.json.unreadable-2026-12-06T11")).toBe('{"since":');
    expect(text("state.json.unreadable-2026-12-06T11-1")).toBe("{second");
  });

  it("leaves what was set aside when the old runs and days are removed", () => {
    lose();
    writeFileSync(join(dir(), "days/2026-07-01.json.unreadable-2026-07-02T10"), "kept");
    go("2026-12-06T12:30:00.000Z");
    expect(text("days/2026-07-01.json.unreadable-2026-07-02T10")).toBe("kept");
  });
});

describe("`state-lost` ends only with a completed every-day comparison whose result is `compared`", () => {
  const lostAt = "2026-12-06T11:30:00.000Z";
  const every = quiet;
  const lose = () => {
    go(fifth);
    go(sixth);
    writeFileSync(join(dir(), "state.json"), "{broken");
    go(lostAt);
  };
  const lost = () => json("status.json").stateLost;
  /** The state without what an every-day comparison may change: `owed`, its `next` variable and the runs it noted. */
  const rest = () => {
    const state = json("state.json");
    for (const key of ["owed", "next", "noted"]) delete state[key];
    return state;
  };

  it("is kept through a comparison that could not compare, and ends with the next that compared, in the hour of the loss too", () => {
    lose();
    const [state, hourly] = [rest(), text("runs/2026-12-06T11.json")];
    const cut = every("2026-12-06T12:30:00.000Z").split("\n").slice(0, 3).join("\n");
    go("2026-12-06T12:30:00.000Z", "every-day", cut);
    expect(lost()).toBe("2026-12-06T11");
    expect(main("summary", () => "", new Date(lostAt))).toContain(
      "an every-day comparison is owed",
    );
    go("2026-12-06T11:50:00.000Z", "every-day", every("2026-12-06T11:50:00.000Z"));
    expect(lost()).toBeNull();
    expect(main("summary", () => "", new Date(lostAt))).not.toContain("owed");
    // an every-day comparison writes its own run and the status, never the hourly run, and of the state only what it owes and notes
    expect(rest()).toEqual(state);
    expect(text("runs/2026-12-06T11.json")).toBe(hourly);
    expect(names()).toContain("runs/2026-12-06T11-all-1.json");
  });

  it("ends with a comparison that left a device lagging as well, and no hour is compared for it", () => {
    lose();
    go(
      "2026-12-06T11:40:00.000Z",
      "every-day",
      every("2026-12-06T11:40:00.000Z", { devices: [device({ undelivered: 1 })] }),
    );
    expect(json("runs/2026-12-06T11-all-1.json").lagging).toBe(1);
    expect(lost()).toBeNull();
  });

  it("is not ended by the hourly runs", () => {
    lose();
    go("2026-12-06T12:30:00.000Z");
    go("2026-12-06T13:30:00.000Z");
    expect(lost()).toBe("2026-12-06T11");
  });

  it("is ended at once by an every-day comparison that finds it lost, so that the next hourly run finds no second loss", () => {
    go(fifth);
    go(sixth);
    writeFileSync(join(dir(), "state.json"), "{broken");
    go("2026-12-06T11:30:00.000Z", "every-day");
    expect(json("state.json")).toMatchObject({ decided: "2026-12-05" });
    expect(lost()).toBeNull();
    go("2026-12-06T12:30:00.000Z");
    expect(json("runs/2026-12-06T12.json").lostFrom).toBeNull();
    expect(names().filter((name) => name.startsWith("state.json.unreadable"))).toEqual([
      "state.json.unreadable-2026-12-06T11",
    ]);
  });

  it("stands, with the loss found by an every-day comparison that could not compare", () => {
    go(fifth);
    go(sixth);
    writeFileSync(join(dir(), "state.json"), "{broken");
    const cut = every("2026-12-06T11:30:00.000Z").split("\n").slice(0, 3).join("\n");
    go("2026-12-06T11:30:00.000Z", "every-day", cut);
    expect(lost()).toBe("2026-12-06T11");
  });

  it("marks the day of the every-day run for what it finds", () => {
    lose();
    const found = every("2026-12-06T13:30:00.000Z", {
      days: [pday({ day: "2026-12-01", reasons: ["slot"] })],
      shadow: {
        head: { sync: syncOf("2026-12-06T13:30:00.000Z", "2026-12-06T13:30:00.000Z") },
        days: { "aaaaaaaa/2026-12-01": { positions: cell(2, "other") } },
      },
    });
    go("2026-12-06T13:30:00.000Z", "every-day", found);
    expect(lost()).toBeNull();
    go(seventh);
    expect(json("days/2026-12-06.json").s2.causes).toEqual(["counted:2026-12-01", "state-lost"]);
  });

  describe("an every-day comparison ended after each of its moves of a file into place", () => {
    const at = "2026-12-06T13:30:00.000Z";
    // the real run, ended by the machine stopping at its next move once `moves` of its `total` were done
    const ended = (moves: number, total: number) => {
      stop.done = 0;
      stop.moves = moves;
      const run = () => go(at, "every-day", every(at));
      if (moves < total) expect(run).toThrow("stopped");
      else run();
      stop.moves = Infinity;
      go("2026-12-06T14:30:00.000Z");
      return lost();
    };

    it.each([0, 1, 2, 3])(
      "clears nothing before it replaced the status, and the loss then stands (%i of its moves done)",
      (moves) => {
        lose();
        // its moves are: the record, the status, the state
        expect(ended(moves, 3)).toBe(moves < 2 ? "2026-12-06T11" : null);
      },
    );

    it.each([0, 1, 2, 3, 4])(
      "that finds the loss itself leaves it found, until all of its moves are done (%i of 4 done)",
      (moves) => {
        go(fifth);
        go(sixth);
        writeFileSync(join(dir(), "state.json"), "{broken");
        // its moves are: the state set aside, the record, the status, the state
        expect(ended(moves, 4)).toBe(moves < 4 ? "2026-12-06T14" : null);
      },
    );
  });
});

describe("a kept file lost while no run file exists (the runs folder emptied by hand)", () => {
  const emptied = () => {
    for (const name of names().filter((entry) => entry.startsWith("runs/")))
      rmSync(join(dir(), name));
  };

  it("is lost when it exists and cannot be read", () => {
    go(fifth);
    rmSync(join(dir(), "status.json"));
    writeFileSync(join(dir(), "state.json"), "{broken");
    emptied();
    go("2026-12-05T11:30:00.000Z");
    expect(json("status.json").stateLost).toBe("2026-12-05T11");
    // the file that cannot be read is set aside, not written over
    expect(text("state.json.unreadable-2026-12-05T11")).toBe("{broken");
  });

  it.each(["state.json", "status.json"])(
    "is lost when it is gone and the other of the two is not (%s gone)",
    (gone) => {
      go(fifth);
      rmSync(join(dir(), gone));
      emptied();
      go("2026-12-05T11:30:00.000Z");
      expect(json("runs/2026-12-05T11.json").lostFrom).toBe("");
      expect(json("status.json").stateLost).toBe("2026-12-05T11");
    },
  );

  it("is lost when both are gone and a day's file remains", () => {
    go(fifth);
    go(sixth);
    rmSync(join(dir(), "state.json"));
    rmSync(join(dir(), "status.json"));
    emptied();
    go("2026-12-06T11:30:00.000Z");
    expect(json("runs/2026-12-06T11.json").lostFrom).toBe("2026-12-06");
    expect(json("status.json").stateLost).toBe("2026-12-06T11");
  });

  it("is a first start when nothing at all is there", () => {
    go(fifth);
    rmSync(join(dir(), "state.json"));
    rmSync(join(dir(), "status.json"));
    emptied();
    go("2026-12-05T11:30:00.000Z");
    expect(json("runs/2026-12-05T11.json").lostFrom).toBeNull();
    expect(json("status.json").stateLost).toBeNull();
  });
});

describe("a loss marks every day not yet decided, not only the day of the run", () => {
  it("marks the day before the run's own and the run's day, and never a day decided", () => {
    go(fifth);
    go(sixth);
    writeFileSync(join(dir(), "state.json"), "{broken");
    // 6 December is not yet decided: the run of the 7th finds the loss, and a device still lags, so it does not decide it
    go(seventh, undefined, quiet(seventh, { devices: [device({ undelivered: 1 })] }));
    expect(names().filter((name) => name.startsWith("days/"))).toEqual(["days/2026-12-05.json"]);
    go("2026-12-08T10:30:00.000Z");
    // the 6th, no run of the 7th having compared with nothing lagging, is decided as not compared, and marked
    for (const [day, causes] of [
      ["2026-12-06", ["not-compared", "state-lost"]],
      ["2026-12-07", ["state-lost"]],
    ] as const)
      expect(json(`days/${day}.json`), day).toMatchObject({
        verdict: "dirty",
        s1: { causes },
        s2: { causes },
      });
    expect(json("days/2026-12-05.json").verdict).toBe("clean");
  });
});

describe("a status that cannot be read", () => {
  it("is set aside and rebuilt from the days' files, which are the record", () => {
    go(fifth);
    go(sixth);
    go(seventh);
    const before = json("status.json");
    writeFileSync(join(dir(), "status.json"), "");
    go("2026-12-07T11:30:00.000Z");
    expect(text("status.json.unreadable-2026-12-07T11")).toBe("");
    expect(json("status.json")).toMatchObject({
      counters: before.counters,
      last: before.last,
      stateLost: "2026-12-07T11",
    });
    expect(json("state.json").decided).toBe("2026-12-06");
  });
});

describe("a run file or a day's file that cannot be read", () => {
  it("is set aside, and the run stands for one no day may rely on: the day it belongs to is dirty, naming the file", () => {
    go(fifth);
    writeFileSync(join(dir(), "runs/2026-12-05T10.json"), "{not json");
    go(sixth);
    expect(text("runs/2026-12-05T10.json.unreadable-2026-12-06T10")).toBe("{not json");
    expect(json("runs/2026-12-05T10.json")).toMatchObject({
      result: "not-comparable",
      side: "comparer",
      day: "2026-12-05",
      causes: { s1: ["run-file"], s2: ["run-file"] },
    });
    expect(json("days/2026-12-05.json")).toMatchObject({
      verdict: "dirty",
      s1: { causes: ["run-file"] },
    });
  });

  it("is decided as not compared, with that cause, for a day's file, which is set aside the same way", () => {
    go(fifth);
    const behind = mkdtempSync(join(tmpdir(), "compare-behind-"));
    cpSync(dir(), behind, { recursive: true });
    go(sixth);
    // the run stopped after it wrote the day and before the status and the state
    cpSync(join(dir(), "runs/2026-12-06T10.json"), join(behind, "runs/2026-12-06T10.json"));
    writeFileSync(join(behind, "days/2026-12-05.json"), '{"day":');
    go("2026-12-06T11:30:00.000Z", undefined, undefined, behind);
    expect(text("days/2026-12-05.json.unreadable-2026-12-06T11", behind)).toBe('{"day":');
    expect(json("days/2026-12-05.json", behind)).toMatchObject({
      verdict: "not-comparable",
      s1: { verdict: "not-comparable", causes: ["day-file"] },
    });
    expect(json("status.json", behind).last.map((day: { day: string }) => day.day)).toEqual([
      "2026-12-05",
    ]);
    expect(json("state.json", behind).decided).toBe("2026-12-05");
    // not a loss of the state
    expect(json("status.json", behind).stateLost).toBeNull();
    rmSync(behind, { recursive: true, force: true });
  });
});

describe("a day's file that is gone or cannot be read, after a loss of the state or the status", () => {
  const eighth = "2026-12-08T10:30:00.000Z";
  const after = "2026-12-08T11:30:00.000Z";
  const days = () => names().filter((name) => /^days\/.*\.json$/.test(name));
  const listed = (file = "status.json", where = dir()) =>
    json(file, where).last.map((day: { day: string }) => day.day);
  /** The days 5 to 7 decided (clean), each by the run of the next day. */
  const decided = () => {
    for (const at of [fifth, sixth, seventh, eighth]) go(at);
  };
  const broken = (name: "state.json" | "status.json") =>
    writeFileSync(join(dir(), name), "{broken");
  const lostFile = { verdict: "not-comparable", s1: { causes: ["day-file"] } };

  it.each([
    ["the state", ["state.json"]],
    ["the status", ["status.json"]],
    ["both", ["state.json", "status.json"]],
  ] as const)(
    "is written once more as not compared when it is gone in the middle of the sequence, %s lost, and no day is decided twice",
    (_lost, files) => {
      decided();
      const [five, seven] = [text("days/2026-12-05.json"), text("days/2026-12-07.json")];
      rmSync(join(dir(), "days/2026-12-06.json"));
      for (const name of files) broken(name);
      go(after);
      expect(json("days/2026-12-06.json")).toMatchObject(lostFile);
      expect([text("days/2026-12-05.json"), text("days/2026-12-07.json")]).toEqual([five, seven]);
      expect(days()).toEqual([
        "days/2026-12-05.json",
        "days/2026-12-06.json",
        "days/2026-12-07.json",
      ]);
      expect(json("state.json").decided).toBe("2026-12-07");
      expect(listed()).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]);
      expect(json("status.json")).toMatchObject({ counters: { s1: 2, s2: 2 } });
    },
  );

  it("is written once more as not compared when it is the newest decided one, the status still knowing the day and the state lost", () => {
    decided();
    rmSync(join(dir(), "days/2026-12-07.json"));
    broken("state.json");
    go(after);
    expect(json("days/2026-12-07.json")).toMatchObject(lostFile);
    expect(days()).toHaveLength(3);
    expect(json("state.json").decided).toBe("2026-12-07");
    expect(listed()).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]);
    expect(json("status.json")).toMatchObject({ counters: { s1: 2, s2: 2 } });
  });

  it("is written once more as not compared when it is the newest decided one, the state still knowing the day and the status lost", () => {
    decided();
    rmSync(join(dir(), "days/2026-12-07.json"));
    broken("status.json");
    go(after);
    expect(json("days/2026-12-07.json")).toMatchObject(lostFile);
    expect(days()).toHaveLength(3);
    expect(json("state.json").decided).toBe("2026-12-07");
    expect(listed()).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]);
    expect(json("status.json")).toMatchObject({ counters: { s1: 2, s2: 2 } });
  });

  it("is a day not yet decided when neither the sequence nor the status nor the state knows it: decided from its records and marked `state-lost`", () => {
    decided();
    rmSync(join(dir(), "days/2026-12-07.json"));
    broken("state.json");
    broken("status.json");
    go(after);
    expect(json("days/2026-12-07.json")).toMatchObject({
      verdict: "dirty",
      s1: { causes: ["state-lost"] },
    });
    expect(listed()).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]);
    expect(json("state.json").decided).toBe("2026-12-07");
  });

  it("makes the status follow the files: a day decided clean whose file is damaged is no longer counted clean after a loss of the state", () => {
    go(fifth);
    go(sixth);
    expect(json("status.json")).toMatchObject({ counters: { s1: 1, s2: 1 } });
    writeFileSync(join(dir(), "days/2026-12-05.json"), "{broken");
    broken("state.json");
    go("2026-12-06T11:30:00.000Z");
    expect(json("days/2026-12-05.json")).toMatchObject(lostFile);
    expect(text("days/2026-12-05.json.unreadable-2026-12-06T11")).toBe("{broken");
    expect(json("status.json")).toMatchObject({ counters: { s1: 0, s2: 0 } });
    expect(listed()).toEqual(["2026-12-05"]);
    expect(json("status.json").last[0].verdict).toBe("not-comparable");
  });

  it.each([
    ["an hourly run", undefined],
    ["an every-day comparison", "every-day"],
  ] as const)(
    "makes the status follow the files for a day written again as lost with nothing lost, counting every day's file again (%s)",
    (_kind, mode) => {
      go(fifth);
      go(sixth);
      // behind: the run of the 7th replaced the status and stopped before the state, and the day it decided lost its file
      const behind = mkdtempSync(join(tmpdir(), "compare-behind-"));
      cpSync(dir(), behind, { recursive: true });
      go(seventh);
      for (const name of ["runs/2026-12-07T10.json", "days/2026-12-06.json", "status.json"])
        cpSync(join(dir(), name), join(behind, name));
      expect(json("status.json", behind)).toMatchObject({ counters: { s1: 2, s2: 2 } });
      writeFileSync(join(behind, "days/2026-12-06.json"), "{broken");
      go("2026-12-07T11:30:00.000Z", mode, undefined, behind);
      expect(json("days/2026-12-06.json", behind)).toMatchObject({
        day: "2026-12-06",
        verdict: "not-comparable",
      });
      expect(listed("status.json", behind)).toEqual(["2026-12-05", "2026-12-06"]);
      expect(json("status.json", behind)).toMatchObject({
        counters: { s1: 1, s2: 1 },
        stateLost: null,
      });
      rmSync(behind, { recursive: true, force: true });
    },
  );

  it("writes a day once more as lost that is missing between the last decided day and a later day on file, with nothing lost", () => {
    go(fifth);
    go(sixth);
    // one run decides the 6th and the 7th and is ended after it wrote their files, before the status and the state
    stop.done = 0;
    stop.moves = 3;
    expect(() => go("2026-12-08T10:30:00.000Z")).toThrow("stopped");
    stop.moves = Infinity;
    expect(days()).toEqual([
      "days/2026-12-05.json",
      "days/2026-12-06.json",
      "days/2026-12-07.json",
    ]);
    const [five, seven] = [text("days/2026-12-05.json"), text("days/2026-12-07.json")];
    rmSync(join(dir(), "days/2026-12-06.json"));
    go("2026-12-08T11:30:00.000Z");
    expect(json("days/2026-12-06.json")).toMatchObject(lostFile);
    expect([text("days/2026-12-05.json"), text("days/2026-12-07.json")]).toEqual([five, seven]);
    expect(days()).toHaveLength(3);
    expect(listed()).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]);
    expect(json("state.json").decided).toBe("2026-12-07");
    expect(json("status.json").stateLost).toBeNull();
  });
});

describe("a stop at any point of an hourly run's writes", () => {
  // the real run is ended after `done` of its moves: the record, the day, the status, the state
  it.each([0, 1, 2, 3, 4])(
    "leaves a folder from which the next run reaches the result of an uninterrupted run (%i of the moves done)",
    (done) => {
      go(fifth);
      const early = mkdtempSync(join(tmpdir(), "compare-early-"));
      cpSync(dir(), early, { recursive: true });
      go(sixth);
      stop.done = 0;
      stop.moves = done;
      if (done < 4) expect(() => go(sixth, undefined, undefined, early)).toThrow("stopped");
      else go(sixth, undefined, undefined, early);
      stop.moves = Infinity;
      go("2026-12-06T11:30:00.000Z", undefined, undefined, early);
      go("2026-12-06T11:30:00.000Z");
      for (const name of ["status.json", "days/2026-12-05.json"])
        expect(json(name, early), name).toEqual(json(name));
      expect(json("state.json", early).decided).toBe(json("state.json").decided);
      expect(json("runs/2026-12-06T11.json", early).causes).toEqual({ s1: [], s2: [] });
      expect(names(early).filter((name) => /^days\/.*\.json$/.test(name))).toEqual([
        "days/2026-12-05.json",
      ]);
      rmSync(early, { recursive: true, force: true });
    },
  );
});

describe("a stop at any point of the writes of a run that decides two days", () => {
  // the days' files are written in ascending order of day, so a stop never leaves the later day's file without the
  // earlier one's; only an hourly run decides days. The real run is ended after `done` of its moves: the record,
  // the two days, the status, the state.
  const days = (where: string) => names(where).filter((name) => /^days\/.*\.json$/.test(name));
  const cases = [
    ["no day decided before", [fifth], "2026-12-07T10:30:00.000Z"],
    ["the 5th decided before", [fifth, sixth], "2026-12-08T10:30:00.000Z"],
  ] as const;
  it.each(
    cases.flatMap(([before, runs, at]) =>
      [0, 1, 2, 3, 4, 5].map((done) => [before, done, runs, at] as const),
    ),
  )(
    "leaves a folder from which the next run reaches the result of an uninterrupted run (%s, %i of the moves done)",
    (_before, done, runs, at) => {
      for (const run of runs) go(run);
      const early = mkdtempSync(join(tmpdir(), "compare-early-"));
      cpSync(dir(), early, { recursive: true });
      go(at);
      stop.done = 0;
      stop.moves = done;
      if (done < 5) expect(() => go(at, undefined, undefined, early)).toThrow("stopped");
      else go(at, undefined, undefined, early);
      stop.moves = Infinity;
      const next = `${at.slice(0, 11)}11:30:00.000Z`;
      go(next, undefined, undefined, early);
      go(next);
      expect(days(early)).toEqual(days(dir()));
      expect(days(dir())).toHaveLength(runs.length + 1);
      for (const name of ["status.json", ...days(dir())])
        expect(json(name, early), name).toEqual(json(name));
      expect(json("state.json", early).decided).toBe(json("state.json").decided);
      rmSync(early, { recursive: true, force: true });
    },
  );
});
