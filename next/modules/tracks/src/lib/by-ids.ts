import type { Gen, Request } from '@keelwerk/core';
import { inChunk } from './in-chunk.ts';

/** The rows a load finds for `ids`, `inChunk` keys at a time (a chunk is smaller than the framework's cut, so none is cut). */
export function* byIds<Id extends string, Row>(
  ids: readonly Id[],
  load: (chunk: Id[]) => Request<readonly Row[]>,
): Gen<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; from < ids.length; from += inChunk) {
    rows.push(...(yield* load(ids.slice(from, from + inChunk))));
  }
  return rows;
}
