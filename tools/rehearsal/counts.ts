import { readFileSync } from "node:fs";

/** What a part is told by the file whose path it is given (production's counts stay outside the repository). */
export interface Counts {
  seed: number;
  /** The end instant of the history, at most seven days before the run (the 90-day prune keeps every log row). */
  end: string;
  days: number;
  persons: number;
  devices: number;
  positions: number;
  visits: number;
  trips: number;
  events: number;
  rejects: number;
  log: number;
  largestDay: number;
  /** One hour whose text exceeds `bytes` as the import counts it. */
  largestHour: { positions: number; bytes: number };
  /** The mean bytes of a position line as the export writes it. */
  lineBytes: number;
  timeZone: string;
  /** Production's positions per upload, in equally likely buckets [low, high]. */
  uploads: [number, number][];
}

const whole = [
  "seed",
  "days",
  "persons",
  "devices",
  "positions",
  "visits",
  "trips",
  "events",
] as const;
const more = ["rejects", "log", "largestDay", "lineBytes"] as const;

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

/** The offsets of the zone at the start of each of the days, which must differ (daylight saving inside the days). */
function offsets(zone: string, endMs: number, days: number): Set<string> {
  const format = new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "longOffset" });
  const found = new Set<string>();
  for (let day = 1; day <= days; day += 1) {
    const name = format
      .formatToParts(endMs - day * 86_400_000)
      .find((p) => p.type === "timeZoneName");
    found.add(name?.value ?? "");
  }
  return found;
}

/** The counts of a parsed file, or the name of the first member that is wrong (never its value). */
export function countsOf(json: unknown): Counts {
  const file = (json ?? {}) as Record<string, unknown>;
  for (const name of [...whole, ...more]) {
    if (!isCount(file[name])) throw new Error(`counts: ${name} is not a count`);
  }
  const counts = file as unknown as Counts;
  const hour = counts.largestHour as { positions?: unknown; bytes?: unknown } | undefined;
  if (!isCount(hour?.positions) || !isCount(hour?.bytes)) throw new Error("counts: largestHour");
  const endMs = Date.parse(counts.end);
  if (!Number.isFinite(endMs) || new Date(endMs).toISOString() !== counts.end)
    throw new Error("counts: end");
  if (counts.persons !== 1 || counts.devices !== 1)
    throw new Error("counts: one person and one device");
  if (counts.events !== 0 || counts.rejects !== 0)
    throw new Error("counts: no events and no rejects");
  if (counts.largestDay > 86_400 || counts.largestHour.positions > 3_600 - 200) {
    throw new Error("counts: a day holds 86,400 seconds, an hour keeps 200 of its seconds free");
  }
  const rest = counts.positions - counts.largestDay;
  if (
    counts.days < 2 ||
    rest < counts.days - 1 ||
    (rest / (counts.days - 1)) * 1.4 >= counts.largestDay
  ) {
    throw new Error("counts: positions do not fit the days");
  }
  if (!Array.isArray(counts.uploads) || counts.uploads.some((b) => !(b[0] >= 1 && b[1] >= b[0]))) {
    throw new Error("counts: uploads");
  }
  if (offsets(counts.timeZone, endMs, counts.days).size < 2)
    throw new Error("counts: a zone of one offset");
  return counts;
}

export const readCounts = (path: string): Counts =>
  countsOf(JSON.parse(readFileSync(path, "utf8")));
