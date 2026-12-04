import { afterAll, describe, expect, it } from "vitest";
import type { Exec, Run } from "../exec.ts";
import { shadow } from "../names.ts";
import { on } from "../prepare-on.ts";
import { Fail } from "../step.ts";
import { importStep } from "../transfer.ts";
import { end, type Says, says, shadowAnswer } from "./support/shadow.ts";
import { type Answer, removeOut, standIn, testEnv } from "./support/standin.ts";

afterAll(removeOut);

const done = (stdout = ""): Run => ({ code: 0, stdout, stderr: "" });
const signal = new AbortController().signal;
type Kind = keyof typeof end;
const kinds = Object.keys(end) as Kind[];
const one = (kind: Kind, by = 1) => ({ ...end, [kind]: end[kind] + by });

/** The import with the app printing `text` (the count line the shadow's program would print). */
const importing = (say: Says, text = say.imported, change: Answer = () => undefined) => {
  const base = standIn((args, spec) => change(args, spec) ?? shadowAnswer(say)(args, spec));
  const exec: Exec = { ...base.exec, pipe: async () => [done(), done(text)] };
  return importStep.run(testEnv(exec).env, signal);
};

describe("the import", () => {
  it("is done when the line, the counts the shadow recorded and the app's state are right", async () => {
    expect(await importing(says({ end }))).toMatchObject({ hourRows: 10, uploadsDuring: 0 });
  });

  it.each([
    ["more than one line", `${says({ end }).imported}\n${says({ end }).imported}\n`, 2],
    ["no line", "", 0],
    ["an empty line after the line", `${says({ end }).imported}\n\n`, 2],
    ["an empty line before it", `\n${says({ end }).imported}\n`, 2],
  ])("fails when the app prints %s", async (_what, text, lines) => {
    const error = await importing(says({ end }), text).catch((e) => e);
    expect(error).toBeInstanceOf(Fail);
    expect(error).toMatchObject({ message: "import", counts: { lines } });
  });

  it("runs the import with an old-generation limit of 256 MiB", async () => {
    const base = standIn(shadowAnswer(says({ end })));
    const seen: string[][] = [];
    const exec: Exec = {
      ...base.exec,
      pipe: async (_first, second) => {
        seen.push(second);
        return [done(), done(says({ end }).imported)];
      },
    };
    await importStep.run(testEnv(exec).env, signal);
    expect(seen[0]?.slice(-3)).toEqual([
      "node",
      "--max-old-space-size=256",
      "apps/trail/ops/import.ts",
    ]);
  });

  it("fails by the import, with its exit code, when the app ends before the reader has", async () => {
    const base = standIn(shadowAnswer(says({ end })));
    const exec: Exec = {
      ...base.exec,
      pipe: async () => [
        { code: 137, stdout: "", stderr: "" },
        { code: 2, stdout: "", stderr: "refused" },
      ],
    };
    const error = await importStep.run(testEnv(exec).env, signal).catch((e) => e);
    expect(error).toBeInstanceOf(Fail);
    expect(error).toMatchObject({ message: "import", counts: { reader: 137, consumer: 2 } });
  });

  it.each([
    [
      "the import reports",
      (kind: Kind) => ({ imported: JSON.stringify({ imported: true, counts: one(kind) }) }),
    ],
    ["the shadow records", (kind: Kind) => ({ recorded: one(kind) })],
  ])("fails when %s one count off by one", async (_who, change) => {
    for (const kind of kinds) {
      await expect(importing(says({ end, ...change(kind) }))).rejects.toMatchObject({
        message: "import_counts",
      });
    }
  });
});

describe("the import's after-check", () => {
  const ok = {
    same: 1,
    recordedSame: 1,
    seeded: 0,
    recorded: 1,
    appRestarts: 0,
    dbRestarts: 0,
    mirrorEnabled: 1,
    failedWrites: 0,
    deferred: 3,
    appOomKill: 0,
    dbOomKill: 0,
  };
  const restarts =
    (name: string, n: number): Answer =>
    (args) =>
      args.join(" ").includes("RestartCount") && args.at(-1) === name
        ? { stdout: String(n) }
        : undefined;
  const oom =
    (name: string): Answer =>
    (args) =>
      args[1] === name && args.at(-1)?.includes("memory.peak")
        ? {
            stdout:
              "peak 1048576\nanon 1048576\nshmem 0\noom_kill 1\nnr_throttled 0\nusage_usec 2000000",
          }
        : undefined;
  const base = says({ end });
  const status = (over: Record<string, unknown>) =>
    says({ end, status: { ...base.status, ...over } });

  // each of the ten conditions fails alone; the line holds all of them with their values
  it.each<[string, Says, Answer | undefined, Partial<typeof ok>]>([
    ["the import's counts", says({ end, imported: '{"imported":false}' }), undefined, { same: 0 }],
    ["the recorded counts", says({ end, recorded: one("log") }), undefined, { recordedSame: 0 }],
    ["the seed's mark", status({ seeded: true }), undefined, { seeded: 1 }],
    ["the record's time", status({ recordedAt: undefined }), undefined, { recorded: 0 }],
    ["the app's restarts", base, restarts(shadow.app, 2), { appRestarts: 2 }],
    ["the database's restarts", base, restarts(shadow.db, 1), { dbRestarts: 1 }],
    ["the mirror's switch", says({ end, mirror: "0|0|3|3" }), undefined, { mirrorEnabled: 0 }],
    [
      "the mirror's failed writes",
      says({ end, mirror: "1|4|3|3" }),
      undefined,
      { failedWrites: 4 },
    ],
    ["the deferred deliveries", says({ end, mirror: "1|0|3|0" }), undefined, { deferred: 0 }],
    ["the app's out-of-memory ends", base, oom(shadow.app), { appOomKill: 1 }],
    ["the database's out-of-memory ends", base, oom(shadow.db), { dbOomKill: 1 }],
  ])("names %s in the failure line", async (_condition, say, change, wrong) => {
    const error = await importing(say, undefined, change).catch((e) => e);
    expect(error).toBeInstanceOf(Fail);
    expect(error).toMatchObject({ message: "import_counts" });
    expect((error as Fail).counts).toEqual({ ...ok, ...wrong });
  });
});

describe("`on`", () => {
  const running = (say: Says) => on.run(testEnv(standIn(shadowAnswer(say)).exec).env, signal);

  it("is done when the export holds the plan's counts and what the 12 uploads added", async () => {
    expect(await running(says({ end }))).toMatchObject({ uploadsSent: 12, pending: 3 });
  });

  it.each(kinds)("fails when the export's count of %s is one off", async (kind) => {
    await expect(running(says({ end: one(kind), rows: end }))).rejects.toMatchObject({
      message: "on_counts",
      counts: { same: 0 },
    });
  });

  it.each(kinds)("fails when the source's own count of %s is one off", async (kind) => {
    await expect(running(says({ end, rows: one(kind, -1) }))).rejects.toMatchObject({
      message: "on_counts",
      counts: { same: 0 },
    });
  });
});
