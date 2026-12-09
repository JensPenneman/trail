import type {
  AveragedPoint,
  InferredSegment,
  MappedPoint,
  RawPoint,
} from '../processing/pipeline-types.ts';
import { heatCellMaxAccuracy } from './heat-cell-levels.ts';
import { latToTileY, lonToTileX } from './tile-math.ts';

/** A z20 cell's raw points in one UTC hour: `[x, y, count]`. */
export type PointEntry = readonly [x: number, y: number, count: number];

/** A z18 cell's movement in one UTC hour and mode: `[x, y, mode, moveS, speedS, maxSpeed]`. */
export type MoveEntry = readonly [
  x: number,
  y: number,
  mode: string,
  moveS: number,
  speedS: number,
  maxSpeed: number,
];

/** Entries by hour start (epoch seconds, a whole UTC hour). An hour without entries is absent. */
export type HourEntries<E> = Map<number, E[]>;

/** `p`: the raw points; `m`: the movement. */
export type HeatPart = 'p' | 'm';

/** Any entry: its cell first, then a text or number that tells the rest apart. */
type Sortable = readonly [number, number, number | string, ...(number | string)[]];

const hourS = 3600;
/** An interval longer than this is a gap, not movement. */
export const heatMaxIntervalS = 600;
const pointLevel = 20;
const moveLevel = 18;

/** The UTC hour start of an instant (epoch seconds). */
export function hourStart(t: number): number {
  return Math.floor(t / hourS) * hourS;
}

/** The UTC day of an hour start, `YYYY-MM-DD`. */
export function utcDay(hour: number): string {
  return new Date(hour * 1000).toISOString().slice(0, 10);
}

/** The UTC hour of an hour start, two digits: `00` to `23`. */
export function utcHourText(hour: number): string {
  return new Date(hour * 1000).toISOString().slice(11, 13);
}

/** The stored key of a day's rows: `p:YYYY-MM-DD` or `m:YYYY-MM-DD`. */
export function heatDayKey(part: HeatPart, day: string): string {
  return `${part}:${day}`;
}

const roundTo = (value: number, scale: number): number => Math.round(value * scale) / scale;

/** Entries sorted by x, then y, then the text or number of the rest. */
function compareEntries(a: Sortable, b: Sortable): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  const left = String(a[2]);
  const right = String(b[2]);
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** The raw points of each UTC hour, counted per z20 cell (accuracy unknown or at most 200 m). */
export function pointEntries(raw: readonly RawPoint[]): HourEntries<PointEntry> {
  const sums = new Map<number, Map<string, PointEntry>>();
  for (const point of raw) {
    if (point.accuracy !== null && point.accuracy > heatCellMaxAccuracy) continue;
    const hour = hourStart(point.t);
    const x = lonToTileX(point.lon, pointLevel);
    const y = latToTileY(point.lat, pointLevel);
    const cells = sums.get(hour) ?? new Map<string, PointEntry>();
    const key = `${x}/${y}`;
    cells.set(key, [x, y, (cells.get(key)?.[2] ?? 0) + 1]);
    sums.set(hour, cells);
  }
  return toHours(sums);
}

/** Sums of one z18 cell, one mode and one hour, before rounding. */
interface MoveSum {
  x: number;
  y: number;
  mode: string;
  moveS: number;
  speedS: number;
  maxSpeed: number;
}

/** The latest segment that started at or before `t` (the last of equal starts), if any. */
function latestSegment(sorted: readonly InferredSegment[], t: number): InferredSegment | undefined {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const segment = sorted[middle];
    if (segment !== undefined && segment.startT <= t) low = middle + 1;
    else high = middle;
  }
  return low === 0 ? undefined : sorted[low - 1];
}

/**
 * The movement of each UTC hour per z18 cell and mode. An interval runs from a
 * kept point to the next kept point; it counts when the first point lies in a
 * move and the interval is at most 600 s. Its cell, hour and mode are those of
 * the first point, its position the mapped one when both coordinates are known,
 * else the averaged one. Speeds come from the averaged points.
 */
export function moveEntries(
  averaged: readonly AveragedPoint[],
  mapped: readonly (MappedPoint | null)[],
  segments: readonly InferredSegment[],
): HourEntries<MoveEntry> {
  const byStart = [...segments].sort((a, b) => a.startT - b.startT);
  const sums = new Map<number, Map<string, MoveSum>>();
  let previous: { index: number; point: AveragedPoint } | undefined;
  for (const [index, point] of averaged.entries()) {
    if (!point.kept) continue;
    const from = previous;
    previous = { index, point };
    if (from === undefined) continue;
    const segment = latestSegment(byStart, from.point.t);
    if (segment === undefined || segment.kind !== 'move' || segment.endT < from.point.t) continue;
    const dt = point.t - from.point.t;
    if (dt > heatMaxIntervalS) continue;
    const place = mapped[from.index];
    const at: readonly [number, number] =
      place && place.lat !== null && place.lon !== null
        ? [place.lat, place.lon]
        : [from.point.lat, from.point.lon];
    const x = lonToTileX(at[1], moveLevel);
    const y = latToTileY(at[0], moveLevel);
    const mode = segment.modeUser ?? segment.modeInferred ?? 'unknown';
    const hour = hourStart(from.point.t);
    const cells = sums.get(hour) ?? new Map<string, MoveSum>();
    const key = `${x}/${y}/${mode}`;
    const sum = cells.get(key) ?? { x, y, mode, moveS: 0, speedS: 0, maxSpeed: 0 };
    cells.set(key, {
      ...sum,
      moveS: sum.moveS + dt,
      speedS: sum.speedS + dt * from.point.speed,
      maxSpeed: Math.max(sum.maxSpeed, from.point.speed),
    });
    sums.set(hour, cells);
  }
  const hours: HourEntries<MoveEntry> = new Map();
  for (const [hour, cells] of sums) {
    hours.set(
      hour,
      [...cells.values()].map(
        (sum): MoveEntry => [
          sum.x,
          sum.y,
          sum.mode,
          roundTo(sum.moveS, 10),
          roundTo(sum.speedS, 10),
          roundTo(sum.maxSpeed, 100),
        ],
      ),
    );
  }
  return hours;
}

function toHours<E extends PointEntry>(sums: Map<number, Map<string, E>>): HourEntries<E> {
  const hours: HourEntries<E> = new Map();
  for (const [hour, cells] of sums) hours.set(hour, [...cells.values()]);
  return hours;
}

/**
 * The stored text of the rows of one UTC day: a JSON object keyed by the
 * two-digit hour, hours ascending, entries sorted, hours without entries absent.
 * Equal hours give equal text.
 */
export function heatDayText<E extends Sortable>(hours: HourEntries<E>, day: string): string {
  // Built by hand: a JS object would put keys such as "10" before "09".
  const parts: string[] = [];
  for (const hour of [...hours.keys()].sort((a, b) => a - b)) {
    const entries = hours.get(hour) ?? [];
    if (entries.length === 0 || utcDay(hour) !== day) continue;
    const key = JSON.stringify(utcHourText(hour));
    parts.push(`${key}:${JSON.stringify([...entries].sort(compareEntries))}`);
  }
  return `{${parts.join(',')}}`;
}

/** The hours of a stored day text, by the hour starts of `day`. */
export function heatDayHours<E>(text: string, day: string): HourEntries<E> {
  const object = JSON.parse(text) as Record<string, E[]>;
  const hours: HourEntries<E> = new Map();
  for (const [hourText, entries] of Object.entries(object)) {
    hours.set(Date.parse(`${day}T${hourText}:00:00Z`) / 1000, [...entries]);
  }
  return hours;
}

/** The entries of the hours whose start lies in `[start, end)` (epoch seconds), hour by hour. */
export function entriesInPeriod<E>(hours: HourEntries<E>, start: number, end: number): E[] {
  const entries: E[] = [];
  for (const hour of [...hours.keys()].sort((a, b) => a - b)) {
    if (hour < start || hour >= end) continue;
    for (const entry of hours.get(hour) ?? []) entries.push(entry);
  }
  return entries;
}
