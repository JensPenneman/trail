import { defineCommand, field, type Id, invoke, shape, system } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { processingBase } from '../base.ts';

const hoursPerPage = 24;
const othersPerPage = 100;
const epoch = Temporal.Instant.fromEpochMilliseconds(0);

/**
 * Removes one page of the rows of a device that was deleted: processed hours, segment days, dirty
 * ranges, mode corrections and the state. A row's values are overwritten before it is archived, so
 * that nothing sealed is left and its place is free (an archive keeps values). A full page enqueues
 * the next one; when no row is left the chain ends. A pass already queued for the device finds no
 * device and does nothing.
 */
export const removeDeviceRows = defineCommand(processingBase, {
  input: shape({ deviceId: field.ref(devices, 'device') }),
  execution: 'either',
  principal: 'system',
  internal: true,
  *decide(input, ctx) {
    const deviceId = input.deviceId as Id<'devices.device'>;
    const where = { deviceId };
    const { processedHour, segmentDay, dirtyRange, modeOverride, processingState } =
      ctx.load.processing;
    const [hours, days, dirty, overrides, state] = yield* ctx.all([
      processedHour.many({ where, limit: hoursPerPage }),
      segmentDay.many({ where, limit: othersPerPage }),
      dirtyRange.many({ where, limit: othersPerPage }),
      modeOverride.many({ where, limit: othersPerPage }),
      processingState.byId(deviceId as string as Id<'processing.processingState'>),
    ]);
    const writes = ctx.write.processing;
    const more =
      hours.length === hoursPerPage ||
      days.length === othersPerPage ||
      dirty.length === othersPerPage ||
      overrides.length === othersPerPage;
    return {
      events: [
        ...hours.flatMap((row) => [
          writes.processedHour.update(row, { hour: `x${row.id}`, content: '' }),
          writes.processedHour.archive(row),
        ]),
        ...days.flatMap((row) => [
          writes.segmentDay.update(row, { day: `x${row.id}`, content: '' }),
          writes.segmentDay.archive(row),
        ]),
        ...dirty.flatMap((row) => [
          writes.dirtyRange.update(row, { rangeFrom: epoch, rangeTo: epoch }),
          writes.dirtyRange.archive(row),
        ]),
        ...overrides.flatMap((row) => [
          writes.modeOverride.update(row, {
            month: `x${row.id}`,
            fromAt: epoch,
            toAt: null,
            madeAt: epoch,
            revokedAt: null,
          }),
          writes.modeOverride.archive(row),
        ]),
        ...(state === undefined
          ? []
          : [
              writes.processingState.update(state, { lastPassAt: epoch }),
              writes.processingState.archive(state),
            ]),
      ],
      effects: more
        ? [
            invoke(
              'processing.removeDeviceRows',
              { deviceId },
              { as: system('device deleted'), prefer: 'async' },
            ),
          ]
        : [],
    };
  },
});
