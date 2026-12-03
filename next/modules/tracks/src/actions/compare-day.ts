import { defineQuery, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { tracksBase } from '../base.ts';
import { digestOf } from '../lib/digest-of.ts';
import { readDay } from '../lib/read-day.ts';

/** The count and the digest of one kind's records of the day. */
const cell = shape({ n: field.integer(), sha: field.string() });
const kinds = shape({
  positions: field.json(cell),
  visits: field.json(cell),
  trips: field.json(cell),
  events: field.json(cell),
});
const noRecords = { positions: [], visits: [], trips: [], events: [] };

/**
 * What the comparer reads of one device and UTC day (run by an operator, through the ops program
 * only): whether the device is live, removed (hidden, rows waiting for the purge) or unknown; per
 * kind the count and the digest of the visible records (`readDay`, the canonical texts of the note);
 * and `ahead`: whether anything that could change the day was written at or after `since`, the
 * run's snapshot in whole milliseconds (a loaded hour row, a range deletion of the device, its
 * removal, its person's erasure request). Counts and digests only: no id, time or value is echoed.
 */
export const compareDay = defineQuery(tracksBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    day: field.date(),
    since: field.instant(),
  }),
  output: shape({
    state: field.enum(['live', 'removed', 'unknown']),
    ahead: field.boolean(),
    kinds: field.json(kinds),
  }),
  principal: 'operator',
  *read(input, ctx) {
    const { deviceId, day, since } = input;
    const [device, removal] = yield* ctx.all([
      ctx.load.devices.device.byId(deviceId),
      ctx.load.tracks.deviceRemoval.byId(deviceId as string as Id<'tracks.deviceRemoval'>),
    ]);
    const request =
      device === undefined
        ? undefined
        : yield* ctx.load.tracks.erasureRequest.byId(
            device.personId as string as Id<'tracks.erasureRequest'>,
          );
    const read =
      device === undefined
        ? { records: noRecords, touchedAt: undefined }
        : yield* readDay(ctx, deviceId, day);
    const { records } = read;
    const times = [
      read.touchedAt,
      removal?.createdAt,
      removal?.updatedAt,
      request?.createdAt,
      request?.updatedAt,
    ];
    return {
      state:
        device !== undefined
          ? ('live' as const)
          : removal !== undefined
            ? ('removed' as const)
            : ('unknown' as const),
      ahead: times.some(
        (time) => time !== undefined && time.epochMilliseconds >= since.epochMilliseconds,
      ),
      kinds: {
        positions: digestOf('positions', records.positions),
        visits: digestOf('visits', records.visits),
        trips: digestOf('trips', records.trips),
        events: digestOf('events', records.events),
      },
    };
  },
});
