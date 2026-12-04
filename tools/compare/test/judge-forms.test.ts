import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Refused, readStream, type Stream, states } from "../judge-forms.ts";
import { syncOf } from "./support/stream.ts";

// The shadow's own examples, one of each kind of line (read by path: no code is shared with next/)
const vectors = JSON.parse(
  readFileSync(
    new URL("../../../next/modules/tracks/test/canonical-vectors.json", import.meta.url),
    "utf8",
  ),
) as { lines: Record<string, Record<string, unknown>> };
const example = (name: string) => vectors.lines[name] as Record<string, unknown>;
const order = [
  "p.head",
  "p.device",
  "p.pending",
  "p.erasure",
  "p.day",
  "p.day+kept",
  "p.ingest",
  "p.ingest+set-aside",
  "p.gap",
  "p.lost",
  "p.end",
  "s.head",
  "s.devices",
  "s.day",
  "s.day",
  "s.log",
  "s.end",
];
const text = (lines: Record<string, unknown>[]) =>
  `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
const whole = () => order.map((name) => structuredClone(example(name)));
const refusal = (lines: Record<string, unknown>[]) => readStream(text(lines)) as Refused;
const at = (name: string) => order.indexOf(name);

describe("the stream's forms", () => {
  it("accepts the shadow's example of every kind of line, in the stream's order", () => {
    const stream = readStream(text(whole())) as Stream;
    expect(stream.head.slot).toBe(98);
    expect([
      stream.devices.length,
      stream.pending.length,
      stream.erasures.length,
      stream.days.length,
    ]).toEqual([1, 1, 1, 2]);
    expect([stream.ingest.length, stream.gaps.length, stream.lost.length]).toEqual([2, 1, 1]);
    expect("head" in stream.shadow && stream.shadow.logs.length).toBe(2);
  });

  it("accepts the other forms of the examples: nothing pending, a sync, an error instead of the answer", () => {
    const lines = whole();
    lines[at("p.head")] = example("p.head+nothing-pending");
    lines[at("s.head")] = example("s.head+sync");
    expect("head" in (readStream(text(lines)) as Stream)).toBe(true);
    expect(
      (readStream(text([...whole().slice(0, 11), example("s.error")])) as Stream).shadow,
    ).toEqual({ error: "core.unavailable" });
  });

  it("reads the sync of the head line with ten members, `refused` among them, and no other number of members", () => {
    const withSync = (sync: unknown) => {
      const lines = whole();
      lines[at("s.head")] = { ...example("s.head"), sync };
      return lines;
    };
    const good = { ...syncOf("2026-12-05T10:00:00.000Z", "2026-12-05T10:00:05.000Z", 3) };
    expect(Object.keys(good)).toHaveLength(10);
    const stream = readStream(text(withSync(good))) as Stream;
    expect("head" in stream.shadow && stream.shadow.head.sync?.refused).toBe(3);
    const { refused: _gone, ...nine } = good;
    expect(refusal(withSync(nine)).reason).toBe("line_form");
    expect(refusal(withSync({ ...good, surprise: 1 })).reason).toBe("line_form");
    expect(refusal(withSync({ ...good, refused: -1 })).reason).toBe("line_form");
    expect(refusal(withSync({ ...good, refused: "3" })).reason).toBe("line_form");
  });

  it("keeps no more of the shadow's refusal than a code: a text that is not one is written as `invalid`", () => {
    const refusal = (code: string) =>
      readStream(text([...whole().slice(0, 11), { line: "s.error", code }])) as Stream;
    expect(refusal("core.restore_hold").shadow).toEqual({ error: "core.restore_hold" });
    expect(refusal("failed for device 7a3e9b21 at 08:15").shadow).toEqual({ error: "invalid" });
  });

  it("refuses every example with a member missing, a member more, or a member of the wrong type", () => {
    const refused: string[] = [];
    for (const [index, name] of order.entries()) {
      for (const member of Object.keys(example(name)).filter((key) => key !== "line")) {
        const missing = whole();
        delete (missing[index] as Record<string, unknown>)[member];
        const wrong = whole();
        (wrong[index] as Record<string, unknown>)[member] = { x: 1 };
        for (const lines of [missing, wrong])
          if (refusal(lines).reason === "line_form") refused.push(`${name}.${member}`);
      }
      const extra = whole();
      (extra[index] as Record<string, unknown>)["extra"] = 1;
      if (refusal(extra).reason === "line_form") refused.push(`${name}+`);
    }
    const members = order.reduce((sum, name) => sum + Object.keys(example(name)).length - 1, 0);
    // two refusals for each member (missing, wrong), one for an extra member of each line
    expect(refused.length).toBe(2 * members + order.length);
  });

  it("refuses a member that is not what its type says: a tag that is a number, a sync that is no object", () => {
    const device = at("p.device");
    const number = whole();
    (number[device] as Record<string, unknown>)["tag"] = 11111111;
    expect(refusal(number).reason).toBe("line_form");
    for (const sync of [5, [], "sync"]) {
      const lines = whole();
      lines[at("s.head")] = { ...example("s.head"), sync };
      expect(refusal(lines).reason, JSON.stringify(sync)).toBe("line_form");
    }
    for (const line of ["null", "[]", "5"]) {
      expect(readStream(`${text(whole())}${line}\n`)).toEqual({
        side: "comparer",
        reason: "line_unknown",
      });
    }
  });

  it("keeps a refusal's code of one to 64 word characters, dots, colons and dashes, and writes `invalid` for any other", () => {
    const code = (value: string) =>
      (readStream(text([...whole().slice(0, 11), { line: "s.error", code: value }])) as Stream)
        .shadow;
    expect(code("a")).toEqual({ error: "a" });
    expect(code("a".repeat(64))).toEqual({ error: "a".repeat(64) });
    expect(code("a".repeat(65))).toEqual({ error: "invalid" });
    expect(code("")).toEqual({ error: "invalid" });
  });

  it("refuses a kind it does not know, a line that is not JSON, and a stream that begins elsewhere", () => {
    const unknown = whole();
    unknown[at("p.gap")] = { line: "p.surprise" };
    expect(refusal(unknown)).toEqual({ side: "comparer", reason: "line_unknown" });
    expect(readStream(`${text(whole())}{nope\n`)).toEqual({
      side: "comparer",
      reason: "line_json",
    });
    expect(refusal(whole().slice(1))).toEqual({ side: "comparer", reason: "line_order" });
    const again = whole();
    again.splice(2, 0, example("p.head"));
    expect(refusal(again).reason).toBe("line_order");
  });

  it("refuses closing counts that do not match, and shadow lines that do not tie to production's days", () => {
    const counts = whole();
    (counts[at("p.end")] as { counts: Record<string, number> }).counts["ingest"] = 5;
    expect(refusal(counts).reason).toBe("end_counts");
    const closing = whole();
    (closing[at("s.end")] as { counts: Record<string, number> }).counts["log"] = 2;
    expect(refusal(closing).reason).toBe("end_counts");
    const tied = whole();
    (tied[13] as Record<string, unknown>)["day"] = "2025-03-02";
    expect(refusal(tied).reason).toBe("day_tie");
    const swapped = whole();
    [swapped[15], swapped[13]] = [swapped[13] as never, swapped[15] as never];
    expect(refusal(swapped).reason).toBe("line_order");
  });

  it("refuses a planned day of a device the stream has no line for: no day of production is left without its device", () => {
    const orphan = whole();
    (orphan[at("p.day")] as Record<string, unknown>)["tag"] = "ffffffff";
    expect(refusal(orphan)).toEqual({ side: "comparer", reason: "day_device" });
  });

  it("holds the states a day can be answered with against the shadow's own list, so that a state added there fails here", () => {
    const forms = readFileSync(
      new URL("../../../next/apps/trail/ops/report-forms.ts", import.meta.url),
      "utf8",
    );
    const list = /state: \(value\) => \[([^\]]*)\]/.exec(forms)?.[1] ?? "";
    expect(list.split(",").map((name) => name.trim().replaceAll("'", ""))).toEqual([...states]);
    // a day line answered with a state outside the list is refused
    const other = whole();
    (other[at("s.day")] as Record<string, unknown>)["state"] = "archived";
    expect(refusal(other).reason).toBe("line_form");
  });

  it("names the side of a stream that stops early: production's cut, the shadow's silence, nothing at all", () => {
    expect(refusal(whole().slice(0, 10))).toEqual({ side: "production", reason: "no_end" });
    expect(refusal(whole().slice(0, 11))).toEqual({ side: "shadow", reason: "no_answer" });
    expect(readStream("")).toEqual({ side: "production", reason: "no_stream" });
  });
});
