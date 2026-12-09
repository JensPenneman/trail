import { randomBytes } from 'node:crypto';
import { postgresAdapter } from '@keelwerk/adapter-postgres';
import { expect, inject, test } from 'vitest';
import { ada, goodPassword } from '../support/start-deployed.ts';
import { startShadow } from '../support/start-shadow.ts';
import { feature } from '../support/upload-kit.ts';
import { createDatabase } from './budget.ts';

const server = inject('postgres');
const origin = 'http://shadow.test';

test('a delete of a range and three uploads into the same hour at once, on PostgreSQL: the records outside the range stay, the device total counts what is left', async () => {
  const name = `rangedel${randomBytes(4).toString('hex')}`;
  await createDatabase(server.containerId, name);
  const url = (role: string, password: string) =>
    `postgres://${role}:${password}@127.0.0.1:${server.port}/${name}`;
  const shadow = await startShadow({
    external: {
      factory: postgresAdapter({ ownerUrl: url('trail_owner', server.passwords.owner) }),
      url: url('trail_app', server.passwords.app),
    },
  });
  try {
    const operator = (action: string, input: unknown) =>
      shadow.operator.invoke(action as never, input as never);
    await operator('people.importPerson', {
      personId: ada.personId,
      email: ada.email,
      timeZone: ada.timeZone,
      isAdmin: true,
      joinedAt: Temporal.Instant.from('2026-01-01T10:00:00Z'),
    });
    await operator('auth.signUp', { identifier: ada.email, password: goodPassword });
    const login = (await operator('auth.login', {
      identifier: ada.email,
      password: goodPassword,
    })) as { sessionToken: string };
    const cookie = `__Host-keelwerk_session=${login.sessionToken}`;
    const made = JSON.parse(
      await (
        await shadow.send('/api/devices', {
          method: 'POST',
          body: JSON.stringify({ name: 'phone', source: 'overland' }),
          headers: { origin, 'sec-fetch-site': 'same-origin', cookie },
        })
      ).text(),
    ) as { device: { id: string }; credentials: { accessToken: string } };
    const deviceId = made.device.id;
    const upload = (...times: string[]) =>
      shadow.send('/api/overland', {
        method: 'POST',
        body: JSON.stringify({ locations: times.map((time) => feature(time, { speed: 1 })) }),
        headers: { authorization: `Bearer ${made.credentials.accessToken}` },
      });

    // one hour (11:00 UTC on 30 November) with four positions
    const hour = '2026-11-30T11';
    expect(
      (await upload(`${hour}:10:00Z`, `${hour}:20:00Z`, `${hour}:40:00Z`, `${hour}:50:00Z`)).status,
    ).toBe(200);

    // the delete of [:15, :45) and the three uploads start together; their order is not fixed
    const [deleted, ...uploaded] = await Promise.all([
      shadow.send('/api/locations/delete', {
        method: 'POST',
        body: JSON.stringify({
          deviceId,
          from: `${hour}:15:00.000Z`,
          to: `${hour}:45:00.000Z`,
        }),
        headers: { origin, 'sec-fetch-site': 'same-origin', cookie },
      }),
      upload(`${hour}:05:00Z`),
      upload(`${hour}:55:00Z`),
      upload(`${hour}:58:00Z`),
    ]);
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ deleted: 2 });
    expect(uploaded.map((answer) => answer.status)).toEqual([200, 200, 200]);

    const positions = (await shadow.rows('tracks.trackHour', false))
      .filter((row) => row.deviceId === deviceId)
      .flatMap(
        (row) =>
          (JSON.parse(String(row.content)) as { positions: { recordedAt: string }[] }).positions,
      )
      .map((position) => position.recordedAt.slice(14, 19))
      .sort();
    expect(positions).toEqual(['05:00', '10:00', '50:00', '55:00', '58:00'].sort());
    const device = (await shadow.rows('devices.device', false)).find((row) => row.id === deviceId);
    expect(device?.pointsTotal).toBe(positions.length);
  } finally {
    await shadow.runtime.stop();
  }
}, 120_000);
