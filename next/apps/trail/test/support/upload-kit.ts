import { deviceIdOf, personId } from './upload-message.ts';
import { useShadow } from './use-shadow.ts';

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

/** The shadow of a test: `started` as it is, `seeded` with the person, as device 1 an Overland device of theirs, and the seed marked. */
export function useSeededShadow() {
  const started = useShadow();
  const seeded = async (
    device: { app?: string; pendingPreset?: string } = {},
    options?: Parameters<typeof started>[0],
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
    await current.markSeeded();
    return current;
  };
  return { started, seeded };
}
