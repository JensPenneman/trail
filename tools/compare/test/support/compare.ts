import { createHash } from "node:crypto";

export type Line = Record<string, unknown>;

/** The lines of one kind of a run, in the order compare.sql printed them. */
export const of = (lines: Line[], kind: string): Line[] =>
  lines.filter((line) => line["line"] === kind);

/** A device's tag: the first 8 hex digits of the SHA-256 of `trail-compare-device|` and its id. */
export const tagOf = (id: string, kind = "device"): string =>
  createHash("sha256").update(`trail-compare-${kind}|${id}`).digest("hex").slice(0, 8);

/** The planned device-days of a run: `<tag>/<day>` with the reasons why. */
export const planned = (lines: Line[]): Record<string, string[]> =>
  Object.fromEntries(
    of(lines, "p.day").map((line) => [
      `${line["tag"]}/${line["day"]}`,
      line["reasons"] as string[],
    ]),
  );

/** The day number of a UTC date: whole days since 1970-01-01. */
export const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
