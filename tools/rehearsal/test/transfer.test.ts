import { afterAll, describe, expect, it } from "vitest";
import type { Exec, Run } from "../exec.ts";
import { on } from "../prepare-on.ts";
import { Fail } from "../step.ts";
import { importStep } from "../transfer.ts";
import { end, type Says, says, shadowAnswer } from "./support/shadow.ts";
import { removeOut, standIn, testEnv } from "./support/standin.ts";

afterAll(removeOut);

const done = (stdout = ""): Run => ({ code: 0, stdout, stderr: "" });
const signal = new AbortController().signal;
type Kind = keyof typeof end;
const kinds = Object.keys(end) as Kind[];
const one = (kind: Kind, by = 1) => ({ ...end, [kind]: end[kind] + by });

/** The import with the app printing `text` (the count line the shadow's program would print). */
const importing = (say: Says, text = say.imported) => {
  const base = standIn(shadowAnswer(say));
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
