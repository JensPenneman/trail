import type { DecideContext, Draft, EffectDraft, Gen, Id } from '@keelwerk/core';
import type { ProcessingBase } from '../base.ts';
import { armPass } from './arm-pass.ts';
import type { dirtyKinds } from './dirty-kinds.ts';
import { randomRowId } from './random-row-id.ts';

const liveMargin = { minutes: 30 };

/**
 * A dirty range for a device and the timer that runs its pass, in the unit of the caller (an upload
 * writes it in its own unit, so no range is lost between the upload and the queueing). A live range
 * is widened by half an hour on each side. A device that is not there gets none.
 */
export function* noteRange(
  ctx: DecideContext<ProcessingBase>,
  deviceId: Id<'devices.device'>,
  kind: (typeof dirtyKinds)[number],
  from: Temporal.Instant,
  to: Temporal.Instant,
): Gen<{ events: Draft[]; effects: EffectDraft[] }> {
  const [device, state, oldest] = yield* ctx.all([
    ctx.load.devices.device.byId(deviceId),
    ctx.load.processing.processingState.byId(
      deviceId as string as Id<'processing.processingState'>,
    ),
    ctx.load.processing.dirtyRange.many({
      where: { deviceId },
      sort: [{ field: 'createdAt', direction: 'asc' }],
      limit: 1,
    }),
  ]);
  if (device === undefined) return { events: [], effects: [] };
  const margin = kind === 'live' ? liveMargin : { milliseconds: 0 };
  return {
    events: [
      ctx.write.processing.dirtyRange.create({
        id: yield* randomRowId<'processing.dirtyRange'>(ctx),
        personId: device.personId,
        deviceId,
        kind,
        rangeFrom: from.subtract(margin),
        rangeTo: to.add(margin),
      }),
    ],
    effects: [armPass(deviceId, ctx.clock.now(), state?.lastPassAt, oldest[0]?.createdAt)],
  };
}
