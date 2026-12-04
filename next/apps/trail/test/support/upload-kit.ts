import { createHash } from 'node:crypto';
import type { Shadow, startShadow } from './start-shadow.ts';
import { useShadow } from './use-shadow.ts';

/** The person of every test upload and the id of its nth device. */
export const personId = '01900000-0000-7000-8000-000000000001';
export const deviceIdOf = (n: number) =>
  `01900000-0000-7000-8000-0000000000${n.toString(16).padStart(2, '0')}`;
export const sha256Of = (text: string) => createHash('sha256').update(text).digest('hex');

/** The answer text of an upload with no preset to deliver. */
export const okAnswer = '{"result":"ok"}';

/** A GeoJSON feature of an Overland upload, at a made-up place unless told. */
export const feature = (
  timestamp: string,
  properties: Record<string, unknown> = {},
  coordinates = [10.5, 20.5],
) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates },
  properties: { timestamp, ...properties },
});

export const upload = (...records: unknown[]) => JSON.stringify({ locations: records });

/** Two positions and one record that is none. */
export const smallUpload = upload(
  feature('2026-11-30T11:00:00Z', { speed: 1 }),
  feature('2026-11-30T11:00:01Z'),
  { properties: { timestamp: 'broken' } },
);

/** Takes in one upload through `tracks.ingest`, as the operator: for device 1 of the test person unless told. */
export const ingest = (
  current: Shadow,
  payload: string,
  where: { receivedAt?: string; deviceId?: string; personId?: string } = {},
) =>
  current.operator.invoke('tracks.ingest', {
    personId: (where.personId ?? personId) as never,
    deviceId: (where.deviceId ?? deviceIdOf(1)) as never,
    payload,
    receivedAt: Temporal.Instant.from(where.receivedAt ?? '2026-11-30T12:00:00.000Z'),
  });

/** The shadow of a test: `started` as it is, `seeded` with the person and, as device 1, an Overland device of theirs. */
export function useSeededShadow() {
  const started = useShadow();
  const seeded = async (
    device: { app?: string; pendingPreset?: string } = {},
    options?: Parameters<typeof startShadow>[0],
  ) => {
    const current = await started(options);
    await current.operator.invoke('people.importPerson', {
      personId: personId as never,
      timeZone: 'UTC',
    });
    await current.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(1) as never,
      personId: personId as never,
      app: (device.app ?? 'overland') as never,
      ...(device.pendingPreset === undefined
        ? {}
        : { pendingPreset: device.pendingPreset as never }),
    });
    return current;
  };
  return { started, seeded };
}
