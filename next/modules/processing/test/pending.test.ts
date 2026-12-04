import { createLocalClient, testPrincipal } from '@keelwerk/testing';
import { afterEach, expect, test } from 'vitest';
import { deviceWorld } from './support/device-world.ts';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
});

const ada = '3c1f0b7d-9a4e-4e5a-8a6b-2f1d3c4b5a69';
const bob = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const busy = '5e1b7c33-2a4d-4f60-9c8e-1a2b3c4d5e6f';
const quiet = '6f2c8d44-3b5e-4071-8d9f-2b3c4d5e6f70';
const foreign = '703d9e55-4c6f-4182-9eaf-3c4d5e6f7081';

/** The world with Ada (two devices) and Bob (one), and a client signed in as Ada. */
async function started() {
  const world = await deviceWorld(stops);
  const { call } = world;
  await call('people.importPerson', { personId: ada, timeZone: 'UTC', email: 'ada@example.test' });
  await call('people.importPerson', { personId: bob, timeZone: 'UTC' });
  for (const [personId, deviceId] of [
    [ada, busy],
    [ada, quiet],
    [bob, foreign],
  ] as const)
    await call('devices.importDevice', { personId, deviceId, app: 'overland' });
  // The credential made for the address of a person links to them.
  await call('auth.signUp', { identifier: 'ada@example.test', password: 'a-made-up-password-1' });
  const person = (await world.rows('people.person')).find((row) => row.id === ada);
  if (person === undefined || typeof person.authSubject !== 'string') throw new Error('not linked');
  const client = createLocalClient(world.runtime, {
    principal: testPrincipal(person.authSubject),
    tenant: 'acme',
  });
  const mark = (deviceId: string) =>
    call('processing.markDirty', {
      deviceId,
      kind: 'live',
      rangeFrom: '2026-12-01T00:00:00.000Z',
      rangeTo: '2026-12-01T00:10:00.000Z',
    });
  return { ...world, client, mark };
}

test('pending says whether a device of the signed-in person has dirty ranges left, and knows no other', async () => {
  const { client, mark, call } = await started();
  await mark(busy);
  await mark(foreign);
  const ask = () =>
    client.invoke(
      'processing.pending' as never,
      {
        deviceIds: [busy, quiet, foreign],
      } as never,
    );
  expect(await ask()).toEqual({
    devices: [
      { deviceId: busy, pending: true },
      { deviceId: quiet, pending: false },
    ],
  });
  await call('processing.pass', { deviceId: busy });
  expect(await ask()).toEqual({
    devices: [
      { deviceId: busy, pending: false },
      { deviceId: quiet, pending: false },
    ],
  });
});

test('a user may not run a pass or requeue, and a caller with no person is told of no device', async () => {
  const { client, runtime } = await started();
  const nobody = createLocalClient(runtime, {
    principal: testPrincipal('no-such-subject'),
    tenant: 'acme',
  });
  expect(
    await nobody.invoke('processing.pending' as never, { deviceIds: [busy] } as never),
  ).toEqual({ devices: [] });
  for (const [action, input] of [
    ['processing.pass', { deviceId: busy }],
    ['processing.requeueAll', {}],
    [
      'processing.markDirty',
      {
        deviceId: busy,
        kind: 'live',
        rangeFrom: '2026-12-01T00:00:00.000Z',
        rangeTo: '2026-12-01T00:10:00.000Z',
      },
    ],
  ] as const)
    expect(await client.attempt(action as never, input as never)).toMatchObject({ ok: false });
});
