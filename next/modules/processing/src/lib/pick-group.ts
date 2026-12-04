import type { dirtyKinds } from './dirty-kinds.ts';

/** Live work first, then repair, then the backfill. */
const rank = { live: 0, repair: 1, backfill: 2 } as const;
/** Ranges of a kind that lie closer than this belong to one pass. */
const joinS = 3600;

const compare = (a: DirtyRow, b: DirtyRow) =>
  b.rangeTo.epochMilliseconds - a.rangeTo.epochMilliseconds ||
  b.rangeFrom.epochMilliseconds - a.rangeFrom.epochMilliseconds ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The rows of a dirty range as the pass reads them. */
export interface DirtyRow {
  readonly id: string;
  readonly kind: (typeof dirtyKinds)[number];
  readonly rangeFrom: Temporal.Instant;
  readonly rangeTo: Temporal.Instant;
}

/**
 * The rows one pass takes, and the range they span (epoch seconds): of the most urgent kind there
 * is, the newest row (the backfill takes that one alone, so that it goes newest first) with the
 * rows of the kind that touch it or lie within an hour of it. The others stay for a later pass.
 * Which rows are taken depends on the rows only, never on the order they arrived in.
 */
export function pickGroup<Row extends DirtyRow>(
  rows: readonly Row[],
): {
  taken: Row[];
  from: number;
  to: number;
} {
  const urgent = Math.min(...rows.map((row) => rank[row.kind]));
  const mine = rows.filter((row) => rank[row.kind] === urgent).sort(compare);
  const first = mine[0] as Row;
  const taken = [first];
  let from = first.rangeFrom.epochMilliseconds / 1000;
  const to = first.rangeTo.epochMilliseconds / 1000;
  if (first.kind !== 'backfill')
    for (const row of mine.slice(1)) {
      if (row.rangeTo.epochMilliseconds / 1000 < from - joinS) continue;
      taken.push(row);
      from = Math.min(from, row.rangeFrom.epochMilliseconds / 1000);
    }
  return { taken, from, to };
}
