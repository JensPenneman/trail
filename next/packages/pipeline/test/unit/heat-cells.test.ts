import { describe, expect, it } from 'vitest';
import { heatCellZooms } from '../../src/heatmap/heat-cell-levels.ts';
import {
  applyCellDeltas,
  type CellDelta,
  cellDeltas,
  type HeatCellEntry,
  heatCellKey,
  heatCellsFromText,
  heatCellsText,
} from '../../src/heatmap/heat-cells.ts';
import type { PointEntry } from '../../src/heatmap/heat-hours.ts';

/** Deterministic z20 cells with counts, spread over the world's middle. */
function cells(count: number, offset: number): PointEntry[] {
  return Array.from(
    { length: count },
    (_, index): PointEntry => [
      524_288 + ((index * 997 + offset) % 5000),
      300_000 + ((index * 313 + offset * 7) % 4000),
      1 + ((index + offset) % 3),
    ],
  );
}

/** Applies every level's deltas to empty rows; the rows by key, sorted. */
function rowsOf(deltas: readonly CellDelta[]): Map<string, HeatCellEntry[]> {
  const byKey = new Map<string, CellDelta[]>();
  for (const delta of deltas) byKey.set(delta.key, [...(byKey.get(delta.key) ?? []), delta]);
  return new Map([...byKey].map(([key, group]) => [key, applyCellDeltas([], group)]));
}

/** The state after `deltas`: the rows of `store` with the change of each key applied. */
function applied(
  store: ReadonlyMap<string, readonly HeatCellEntry[]>,
  deltas: readonly CellDelta[],
): Map<string, readonly HeatCellEntry[]> {
  const next = new Map(store);
  for (const key of new Set(deltas.map((delta) => delta.key))) {
    const changes = deltas.filter((delta) => delta.key === key);
    next.set(key, applyCellDeltas(store.get(key) ?? [], changes));
  }
  return next;
}

/** The non-empty rows of a state, as text, by key. */
function snapshot(store: ReadonlyMap<string, readonly HeatCellEntry[]>): string {
  return JSON.stringify(
    [...store]
      .filter(([, cellRow]) => cellRow.length > 0)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  );
}

describe('heatCellKey', () => {
  it('names the row of a cell by its level and its bucket', () => {
    // Level 20 buckets are 2^7 cells wide; level 6 has one bucket at level 0.
    expect(heatCellKey(20, 1000, 2000)).toBe('c20:7.15');
    expect(heatCellKey(6, 63, 0)).toBe('c6:0.0');
  });

  it('refuses a level that is not stored', () => {
    expect(() => heatCellKey(7, 0, 0)).toThrow(RangeError);
  });
});

describe('cellDeltas', () => {
  it('gives every stored level the z20 cell shifted down, with the same count', () => {
    const point: PointEntry = [524_289, 300_001, 2];
    const deltas = cellDeltas([], [point]);
    expect(deltas.map((delta) => delta.delta)).toEqual(heatCellZooms.map(() => 2));
    for (const level of heatCellZooms) {
      const shift = 20 - level;
      const key = heatCellKey(level, 524_289 >> shift, 300_001 >> shift);
      expect(deltas).toContainEqual({ key, x: 524_289 >> shift, y: 300_001 >> shift, delta: 2 });
    }
  });

  it('leaves out a change of zero: a point moved out and back in the same cell', () => {
    const point: PointEntry = [524_289, 300_001, 1];
    expect(cellDeltas([point], [point])).toEqual([]);
  });

  it('gives each level the sum of its z20 cells: every level equals z20 shifted', () => {
    const points = cells(60, 3);
    const rows = rowsOf(cellDeltas([], points));
    for (const level of heatCellZooms) {
      const shift = 20 - level;
      const expected = new Map<string, number>();
      for (const [x, y, count] of points) {
        const id = `${x >> shift}/${y >> shift}`;
        expected.set(id, (expected.get(id) ?? 0) + count);
      }
      const actual = new Map<string, number>();
      for (const [key, row] of rows) {
        if (!key.startsWith(`c${level}:`)) continue;
        for (const [x, y, count] of row) actual.set(`${x}/${y}`, count);
      }
      expect(actual).toEqual(expected);
    }
  });

  it('restores the start after a difference and its reverse', () => {
    const before = cells(40, 1);
    const after = cells(40, 2);
    const start = applied(new Map(), cellDeltas([], before));
    const moved = applied(start, cellDeltas(before, after));
    expect(snapshot(moved)).toBe(snapshot(applied(new Map(), cellDeltas([], after))));
    expect(snapshot(applied(moved, cellDeltas(after, before)))).toBe(snapshot(start));
  });
});

describe('applyCellDeltas', () => {
  it('sorts the cells by x then y and leaves out an emptied cell', () => {
    const content: HeatCellEntry[] = [
      [5, 1, 2],
      [2, 9, 1],
    ];
    const result = applyCellDeltas(content, [
      { x: 5, y: 1, delta: -2 },
      { x: 3, y: 0, delta: 4 },
    ]);
    expect(result).toEqual([
      [2, 9, 1],
      [3, 0, 4],
    ]);
  });

  it('refuses a count below zero', () => {
    expect(() => applyCellDeltas([[1, 1, 1]], [{ x: 1, y: 1, delta: -2 }])).toThrow(RangeError);
  });
});

describe('heatCellsText', () => {
  it('is a JSON array sorted by x then y, byte-equal for equal cells', () => {
    const forward: HeatCellEntry[] = [
      [2, 1, 3],
      [1, 9, 1],
    ];
    const backward: HeatCellEntry[] = [...forward].reverse();
    expect(heatCellsText(forward)).toBe('[[1,9,1],[2,1,3]]');
    expect(heatCellsText(backward)).toBe(heatCellsText(forward));
    expect(heatCellsText([])).toBe('[]');
  });
});

describe('heatCellsFromText', () => {
  it('reads back what heatCellsText wrote, and writes it again byte-equal', () => {
    const text = heatCellsText([
      [2, 1, 3],
      [1, 9, 1],
    ]);
    expect(heatCellsFromText(text)).toEqual([
      [1, 9, 1],
      [2, 1, 3],
    ]);
    expect(heatCellsText(heatCellsFromText(text))).toBe(text);
    expect(heatCellsFromText('[]')).toEqual([]);
  });

  it('refuses a text that is not an array of [x, y, count] rows', () => {
    for (const text of ['{}', '[[1,2]]', '[[1,2,3,4]]', '[[1,2,"3"]]', '[1]', 'null']) {
      expect(() => heatCellsFromText(text), text).toThrow(RangeError);
    }
  });

  it('refuses a number that is not whole, or below zero', () => {
    for (const text of ['[[1.5,2,3]]', '[[1,2,-1]]', '[[1,2,1e400]]']) {
      expect(() => heatCellsFromText(text), text).toThrow(RangeError);
    }
  });

  it('refuses rows that are not sorted by x, then y, or repeat a cell', () => {
    expect(() => heatCellsFromText('[[2,1,1],[1,9,1]]')).toThrow(RangeError);
    expect(() => heatCellsFromText('[[1,9,1],[1,2,1]]')).toThrow(RangeError);
    expect(() => heatCellsFromText('[[1,2,1],[1,2,4]]')).toThrow(RangeError);
  });
});
