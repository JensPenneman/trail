import { defineQuery, field, type Id, shape } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { allPages } from '../lib/all-pages.ts';
import { pageSize } from '../lib/page-size.ts';

const oldestFirst = [{ field: 'createdAt', direction: 'asc' }] as const;

/**
 * What the shadow still owes production's deletions, for the pass and the comparer (run by an
 * operator): per duty how many wait and since when (the creation time of the oldest row). Erasures
 * wait while the person's row is live, destructions while a removal is not purged, range
 * deletions while one is not done.
 */
export const mirrorDuties = defineQuery(tracksBase, {
  output: shape({
    erasuresWaiting: field.integer(),
    erasuresOldestAt: field.instant().optional(),
    destructionsWaiting: field.integer(),
    destructionsOldestAt: field.instant().optional(),
    rangeDeletionsWaiting: field.integer(),
    rangeDeletionsOldestAt: field.instant().optional(),
  }),
  principal: 'operator',
  *read(_input, ctx) {
    const requests = yield* allPages((after) =>
      ctx.load.tracks.erasureRequest.many({
        ...(after === undefined
          ? {}
          : { where: { id: { gt: after as Id<'tracks.erasureRequest'> } } }),
        sort: [{ field: 'id', direction: 'asc' }],
        limit: pageSize,
      }),
    );
    const live = new Set<string>();
    for (let from = 0; from < requests.length; from += pageSize) {
      const ids = requests.slice(from, from + pageSize).map((row) => row.id as string);
      const persons = yield* ctx.load.people.person.many({
        where: { id: { in: ids as Id<'people.person'>[] } },
        limit: pageSize,
      });
      for (const person of persons) live.add(person.id);
    }
    const erasures = requests.filter((row) => live.has(row.id));
    const [removed, removedFirst, deleted, deletedFirst] = yield* ctx.all([
      ctx.load.tracks.deviceRemoval.count({ purged: false }),
      ctx.load.tracks.deviceRemoval.many({
        where: { purged: false },
        sort: oldestFirst,
        limit: 1,
      }),
      ctx.load.tracks.rangeDeletion.count({ done: false }),
      ctx.load.tracks.rangeDeletion.many({ where: { done: false }, sort: oldestFirst, limit: 1 }),
    ]);
    const erasuresOldest = erasures.map((row) => row.createdAt).sort(Temporal.Instant.compare)[0];
    const destructionsOldest = removedFirst[0]?.createdAt;
    const rangeDeletionsOldest = deletedFirst[0]?.createdAt;
    return {
      erasuresWaiting: erasures.length,
      ...(erasuresOldest === undefined ? {} : { erasuresOldestAt: erasuresOldest }),
      destructionsWaiting: removed,
      ...(destructionsOldest === undefined ? {} : { destructionsOldestAt: destructionsOldest }),
      rangeDeletionsWaiting: deleted,
      ...(rangeDeletionsOldest === undefined
        ? {}
        : { rangeDeletionsOldestAt: rangeDeletionsOldest }),
    };
  },
});
