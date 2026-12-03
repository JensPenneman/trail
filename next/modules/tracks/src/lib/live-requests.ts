import type { Gen, Id, ReadContext } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import { pageSize } from './page-size.ts';

/**
 * The requests whose person row is live: a load never sees an archived row, so a person that is
 * erased (or archived) is not found, and its request is no longer owed.
 */
export function* liveRequests<Row extends { readonly id: string }>(
  ctx: ReadContext<TracksBase>,
  requests: readonly Row[],
): Gen<Row[]> {
  const live = new Set<string>();
  for (let from = 0; from < requests.length; from += pageSize) {
    const ids = requests.slice(from, from + pageSize).map((row) => row.id as Id<'people.person'>);
    const persons = yield* ctx.load.people.person.many({
      where: { id: { in: ids } },
      limit: pageSize,
    });
    for (const person of persons) live.add(person.id);
  }
  return requests.filter((row) => live.has(row.id));
}
