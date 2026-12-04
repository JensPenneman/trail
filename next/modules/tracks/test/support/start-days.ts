import { defineApp, type Scope } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import { createLocalClient, startTestRuntime, testOperator } from '@keelwerk/testing';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { hourText } from '../../src/lib/hour-text.ts';
import { tracks } from '../../src/module.generated.ts';

const app = defineApp({ id: 'days', modules: [auth, tracks, people, devices] as const });

/**
 * The runtime's time of every test here: it stands still until a test moves it (`runtime.advanceTo`),
 * so no timer of the app (the days' refresh is armed one to eleven seconds on) fires between two steps.
 */
const startOfTests = Temporal.Instant.from('2026-12-05T00:00:00Z');

export const ids = {
  personId: '0b7d9a4e-3c1f-4e5a-8a6b-2f1d3c4b5a69',
  deviceId: '7c2e1f0a-9b3d-4c6e-a1f2-5d4c3b2a1908',
};

/** One stored position at a made-up place: `east` metres east of an invented origin, as the hour rows keep it. */
export const stored = (recordedAt: string, east: number, accuracy: number | null = 10) => ({
  recordedAt,
  lat: 20,
  lon: 10 + east / 104_500,
  horizontalAccuracy: accuracy,
});

/** Hour rows of one position each for every hour from `start`, as the import writes them. */
export const hourRows = (start: string, count: number) =>
  Array.from({ length: count }, (_, index) => {
    const at = Temporal.Instant.from(start).add({ hours: index, minutes: 30 });
    return {
      hour: at.toString().slice(0, 13),
      content: hourText({
        positions: [stored(at.toString({ fractionalSecondDigits: 3 }), index * 50)],
        visits: [],
        trips: [],
        events: [],
      }),
      positions: 1,
    };
  });

/** The wire form of an upload of such positions (Overland's GeoJSON features). */
export const payloadOf = (positions: readonly ReturnType<typeof stored>[]) =>
  JSON.stringify({
    locations: positions.map((position) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [position.lon, position.lat] },
      properties: Object.fromEntries([
        ['timestamp', position.recordedAt],
        ['horizontal_accuracy', position.horizontalAccuracy],
      ]),
    })),
  });

/** A runtime with one tenant, one person and one device, the operator's calls and a reader of the rows of an entity. */
export async function startDays(
  stops: (() => Promise<void>)[],
  options: { timeZone?: string; served?: Parameters<typeof startTestRuntime>[0] } = {},
) {
  const runtime = await startTestRuntime(options.served ?? app, {
    adapter: 'pglite',
    clock: { now: () => startOfTests },
    operators: true,
    tenants: ['acme'],
    workers: true,
  });
  stops.push(() => runtime.stop());
  const operator = createLocalClient(runtime, { principal: testOperator(), tenant: 'acme' });
  const call = (action: string, input: object) => operator.invoke(action as never, input as never);
  await call('people.importPerson', {
    personId: ids.personId,
    timeZone: options.timeZone ?? 'Europe/Brussels',
  });
  await call('devices.importDevice', { ...ids, app: 'overland' });
  const scope: Scope = {
    level: 'tenant',
    backendId: runtime.backendId,
    tenantId: runtime.tenants.acme.id,
  };
  const rows = (
    ref: 'tracks.dayStat' | 'tracks.dayMark' | 'tracks.trackHour' | 'tracks.logEntry',
    includeArchived = false,
  ) => {
    const descriptor = runtime.app.registry.entities.get(ref)?.descriptor;
    if (descriptor === undefined) throw new Error(`the app has no ${ref}`);
    return runtime.sealed.unit(
      runtime.namespace,
      scope,
      async (unit) => (await unit.rows.find(descriptor, { includeArchived })).rows,
      { readOnly: true },
    );
  };
  /** An upload of positions, as the phone's route hands it over, received at `at`. */
  const upload = (positions: readonly ReturnType<typeof stored>[], at: string) =>
    call('tracks.ingest', { ...ids, payload: payloadOf(positions), receivedAt: at });
  /** The statistics rows as plain facts, oldest day first. */
  const days = async () =>
    (await rows('tracks.dayStat'))
      .map((row) => ({
        date: String(row.date),
        points: Number(row.points),
        distanceMeters: Number(row.distanceMeters),
        firstAt: String(row.firstAt),
        lastAt: String(row.lastAt),
      }))
      .sort((a, b) => Number(a.date > b.date) - Number(a.date < b.date));
  return { runtime, call, rows, upload, days };
}
