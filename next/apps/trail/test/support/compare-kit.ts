import { hourText } from '@trail-next/module-tracks/hour-text';
import type { Shadow } from './start-shadow.ts';
import { deviceIdOf, personId } from './upload-message.ts';

type Records = Record<string, unknown>[];
export type Lists = Partial<Record<'positions' | 'visits' | 'trips' | 'events', Records>>;

/** A position as the seed stores one (made up: a place that exists nowhere in the data). */
export const position = (recordedAt: string, lat = 10.5) => ({
  recordedAt,
  lat,
  lon: 20.25,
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
});

export const visit = (recordedAt: string) => ({
  recordedAt,
  arrivedAt: null,
  departedAt: null,
  lat: 10.5,
  lon: 20.25,
  horizontalAccuracy: null,
  extra: null,
});

export const trip = (startedAt: string) => ({
  startedAt,
  endedAt: startedAt,
  mode: 'walking',
  distanceM: null,
  durationS: null,
  steps: null,
  stoppedAutomatically: false,
  startLocation: null,
  endLocation: null,
  extra: null,
});

export const event = (recordedAt: string, action = 'app_resume') => ({
  recordedAt,
  action,
  lat: null,
  lon: null,
  extra: null,
});

/**
 * The person with the devices of `hours` (device 1, 2, ...; Overland) and the hours they hold
 * (`2026-11-30T10` to its lists), imported as the seed does, and the seed marked.
 */
export async function seedHours(
  shadow: Shadow,
  hours: Record<number, Record<string, Lists>>,
  seeded = true,
) {
  const { invoke } = shadow.operator;
  await invoke('people.importPerson', { personId: personId as never, timeZone: 'UTC' });
  for (const [number, device] of Object.entries(hours)) {
    const deviceId = deviceIdOf(Number(number)) as never;
    await invoke('devices.importDevice', {
      deviceId,
      personId: personId as never,
      app: 'overland' as never,
    });
    for (const [hour, lists] of Object.entries(device)) {
      await invoke('tracks.importHours', {
        personId: personId as never,
        deviceId,
        hours: JSON.stringify([
          {
            hour,
            content: hourText({ positions: [], visits: [], trips: [], events: [], ...lists }),
          },
        ]),
      });
    }
  }
  if (seeded) await shadow.markSeeded();
}

/** What the comparer asks of the shadow for one device and day. */
export const compareDay = async (
  shadow: Shadow,
  number: number,
  day: string,
  since = '2026-11-30T12:02:00.001Z',
) =>
  (await shadow.operator.invoke('tracks.compareDay', {
    deviceId: deviceIdOf(number) as never,
    day: Temporal.PlainDate.from(day),
    since: Temporal.Instant.from(since),
  })) as {
    state: string;
    ahead: boolean;
    kinds: Record<string, { n: number; sha: string }>;
  };
