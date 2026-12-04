import { defineQuery, errors, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { tracksBase } from '../base.ts';
import { eventsInRange } from '../lib/events-in-range.ts';
import { mostEventMilliseconds } from '../lib/most-event-milliseconds.ts';
import { numberOrNull } from '../lib/number-or-null.ts';
import { ownDeviceId } from '../lib/own-device-id.ts';

/**
 * The trips (the phone's Start and Stop records) of one of the signed-in person's devices that
 * overlap `[from, to)`, a trip that ends at `from` included, in order of start. `trips` is JSON
 * text of the contract's trips without the device.
 */
export const rawTrips = defineQuery(tracksBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    from: field.instant(),
    to: field.instant(),
  }),
  output: shape({ trips: field.text() }),
  principal: 'user',
  *read(input, ctx) {
    const [from, to] = [input.from.epochMilliseconds, input.to.epochMilliseconds];
    if (to <= from || to - from > mostEventMilliseconds) {
      throw errors.validation('The range is empty or longer than 400 days.');
    }
    const deviceId = yield* ownDeviceId(
      ctx,
      ctx.principal.subject,
      input.deviceId as Id<'devices.device'>,
    );
    const trips = (yield* eventsInRange(ctx, deviceId, input, 'trips'))
      .filter(
        (trip) =>
          Date.parse(String(trip.startedAt)) < to && Date.parse(String(trip.endedAt)) >= from,
      )
      .map((trip) => ({
        startedAt: String(trip.startedAt),
        endedAt: String(trip.endedAt),
        mode: String(trip.mode),
        distanceM: numberOrNull(trip.distanceM) ?? 0,
        durationS: numberOrNull(trip.durationS) ?? 0,
        steps: numberOrNull(trip.steps),
        stoppedAutomatically: trip.stoppedAutomatically === true,
      }))
      .sort((a, b) => Number(a.startedAt > b.startedAt) - Number(a.startedAt < b.startedAt));
    return { trips: JSON.stringify(trips) };
  },
});
