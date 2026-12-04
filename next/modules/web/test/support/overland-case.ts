import { deviceResponseSchema } from '@trail/contracts/device';
import { afterEach } from 'vitest';
import { make } from './device-kit.ts';
import { feature } from './phone-kit.ts';
import { ada, startDevices } from './start-devices.ts';

/** The API of the case that runs: stopped after each test. */
let current: Awaited<ReturnType<typeof startDevices>> | undefined;
afterEach(async () => {
  await current?.runtime.stop();
  current = undefined;
});
export const started = async () => {
  current = await startDevices();
  return current;
};
/** A device of Ada with the token its credentials show once. */
export const withPhone = async (name = 'iPhone') => {
  const api = await started();
  const { device, credentials } = await make(api, ada, { name });
  return { api, id: device.id, token: credentials.accessToken };
};
export const okAnswer = '{"result":"ok"}';
export const deviceOf = async (api: Awaited<ReturnType<typeof startDevices>>, id: string) =>
  deviceResponseSchema.parse(
    await (await api.send('GET', `/api/devices/${id}`, { as: ada })).json(),
  ).device;

/** A batch as the app sends it: points, a visit, a trip, an event, the position it is at and the trip it is on. */
export const batch = {
  locations: [
    feature('2026-12-04T11:00:00Z', { speed: 1, batteryLevel: 0.8, batteryState: 'charging' }),
    feature('2026-12-04T11:00:30Z', { speed: 2, motion: ['walking'], batteryLevel: 0.79 }),
    {
      ...feature('2026-12-04T11:01:00Z', { action: 'visit', arrivalDate: '2026-12-04T10:00:00Z' }),
    },
    feature('2026-12-04T11:02:00Z', { type: 'trip', start: '2026-12-04T10:30:00Z' }),
    feature('2026-12-04T11:03:00Z', { action: 'visited_area' }),
    { properties: { timestamp: 'broken' } },
  ],
  current: feature(
    '2026-12-04T11:30:00Z',
    {
      horizontalAccuracy: 6,
      speed: 4.9,
      course: 251,
      altitude: 12,
      motion: ['cycling'],
      batteryLevel: 0.77,
      batteryState: 'unplugged',
    },
    [10.7, 20.7],
  ),
  trip: { mode: 'bicycle', start: '2026-12-04T10:30:12Z', distance: 14_120.6 },
};
