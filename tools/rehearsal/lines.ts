import { createHash } from "node:crypto";
import { randomFor } from "../load/lib/random.js";
import { type Plan, secondsOf } from "./plan.ts";
import { type Row, rowAt, secretOf, uuidOf } from "./position.ts";

const hourMs = 3_600_000;
/** What the export's line has beyond the import's hour text: the members `line` and `deviceId` and the spaces around ":" (with margin). */
const exportOverhead = 120;
/** `, "note": ""` in jsonb's text: what the padding member costs before its content. */
const noteCost = 12;
const instant = (ms: number) => new Date(ms).toISOString();
const quote = (text: string) => `"${text.replaceAll('"', '""')}"`;
const real = (value: number | null) => (value === null ? "null" : String(Math.fround(value)));
const members = (row: Row, pad: number) => [
  ...row.extra,
  ...(pad >= 0 ? [["note", `"${"x".repeat(pad)}"`] as [string, string]] : []),
];

/** The ids and secrets of the made-up person and device: the seed gives all of them. */
export function identity(plan: Plan) {
  const { seed, end } = plan.counts;
  const at = Date.parse(end);
  return {
    person: uuidOf(seed, "person", 0, at),
    device: uuidOf(seed, "device", 0, at),
    deviceToken: `trl_${secretOf(seed, "device-token")}`,
    sessionToken: secretOf(seed, "session"),
    hash: (token: string) => createHash("sha256").update(token).digest("hex"),
  };
}

/** The text of a position's line as export.sql writes it (PostgreSQL's spacing; jsonb's, for `extra`); no padding member when `pad` is negative. */
function exportLine(row: Row, device: string, pad: number): string {
  const { point } = row;
  const fields = [
    ["line", '"position"'],
    ["deviceId", `"${device}"`],
    ["recordedAt", `"${instant(row.at)}"`],
    ["lat", String(point.lat)],
    ["lon", String(point.lon)],
    ["altitude", real(point.altitudeM)],
    ["speed", real(point.speedMs)],
    ["course", real(point.course)],
    ["horizontalAccuracy", real(point.accuracyM)],
    ["verticalAccuracy", "3"],
    ["speedAccuracy", point.moving ? real(0.6) : "null"],
    ["courseAccuracy", point.moving ? real(9.5) : "null"],
    ["motion", `[${point.motion.map((m) => `"${m}"`).join(",")}]`],
    ["batteryLevel", real(point.battery)],
    ["batteryState", '"unplugged"'],
    ["wifi", row.wifi === null ? "null" : JSON.stringify(row.wifi)],
    [
      "extra",
      `{${members(row, pad)
        .map(([k, v]) => `"${k}": ${v}`)
        .join(", ")}}`,
    ],
  ];
  return `{${fields.map(([k, v]) => `"${k}" : ${v}`).join(", ")}}`;
}

/** The padding that brings the line to `target` bytes with its newline; negative when the line is too long, or too near it, for the padding member to fit. */
const padOf = (row: Row, device: string, target: number) =>
  target - 1 - Buffer.byteLength(exportLine(row, device, -1)) - noteCost;

/** The CSV lines of a day's positions, hour by hour; the big hour's lines are sized so that its text exceeds the file's bytes. */
export function* positionLines(plan: Plan, day: number): Generator<string> {
  const { counts } = plan;
  const { device } = identity(plan);
  const random = randomFor("t24", "positions", counts.seed, day);
  const start = plan.days[day]?.start ?? 0;
  for (let hour = 0; hour < 24; hour += 1) {
    const big = day === plan.bigHour.day && hour === plan.bigHour.hour;
    const target = big
      ? Math.ceil(counts.largestHour.bytes / counts.largestHour.positions) + exportOverhead
      : counts.lineBytes;
    for (const second of secondsOf(plan, day, hour)) {
      const row = rowAt(day, start + hour * hourMs + second * 1000, random);
      const { point } = row;
      const text = `{${members(row, padOf(row, device, target))
        .map(([k, v]) => `"${k}":${v}`)
        .join(",")}}`;
      yield [
        device,
        instant(row.at),
        instant(row.at + 30_000),
        point.lat,
        point.lon,
        point.altitudeM,
        point.speedMs ?? "",
        point.course ?? "",
        point.accuracyM,
        3,
        point.moving ? 0.6 : "",
        point.moving ? 9.5 : "",
        quote(`{${point.motion.join(",")}}`),
        point.battery,
        "unplugged",
        row.wifi === null ? "" : quote(row.wifi),
        quote(text),
      ].join(",");
    }
  }
}

const dayOf = (plan: Plan, n: number, of: number) =>
  plan.days[Math.floor((n * plan.days.length) / Math.max(of, 1))]?.start ?? 0;

export function* visitLines(plan: Plan): Generator<string> {
  const { device } = identity(plan);
  for (let n = 0; n < plan.counts.visits; n += 1) {
    const at = dayOf(plan, n, plan.counts.visits) + (6 + (n % 12)) * hourMs + 17_000;
    const place = [10.05 + n / 1e6, 20.05, 35, quote('{"visit":true}')];
    yield [device, instant(at), instant(at - 1_800_000), instant(at + 1_800_000), ...place].join(
      ",",
    );
  }
}

export function* tripLines(plan: Plan): Generator<string> {
  const { device } = identity(plan);
  for (let n = 0; n < plan.counts.trips; n += 1) {
    const at = dayOf(plan, n, plan.counts.trips) + (7 + (n % 10)) * hourMs + 41_000;
    const place = quote('{"lat":10.05,"lon":20.05}');
    const rest = ["car", 5000 + n, 900, "", "false", place, place, quote('{"trip":true}')];
    yield [device, instant(at), instant(at + 900_000), ...rest].join(",");
  }
}

/** The log's rows, oldest first (the identity numbers them 1.. in this order); only the last 80 days before the end. */
export function* logLines(plan: Plan): Generator<string> {
  const { device } = identity(plan);
  const end = Date.parse(plan.counts.end);
  const from = end - 80 * 86_400_000;
  for (let n = 0; n < plan.counts.log; n += 1) {
    const at = from + Math.floor((n * (end - from)) / plan.counts.log);
    yield [device, instant(at), 234, 233, 0, 1, 0, 0, 0, 12, "Overland/2025.9"].join(",");
  }
}

/** Every line of the plan in one run, for its digest. */
export function* allLines(plan: Plan): Generator<string> {
  for (const day of plan.days) yield* positionLines(plan, day.index);
  yield* visitLines(plan);
  yield* tripLines(plan);
  yield* logLines(plan);
}
