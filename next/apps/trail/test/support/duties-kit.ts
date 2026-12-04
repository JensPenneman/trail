import type { Clock } from '@keelwerk/core';
import { erasure, retention } from '@keelwerk/events';
import { createLocalClient, pinnedLiveTimers, testOperator } from '@keelwerk/testing';
import { hourText } from '@trail-next/module-tracks/hour-text';
import { expect } from 'vitest';
import { tracksDuties } from '../../duties/tracks-duties.ts';
import { deleteDeviceWire, deleteRangeWire, erasePersonWire } from './deletion-message.ts';
import { bodyOf } from './sign-message.ts';
import { clockStart, key, type Shadow, type startShadow } from './start-shadow.ts';
import { tenantDomain } from './tenant-domain.ts';
import { feature, upload } from './upload-kit.ts';
import { deviceIdOf, personId, uploadWire } from './upload-message.ts';
import { useShadow } from './use-shadow.ts';

const at = (time: string) => `2026-11-30T${time}.000Z`;
const importedHour = '2026-11-30T09';
/** A position of the seed, in that hour (all made up). */
const importedPosition = {
  recordedAt: '2026-11-30T09:15:00.000Z',
  lat: 12.5,
  lon: 22.5,
  altitude: null,
  speed: null,
  course: null,
  horizontalAccuracy: null,
  verticalAccuracy: null,
  speedAccuracy: null,
  courseAccuracy: null,
  motion: [],
  batteryLevel: null,
  batteryState: null,
  wifi: null,
  extra: null,
};

/**
 * A shadow whose time a test moves: the erasure worker (which a test drives by hand), the duties
 * worker and the waits of both on pinned timers. `tick` moves the clock, fires the waits that are
 * due and answers when the pass they started has ended; `erase` lets the erasure the pass asked for
 * run to its end.
 */
export function useDutiesShadow() {
  const started = useShadow();
  return async (options: Parameters<typeof startShadow>[0] = {}) => {
    let now = clockStart;
    const clock: Clock = { now: () => now };
    const timers = pinnedLiveTimers(clock);
    const erasing = erasure({ pollMs: 3_600_000 });
    const duties = tracksDuties();
    const retaining = retention();
    const current = await started({
      ...options,
      eventWorkers: [erasing, duties, retaining],
      time: { clock, timers },
    });
    return {
      ...current,
      duties,
      erasing,
      retaining,
      clock,
      timers,
      advance: (minutes: number) => {
        now = now.add({ minutes });
      },
      tick: async (minutes = 10) => {
        now = now.add({ minutes });
        await timers.fire();
        await duties.settled();
      },
      erase: async () => {
        await current.runtime.drainJobs();
        return erasing.pass();
      },
    };
  };
}

/** The person with two devices and one hour of device 1 imported (mark 0), then the shadow seeded: the order the proof and the import keep. */
export async function seedWithImportedHour(current: Awaited<ReturnType<typeof startShadow>>) {
  const { invoke } = current.operator;
  await invoke('people.importPerson', { personId: personId as never, timeZone: 'UTC' });
  for (const n of [1, 2]) {
    await invoke('devices.importDevice', {
      deviceId: deviceIdOf(n) as never,
      personId: personId as never,
      app: 'overland' as never,
    });
  }
  await invoke('tracks.importHours', {
    personId: personId as never,
    deviceId: deviceIdOf(1) as never,
    hours: JSON.stringify([
      {
        hour: importedHour,
        content: hourText({ positions: [importedPosition], visits: [], trips: [], events: [] }),
      },
    ]),
  });
  await current.markSeeded();
}

/** A second person with a device, outside every deletion `recordDeletions` makes. */
export const bystander = '01900000-0000-7000-8000-000000000002';

/** The bystander, and what production then records: an upload of device 1 (hours 10 and 11), the deletion of the seeded hour (09), of device 1, of the first person; and of the bystander's hour 20. */
export async function recordDeletions(current: Shadow) {
  const { invoke } = current.operator;
  await invoke('people.importPerson', { personId: bystander as never, timeZone: 'UTC' });
  await invoke('devices.importDevice', {
    deviceId: deviceIdOf(3) as never,
    personId: bystander as never,
    app: 'overland' as never,
  });
  const post = (wire: Parameters<typeof bodyOf>[1]) => current.post(bodyOf(key, wire));
  await post({
    ...uploadWire(1, {
      payload: upload(feature(at('20:05:00')), feature(at('21:05:00'))),
      deviceId: deviceIdOf(3),
    }),
    personId: bystander,
  });
  await post(uploadWire(2, { payload: upload(feature(at('10:05:00')), feature(at('11:05:00'))) }));
  await post(deleteRangeWire(3, at('09:00:00'), at('10:00:00')));
  await post(deleteDeviceWire(4));
  await post(erasePersonWire(5));
  await post({
    ...deleteRangeWire(6, at('20:00:00'), at('21:00:00'), deviceIdOf(3)),
    personId: bystander,
  });
}

/** The second tenant, `beta`: a seeded person with a device whose deletion production recorded. Answers beta's client. */
export async function recordBetaDeletion(current: Shadow) {
  const beta = createLocalClient(current.runtime, { principal: testOperator(), tenant: 'beta' });
  await beta.invoke('people.importPerson', { personId: personId as never, timeZone: 'UTC' });
  await beta.invoke('devices.importDevice', {
    deviceId: deviceIdOf(1) as never,
    personId: personId as never,
    app: 'overland' as never,
  });
  await beta.invoke('tracks.markSeeded', {
    snapshotAt: Temporal.Instant.from('2026-11-30T11:00:00Z'),
  });
  const answer = await current.runtime.fetch(
    new Request('http://shadow.test/_mirror/v1/apply', {
      method: 'POST',
      headers: { 'x-tenant': current.runtime.tenants.beta.id, 'content-type': 'application/json' },
      body: bodyOf(key, deleteDeviceWire(1)),
    }),
  );
  expect(answer.status).toBe(200);
  return beta;
}

/** The environment of the ops program: the domain of the tenant `acme`. */
export const tenantEnv = () => Object.fromEntries([['TRAIL_TENANT_DOMAIN', tenantDomain]]);

/** The counts of the tenant and what the duties still owe, as numbers only. */
export async function counts(current: Shadow) {
  const status = (await current.operator.invoke('tracks.seedStatus', {})) as Record<
    string,
    unknown
  >;
  const owed = (await current.operator.invoke('tracks.mirrorDuties', {})) as Record<
    string,
    unknown
  >;
  const numbers = (row: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(row).filter(([, value]) => typeof value === 'number'));
  return { ...numbers(status), ...numbers(owed) };
}
