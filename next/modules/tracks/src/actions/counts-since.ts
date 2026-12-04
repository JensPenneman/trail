import { defineQuery, errors, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { personOf } from '@trail-next/module-devices/person-of';
import { tracksBase } from '../base.ts';
import type { HourContent } from '../lib/hour-content.ts';
import { hourKeyOf } from '../lib/hour-key-of.ts';
import { keyTimeOf } from '../lib/key-time-of.ts';

/** The most devices, and the most instants, one call takes. */
const mostDevices = 200;
const mostInstants = 4;
/** The most hour rows read per device: a day starts at most 25 hours ago (a day that gains an hour) and the hour of now. */
const mostHours = 26;

const answer = shape({ deviceId: field.string(), counts: field.list(field.integer()) });

/**
 * How many points each of the signed-in person's devices recorded since each of the instants asked
 * (up to now), counted in the hour rows of the span: at most 26 rows per device, none for a device
 * that has no row yet. An hour that lies wholly in a count is counted by its `positions`; only an
 * hour that an instant (or now) cuts is read position by position (an hour row from before
 * `positions` existed too). A device that is not the person's is left out of the answer.
 */
export const countsSince = defineQuery(tracksBase, {
  input: shape({
    deviceIds: field.list(field.ref(devices, 'device')),
    since: field.list(field.instant()),
  }),
  output: shape({ devices: field.list(field.json(answer)) }),
  principal: 'user',
  *read(input, ctx) {
    if (input.deviceIds.length > mostDevices || input.since.length > mostInstants) {
      throw errors.validation('Too many devices or instants.');
    }
    const person = yield* personOf(ctx, ctx.principal.subject);
    if (person === undefined || input.deviceIds.length === 0 || input.since.length === 0) {
      return { devices: [] };
    }
    const now = ctx.clock.now();
    const earliest = input.since.reduce((a, b) => (Temporal.Instant.compare(a, b) <= 0 ? a : b));
    const keys: string[] = [];
    for (
      let hour = earliest
        .toZonedDateTimeISO('UTC')
        .round({ smallestUnit: 'hour', roundingMode: 'floor' });
      Temporal.Instant.compare(hour.toInstant(), now) <= 0;
      hour = hour.add({ hours: 1 })
    ) {
      keys.push(hourKeyOf(hour));
    }
    if (keys.length > mostHours) throw errors.validation('The span is longer than a day.');
    const owned = yield* ctx.load.devices.device.many({
      where: { id: { in: [...input.deviceIds] }, personId: person.id },
      limit: mostDevices,
    });
    const until = now.epochMilliseconds;
    const starts = input.since.map((at) => at.epochMilliseconds);
    const answers: { deviceId: string; counts: number[] }[] = [];
    for (const { id } of owned) {
      const rows = yield* ctx.load.tracks.trackHour.many({
        where: { deviceId: id as Id<'devices.device'>, hour: { in: keys } },
        limit: mostHours,
      });
      const counts = starts.map(() => 0);
      for (const row of rows) {
        const hourStart = Date.parse(`${row.hour}:00:00.000Z`);
        const hourEnd = hourStart + 3_600_000;
        let times: number[] | undefined;
        starts.forEach((start, index) => {
          if (start >= hourEnd || until < hourStart) return;
          if (start <= hourStart && until >= hourEnd - 1 && row.positions !== undefined) {
            counts[index] = (counts[index] ?? 0) + row.positions;
            return;
          }
          times ??= (JSON.parse(row.content) as HourContent).positions.map((position) =>
            Date.parse(keyTimeOf(position)),
          );
          counts[index] =
            (counts[index] ?? 0) + times.filter((at) => at >= start && at <= until).length;
        });
      }
      answers.push({ deviceId: id, counts });
    }
    return { devices: answers };
  },
});
