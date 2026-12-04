import { defineQuery, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { tracksBase } from '../base.ts';
import { contentOf } from '../lib/content-of.ts';
import { hourKeysBetween } from '../lib/hour-keys-between.ts';
import { isoOf } from '../lib/iso-of.ts';
import { readHours } from '../lib/read-hours.ts';

/**
 * One page of a device's stored positions, oldest first, as the hour rows hold them (run by an
 * operator, for the replay to the former app): those recorded at or after `since` and, when
 * `after` is given, after that time too (the `nextCursor` of the page before). `items` is the JSON
 * text of the stored records; `nextCursor` is the time of the last one when more follow. A device
 * that is not there has no positions. The hours read run to an hour past now (a phone's clock may
 * run ahead).
 */
export const positionsSince = defineQuery(tracksBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    since: field.instant(),
    after: field.string({ maxLength: 40 }).optional(),
    limit: field.integer({ min: 1, max: 5000 }),
  }),
  output: shape({ items: field.text(), nextCursor: field.string().optional() }),
  principal: 'operator',
  *read(input, ctx) {
    const deviceId = input.deviceId as Id<'devices.device'>;
    if ((yield* ctx.load.devices.device.byId(deviceId)) === undefined) return { items: '[]' };
    const afterMs = input.after === undefined ? Number.NEGATIVE_INFINITY : Date.parse(input.after);
    const sinceMs = input.since.epochMilliseconds;
    const start = Math.max(sinceMs, afterMs);
    const keys = hourKeysBetween(
      Temporal.Instant.fromEpochMilliseconds(Number.isFinite(start) ? start : sinceMs),
      ctx.clock.now().add({ hours: 1 }),
    );
    const found: Record<string, unknown>[] = [];
    yield* readHours(ctx, deviceId, keys, (row) => {
      for (const position of contentOf(row).positions) {
        const at = Date.parse(String(position.recordedAt));
        if (at >= sinceMs && at > afterMs) found.push(position);
      }
      return found.length > input.limit;
    });
    found.sort((a, b) => Date.parse(String(a.recordedAt)) - Date.parse(String(b.recordedAt)));
    const items = found.slice(0, input.limit);
    const last = items.at(-1);
    return {
      items: JSON.stringify(items),
      ...(found.length > input.limit && last !== undefined
        ? { nextCursor: isoOf(Date.parse(String(last.recordedAt))) }
        : {}),
    };
  },
});
