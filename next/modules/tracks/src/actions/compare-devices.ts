import { defineQuery, errors, field, type Id, shape } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { deviceTag } from '../lib/device-tag.ts';
import { frameworkLimit } from '../lib/framework-limit.ts';
import { pageSize } from '../lib/page-size.ts';
import { personTag } from '../lib/person-tag.ts';

const comparedDevice = shape({
  tag: field.string(),
  personTag: field.string(),
  removalWaiting: field.boolean(),
});

/**
 * The live devices of the shadow as the comparer names them (run by an operator): each device's
 * opaque tag, the tag of its person (to hold it while that person's erasure is on its way) and
 * whether its removal is still waiting for the purge (a device a sync made beside
 * the removal). One page: more devices than the framework's cut fail the call, they are never cut.
 */
export const compareDevices = defineQuery(tracksBase, {
  output: shape({ devices: field.list(field.json(comparedDevice)) }),
  principal: 'operator',
  *read(_input, ctx) {
    const live = yield* ctx.load.devices.device.many({ limit: frameworkLimit });
    if (live.length === frameworkLimit) throw errors.internal('Too many devices to compare.');
    const waiting = new Set<string>();
    for (let from = 0; from < live.length; from += pageSize) {
      const ids = live
        .slice(from, from + pageSize)
        .map((row) => row.id as string as Id<'tracks.deviceRemoval'>);
      const removals = yield* ctx.load.tracks.deviceRemoval.many({
        where: { id: { in: ids }, purged: false },
        limit: pageSize,
      });
      for (const { id } of removals) waiting.add(id);
    }
    return {
      devices: live
        .map(({ id, personId }) => ({
          tag: deviceTag(id),
          personTag: personTag(personId),
          removalWaiting: waiting.has(id),
        }))
        .sort((a, b) => Number(a.tag > b.tag) - Number(a.tag < b.tag)),
    };
  },
});
