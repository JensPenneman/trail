import { defineQuery, errors, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { processingBase } from '../base.ts';
import { badCursor } from '../errors/bad-cursor.ts';
import { decodeCursor } from '../lib/decode-cursor.ts';
import { encodeCursor } from '../lib/encode-cursor.ts';
import { ownDevices } from '../lib/own-devices.ts';
import { segmentView } from '../lib/segment-view.ts';
import { serveSegments } from '../lib/serve-segments.ts';
import { stayReach } from '../lib/stay-reach.ts';
import { storedBetween } from '../lib/stored-between.ts';
import { waitingIn } from '../lib/waiting-in.ts';

const mostDevices = 50;
const mostMilliseconds = 93 * 86_400_000;

/**
 * The timeline of the signed-in person's devices: the stops and moves that overlap `[from, to)`,
 * oldest first, a page at a time (keyset on start and device), a stay one stop however many passes
 * worked it out. `items` is JSON text of the segments; `pending` says whether points of the range
 * still wait to be processed. A device that is not the person's makes the whole call not found.
 */
export const timeline = defineQuery(processingBase, {
  input: shape({
    deviceIds: field.list(field.ref(devices, 'device')),
    from: field.instant(),
    to: field.instant(),
    cursor: field.string({ maxLength: 200 }).optional(),
    limit: field.integer({ min: 1, max: 1000 }),
  }),
  output: shape({
    items: field.text(),
    nextCursor: field.string().optional(),
    pending: field.boolean(),
  }),
  errors: [badCursor],
  principal: 'user',
  *read(input, ctx) {
    const [fromMs, toMs] = [input.from.epochMilliseconds, input.to.epochMilliseconds];
    if (toMs <= fromMs || toMs - fromMs > mostMilliseconds || input.deviceIds.length > mostDevices)
      throw errors.validation('The range is empty or longer than 93 days.');
    const cursor = input.cursor === undefined ? undefined : decodeCursor(input.cursor);
    const ids = input.deviceIds as Id<'devices.device'>[];
    yield* ownDevices(ctx, ctx.principal.subject, ids);
    const [from, to] = [fromMs / 1000, toMs / 1000];
    const found: { startT: number; deviceId: string; segment: ReturnType<typeof segmentView> }[] =
      [];
    for (const deviceId of new Set(ids)) {
      const stored = yield* storedBetween(ctx, deviceId, from - stayReach, to + stayReach);
      for (const segment of serveSegments(stored))
        if (segment.startT < to && segment.endT > from)
          found.push({ startT: segment.startT, deviceId, segment: segmentView(segment, deviceId) });
    }
    found.sort((a, b) => a.startT - b.startT || (a.deviceId < b.deviceId ? -1 : 1));
    const after =
      cursor === undefined
        ? found
        : found.filter(
            (one) =>
              one.startT > cursor.startT ||
              (one.startT === cursor.startT && one.deviceId > cursor.deviceId),
          );
    const page = after.slice(0, input.limit);
    const last = page.at(-1);
    return {
      items: JSON.stringify(page.map((one) => one.segment)),
      ...(after.length > input.limit && last !== undefined
        ? { nextCursor: encodeCursor(last.startT, last.deviceId) }
        : {}),
      pending: yield* waitingIn(ctx, ids, from, to),
    };
  },
});
