import { defineApp, type Scope } from '@keelwerk/core';
import { erasure } from '@keelwerk/events';
import { auth } from '@keelwerk/module-auth';
import {
  createLocalClient,
  startTestRuntime,
  testOperator,
  testPrincipal,
} from '@keelwerk/testing';
import { people } from '@trail-next/module-people';
import { afterEach, describe, expect, test } from 'vitest';
import { devices } from '../src/module.generated.ts';

const app = defineApp({ id: 'devices-alone', modules: [auth, people, devices] as const });
const ada = '01900000-0000-7000-8000-000000000001';
const bob = '01900000-0000-7000-8000-000000000002';
const phone = '01900000-0000-7000-8000-0000000000a1';
const tablet = '01900000-0000-7000-8000-0000000000a2';
const bobsPhone = '01900000-0000-7000-8000-0000000000b1';

let runtime: Awaited<ReturnType<typeof startTestRuntime<typeof app>>> | undefined;
afterEach(async () => {
  await runtime?.stop();
  runtime = undefined;
});

async function started() {
  const erasureWorker = erasure({ pollMs: 3_600_000 });
  const current = await startTestRuntime(app, {
    adapter: 'pglite',
    operators: true,
    workers: true,
    eventWorkers: [erasureWorker],
  });
  runtime = current;
  const operator = createLocalClient(current, { principal: testOperator(), tenant: 'acme' });
  const descriptor = current.app.registry.entities.get('devices.device')?.descriptor;
  if (descriptor === undefined) throw new Error('the app has no devices.device');
  /** The device rows of a tenant, archived and erased ones included. */
  const rows = (tenant: 'acme' | 'globex') => {
    const scope: Scope = {
      level: 'tenant',
      backendId: current.backendId,
      tenantId: current.tenants[tenant].id,
    };
    return current.sealed.unit(
      current.namespace,
      scope,
      async (unit) =>
        (await unit.rows.find(descriptor, { includeArchived: true, includeErased: true })).rows,
      { readOnly: true },
    );
  };
  await operator.invoke('people.importPerson', {
    personId: ada as never,
    timeZone: 'Europe/Brussels',
  });
  await operator.invoke('people.importPerson', { personId: bob as never, timeZone: 'Asia/Tokyo' });
  return { runtime: current, operator, rows, erasureWorker };
}

describe('devices.importDevice', () => {
  test('an operator imports a device of an imported person under the id production gave', async () => {
    const { operator, rows } = await started();
    await operator.invoke('devices.importDevice', {
      deviceId: phone as never,
      personId: ada as never,
      app: 'overland',
      pendingPreset: 'battery-saver',
    });
    await operator.invoke('devices.importDevice', {
      deviceId: tablet as never,
      personId: ada as never,
      app: 'owntracks',
    });
    const stored = await rows('acme');
    expect(stored).toHaveLength(2);
    expect(stored.find((row) => row.id === phone)).toMatchObject({
      personId: ada,
      app: 'overland',
      pendingPreset: 'battery-saver',
    });
    expect(stored.find((row) => row.id === tablet)).toMatchObject({
      personId: ada,
      app: 'owntracks',
    });
    expect(stored.find((row) => row.id === tablet)?.pendingPreset ?? null).toBeNull();
  });

  test('a second import of the same id is refused and changes nothing', async () => {
    const { operator, rows } = await started();
    const input = { deviceId: phone as never, personId: ada as never, app: 'overland' } as const;
    await operator.invoke('devices.importDevice', input);
    const again = await operator.attempt('devices.importDevice', {
      ...input,
      personId: bob as never,
    });
    expect(again).toMatchObject({ ok: false, error: { code: 'devices.already_imported' } });
    expect(await rows('acme')).toMatchObject([{ id: phone, personId: ada }]);
  });

  test('a person that is not imported is refused', async () => {
    const { operator, rows } = await started();
    const refused = await operator.attempt('devices.importDevice', {
      deviceId: phone as never,
      personId: '01900000-0000-7000-8000-0000000000ee' as never,
      app: 'overland',
    });
    expect(refused).toMatchObject({ ok: false, error: { code: 'devices.unknown_person' } });
    expect(await rows('acme')).toEqual([]);
  });

  test.each([
    ['an app that production does not know', { app: 'strava' }],
    ['a preset that production does not know', { app: 'overland', pendingPreset: 'turbo' }],
  ])('%s is refused', async (_what, over) => {
    const { operator, rows } = await started();
    const refused = await operator.attempt('devices.importDevice', {
      deviceId: phone as never,
      personId: ada as never,
      ...over,
    } as never);
    expect(refused).toMatchObject({ ok: false, error: { kind: 'validation' } });
    expect(await rows('acme')).toEqual([]);
  });

  test.each([
    ['anonymous', testPrincipal(null), 'unauthenticated'],
    ['a signed-in user', testPrincipal(ada), 'forbidden'],
  ])('%s may not import', async (_who, principal, kind) => {
    const { runtime: current, rows } = await started();
    const client = createLocalClient(current, { principal, tenant: 'acme' });
    const refused = await client.attempt('devices.importDevice', {
      deviceId: phone as never,
      personId: ada as never,
      app: 'overland',
    });
    expect(refused).toMatchObject({ ok: false, error: { kind } });
    expect(await rows('acme')).toEqual([]);
  });

  test('a device lives in its own tenant, and a person of another tenant is no person', async () => {
    const { runtime: current, operator, rows } = await started();
    await operator.invoke('devices.importDevice', {
      deviceId: phone as never,
      personId: ada as never,
      app: 'overland',
    });
    expect(await rows('globex')).toEqual([]);
    const other = createLocalClient(current, { principal: testOperator(), tenant: 'globex' });
    const refused = await other.attempt('devices.importDevice', {
      deviceId: tablet as never,
      personId: ada as never,
      app: 'overland',
    });
    expect(refused).toMatchObject({ ok: false, error: { code: 'devices.unknown_person' } });
    expect(await rows('globex')).toEqual([]);
  });
});

describe('a device belongs to its person', () => {
  test('erasing the person erases its devices and leaves the devices of others', async () => {
    const { runtime: current, operator, rows, erasureWorker } = await started();
    for (const [deviceId, personId] of [
      [phone, ada],
      [tablet, ada],
      [bobsPhone, bob],
    ]) {
      await operator.invoke('devices.importDevice', {
        deviceId: deviceId as never,
        personId: personId as never,
        app: 'overland',
      });
    }
    await operator.invoke(
      'core.eraseSubject',
      { subjectId: ada, reason: 'subjectRequest' } as never,
      { prefer: 'async' },
    );
    await current.drainJobs();
    await erasureWorker.pass();
    await current.drainJobs();

    const stored = await rows('acme');
    for (const id of [phone, tablet]) {
      expect(stored.find((row) => row.id === id)?.kwErasedAt ?? null).not.toBeNull();
    }
    expect(stored.find((row) => row.id === bobsPhone)?.kwErasedAt ?? null).toBeNull();
  });
});
