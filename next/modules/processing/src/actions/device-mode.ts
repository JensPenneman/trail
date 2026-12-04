import { defineQuery, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { processingBase } from '../base.ts';
import { modeOf } from '../lib/mode-of.ts';
import { openToggle } from '../lib/open-toggle.ts';
import { ownDevice } from '../lib/own-device.ts';
import { serveSegments } from '../lib/serve-segments.ts';
import { stayReach } from '../lib/stay-reach.ts';
import { storedBetween } from '../lib/stored-between.ts';

/** A device whose last segment ended within this long ago is doing it now (production's live window). */
const recentS = 15 * 60;

/**
 * What a device of the signed-in person is doing now (docs/architecture.md §17.5): the quick toggle
 * in force, if any, and the current mode, the toggle's or that of the latest segment while it is
 * recent (a stop counts as stationary). `mode` is JSON text of the contract's `DeviceMode`.
 */
export const deviceMode = defineQuery(processingBase, {
  input: shape({ deviceId: field.ref(devices, 'device') }),
  output: shape({ mode: field.text() }),
  principal: 'user',
  *read(input, ctx) {
    const device = yield* ownDevice(
      ctx,
      ctx.principal.subject,
      input.deviceId as Id<'devices.device'>,
    );
    const now = ctx.clock.now().epochMilliseconds / 1000;
    const served = serveSegments(yield* storedBetween(ctx, device.id, now - stayReach, now));
    const toggle = yield* openToggle(ctx, device.id, now, served);
    const latest = served.at(-1);
    const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
    if (toggle !== undefined) {
      const from = toggle.fromAt.epochMilliseconds / 1000;
      return {
        mode: JSON.stringify({
          override: {
            id: toggle.id,
            deviceId: device.id,
            kind: 'toggle',
            mode: toggle.mode,
            from: iso(from),
            until:
              toggle.toAt === undefined || toggle.toAt === null ? null : toggle.toAt.toString(),
            source: toggle.source,
            createdAt: toggle.madeAt.toString(),
          },
          current: {
            mode: toggle.mode,
            setByUser: true,
            since: iso(from),
            segmentId: latest?.kind === 'move' && latest.endT >= from ? latest.id : null,
          },
        }),
      };
    }
    const recent = latest !== undefined && latest.endT >= now - recentS;
    return {
      mode: JSON.stringify({
        override: null,
        current: recent
          ? {
              mode: latest.kind === 'stop' ? 'stationary' : (modeOf(latest).mode ?? 'unknown'),
              setByUser: modeOf(latest).modeUser !== null,
              since: iso(latest.startT),
              segmentId: latest.id,
            }
          : null,
      }),
    };
  },
});
