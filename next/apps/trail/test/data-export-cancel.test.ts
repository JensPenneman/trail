import { describe, expect, test } from 'vitest';
import { exportRoute } from '../../../modules/web/src/executors/export-route.ts';

const range = '2026-12-01T00:00:00Z';

describe('a cancelled download', () => {
  test('reads no page after the client has gone', async () => {
    const pages: string[] = [];
    const point = {
      recordedAt: '2026-12-01T00:00:10.000Z',
      lat: 20,
      lon: 10,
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
    const nextAfter = ['2026-12-02T00:00:00.000Z', '2026-12-03T00:00:00.000Z', undefined];
    const call = {
      request: new Request(
        `https://trail.test/api/export?from=${range}&to=2026-12-02T00:00:00Z&format=csv`,
      ),
      ctx: {
        carrier: {},
        session: { principal: { kind: 'user', via: 'auth.session', subject: 'ada' } },
      },
      invoke: async (action: string, input: { after?: unknown }) => {
        if (action === 'devices.listDevices') {
          return {
            timeZone: 'Europe/Brussels',
            devices: [
              {
                id: '01900000-0000-7000-8000-0000000000a1',
                name: 'Phone',
                deviceKey: 'key-1',
              },
            ],
          };
        }
        if (action === 'tracks.rawVisits') return { visits: '[]' };
        if (action === 'tracks.rawTrips') return { trips: '[]' };
        if (input.after === undefined) {
          return { spanFrom: '2026-12-01T00:00:00.000Z', spanTo: '2026-12-04T00:00:00.000Z' };
        }
        pages.push(String(input.after));
        return {
          items: JSON.stringify([point]),
          ...(nextAfter[pages.length - 1] === undefined
            ? {}
            : { nextAfter: nextAfter[pages.length - 1] }),
        };
      },
    } as unknown as Parameters<typeof exportRoute>[0];

    const response = await exportRoute(call);
    const reader = response.body?.getReader();
    if (reader === undefined) throw new Error('the download has no body');
    const head = await reader.read();
    expect(new TextDecoder().decode(head.value)).toContain('device_id,device_name');
    // The head chunk is the only read so far: no page is read ahead of the client's read.
    expect(pages.length).toBe(0);
    await reader.cancel();
    expect(pages.length).toBe(0);
  });
});
