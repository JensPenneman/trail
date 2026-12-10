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
    if (previous !== undefined && point.t < previous.point.t) {
      throw new RangeError('Kept points are not in ascending time order');
    }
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

/** The hours of a UTC day: the array of 24 has the entries of the hour at its index. */
const hoursPerDay = 24;

/**
 * The stored text of the rows of one UTC day: a JSON array of 24 arrays, the index being the UTC
 * hour; each holds that hour's entries sorted by x, then y, then mode name (an hour without
 * entries holds `[]`). An hour that is not a whole hour of `day` is refused, never left out.
 */
export function heatDayText<E extends Sortable>(hours: HourEntries<E>, day: string): string {
  const rows: E[][] = Array.from({ length: hoursPerDay }, () => []);
  for (const [hour, entries] of hours) {
    if (hour % hourS !== 0 || utcDay(hour) !== day) {
      throw new RangeError(`An hour of ${utcDay(hour)} is not an hour of ${day}`);
    }
    rows[new Date(hour * 1000).getUTCHours()] = [...entries].sort(compareEntries);
  }
  return JSON.stringify(rows);
}

/** Whether a value is a whole number, not below zero, that JSON can hold exactly. */
const wholeCount = (value: unknown): boolean =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Whether an entry has the shape its part is written with. */
function entryFits(part: HeatPart, entry: unknown): boolean {
  if (!Array.isArray(entry)) return false;
  if (part === 'p') {
    return entry.length === 3 && entry.every(wholeCount);
  }
  const [x, y, mode, moveS, speedS, maxSpeed] = entry;
  return (
    entry.length === 6 &&
    wholeCount(x) &&
    wholeCount(y) &&
    typeof mode === 'string' &&
    [moveS, speedS, maxSpeed].every((value) => typeof value === 'number' && value >= 0)
  );
}

/**
 * The hours of a stored day text (written by `heatDayText`), by their hour starts. Refuses a text
 * the writer cannot have written: not 24 arrays, an entry of another shape for the part, or entries
 * of an hour out of order. Hours without entries are left out.
 */
export function heatDayHours<E>(text: string, day: string, part: HeatPart): HourEntries<E> {
  const dayStart = Date.parse(`${day}T00:00:00Z`) / 1000;
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed) || parsed.length !== hoursPerDay) {
    throw new RangeError('A day text is not 24 hours');
  }
  const hours: HourEntries<E> = new Map();
  for (const [index, row] of parsed.entries()) {
    if (!Array.isArray(row)) throw new RangeError('An hour of a day text is not an array');
    let previous: Sortable | undefined;
    for (const entry of row) {
      if (!entryFits(part, entry)) throw new RangeError('An entry of a day text has another shape');
      const current = entry as Sortable;
      if (previous !== undefined && compareEntries(previous, current) >= 0) {
        throw new RangeError('The entries of an hour are not sorted');
      }
      previous = current;
    }
    if (row.length > 0) hours.set(dayStart + index * hourS, row as E[]);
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
