import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { kept, warm } from "../../b9.ts";

/** Block files for the pairs of a set (the kept times and the facts of each), `change` altering some. */
export function writePairs(
  out: string,
  set: number,
  pairs: number[],
  change: (
    pair: number,
    arm: "off" | "on",
  ) => Partial<{ prune: number; load: number }> = () => ({}),
) {
  const times = Array.from({ length: warm + kept }, (_, i) => 100 + (i % 41));
  for (const pair of pairs) {
    for (const arm of ["off", "on"] as const) {
      const ms = times.map((time) => (arm === "on" ? time * 1.02 : time));
      const facts = { ms, prune: 0, load: 1, ...change(pair, arm) };
      writeFileSync(join(out, `b9-${set}-${pair}-${arm}.json`), JSON.stringify(facts));
    }
  }
}

export const twelve = Array.from({ length: 12 }, (_, pair) => pair);
