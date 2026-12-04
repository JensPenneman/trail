import { hourText } from '@trail-next/module-tracks/hour-text';
import type { startDevices } from './start-devices.ts';

type Api = Awaited<ReturnType<typeof startDevices>>;
type Records = Record<string, unknown>;

/** A stored position (made-up place), as an upload keeps it. */
export const position = (recordedAt: string, changes: Records = {}): Records => ({
  recordedAt,
  lat: 51.05,
  lon: 3.72,
  altitude: null,
  speed: null,
  course: null,
  horizontalAccuracy: 10,
  verticalAccuracy: null,
  speedAccuracy: null,
  courseAccuracy: null,
  motion: [],
  batteryLevel: null,
  batteryState: null,
  wifi: null,
  extra: null,
  ...changes,
});

/** A stored visit. */
export const visit = (recordedAt: string, changes: Records = {}): Records => ({
  recordedAt,
  arrivedAt: null,
  departedAt: null,
  lat: 51.05,
  lon: 3.72,
  horizontalAccuracy: 20,
  extra: null,
  ...changes,
});

/** A stored trip. */
export const trip = (startedAt: string, endedAt: string, changes: Records = {}): Records => ({
  startedAt,
  endedAt,
  mode: 'walk',
  distanceM: 120,
  durationS: 60,
  steps: null,
  stoppedAutomatically: false,
  startLocation: null,
  endLocation: null,
  extra: null,
  ...changes,
});

/** The records of a device by the UTC hour of their keys, imported as hour rows of the person. */
export async function importRecords(
  api: Api,
  person: string,
  deviceId: string,
  records: { positions?: Records[]; visits?: Records[]; trips?: Records[] },
) {
  const hours = new Map<string, { positions: Records[]; visits: Records[]; trips: Records[] }>();
  const put = (list: 'positions' | 'visits' | 'trips', record: Records, key: string) => {
    const hour = key.slice(0, 13);
    const group = hours.get(hour) ?? { positions: [], visits: [], trips: [] };
    group[list].push(record);
    hours.set(hour, group);
  };
  for (const one of records.positions ?? []) put('positions', one, String(one.recordedAt));
  for (const one of records.visits ?? []) put('visits', one, String(one.recordedAt));
  for (const one of records.trips ?? []) put('trips', one, String(one.startedAt));
  await api.operator.invoke('tracks.importHours', {
    personId: person as never,
    deviceId: deviceId as never,
    hours: JSON.stringify(
      [...hours].map(([hour, lists]) => ({
        hour,
        content: hourText({ ...lists, events: [] }),
        positions: lists.positions.length,
      })),
    ),
  });
}

/** The answer of a route as JSON. */
export const jsonOf = async (answer: Response) => (await answer.json()) as unknown;
