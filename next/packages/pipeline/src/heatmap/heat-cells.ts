import { heatCellZooms } from './heat-cell-levels.ts';
import type { PointEntry } from './heat-hours.ts';

/** A stored heat cell at its level: `[x, y, count]`. */
export type HeatCellEntry = readonly [x: number, y: number, count: number];

/** A change of one cell (x, y of its level) of the stored row `key`. */
export interface CellDelta {
  key: string;
  x: number;
  y: number;
  delta: number;
}

const pointLevel = 20;
/** Buckets are at most 2^7 cells wide per side. */
const bucketShiftMax = 7;

/**
 * The stored row key of the cells of `level` that hold cell (x, y): `c<level>:<bx>.<by>`,
 * the bucket being the tile of level max(0, level - 7) that holds the cell.
 */
export function heatCellKey(level: number, x: number, y: number): string {
  if (!heatCellZooms.includes(level as (typeof heatCellZooms)[number])) {
    throw new RangeError(`No stored heat cells at level ${level}`);
  }
  const shift = Math.min(level, bucketShiftMax);
  return `c${level}:${x >> shift}.${y >> shift}`;
}

/**
 * The change of every stored level that the z20 points `added` and `removed`
 * make: each level's cell takes the points of its z20 cell shifted down, and
 * cells whose change is zero are left out.
 */
export function cellDeltas(
  removed: readonly PointEntry[],
  added: readonly PointEntry[],
): CellDelta[] {
  const net = new Map<string, CellDelta>();
  const add = (entry: PointEntry, sign: 1 | -1) => {
    for (const level of heatCellZooms) {
      const shift = pointLevel - level;
      const x = entry[0] >> shift;
      const y = entry[1] >> shift;
      const key = heatCellKey(level, x, y);
      const id = `${key}/${x}/${y}`;
      const cell = net.get(id) ?? { key, x, y, delta: 0 };
      net.set(id, { ...cell, delta: cell.delta + sign * entry[2] });
    }
  };
  for (const entry of removed) add(entry, -1);
  for (const entry of added) add(entry, 1);
  return [...net.values()].filter((cell) => cell.delta !== 0);
}

const compareCells = (a: HeatCellEntry, b: HeatCellEntry): number => a[0] - b[0] || a[1] - b[1];

/**
 * A stored row after `deltas` (of its own key) are applied: cells sorted by x
 * then y, a cell at zero left out. A count below zero is an error, not data.
 */
export function applyCellDeltas(
  content: readonly HeatCellEntry[],
  deltas: readonly Pick<CellDelta, 'x' | 'y' | 'delta'>[],
): HeatCellEntry[] {
  const cells = new Map<string, HeatCellEntry>();
  for (const [x, y, count] of content) cells.set(`${x}/${y}`, [x, y, count]);
  for (const { x, y, delta } of deltas) {
    const id = `${x}/${y}`;
    const count = (cells.get(id)?.[2] ?? 0) + delta;
    if (count < 0) throw new RangeError('A heat cell would hold a negative count');
    cells.set(id, [x, y, count]);
  }
  return [...cells.values()].filter((cell) => cell[2] > 0).sort(compareCells);
}

/** The stored text of a row of cells: a JSON array of `[x, y, count]` sorted by x then y. */
export function heatCellsText(cells: readonly HeatCellEntry[]): string {
  return JSON.stringify([...cells].sort(compareCells));
}

/** Whether a value is a whole number, not below zero, that JSON can hold exactly. */
const wholeCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * The cells of a stored row (written by `heatCellsText`). Refuses a text the writer cannot have
 * written: not an array of `[x, y, count]` rows with whole numbers, or rows not strictly sorted by
 * x, then y.
 */
export function heatCellsFromText(text: string): HeatCellEntry[] {
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new RangeError('A heat cell row is not an array');
  const cells: HeatCellEntry[] = [];
  for (const row of parsed) {
    if (!Array.isArray(row) || row.length !== 3 || !row.every(wholeCount)) {
      throw new RangeError('A heat cell is not a row of whole numbers [x, y, count]');
    }
    const cell = row as [number, number, number];
    const previous = cells[cells.length - 1];
    if (previous !== undefined && compareCells(previous, cell) >= 0) {
      throw new RangeError('The heat cells of a row are not sorted by x, then y');
    }
    cells.push(cell);
  }
  return cells;
}
