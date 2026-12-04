import { randomUUID } from 'node:crypto';
import { defineApp, type Scope } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import { createLocalClient, startTestRuntime, testOperator } from '@keelwerk/testing';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracks } from '@trail-next/module-tracks';
import { afterEach, expect, test } from 'vitest';
import { processing } from '../src/module.generated.ts';
import { madeUpHours } from './support/made-up-hours.ts';
import { seedDevice } from './support/seed-device.ts';

const app = defineApp({
  id: 'alone',
  modules: [processing, auth, people, devices, tracks] as const,
});
const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
});

/** A runtime with one tenant, the operator's calls and a reader of the rows of an entity. */
async function started() {
  const runtime = await startTestRuntime(app, {
    adapter: 'pglite',
    operators: true,
    tenants: ['acme'],
    config: { tracks: { mirrorKey: Buffer.alloc(32, 1).toString('base64'), mirrorKeyId: 'k' } },
  });
  stops.push(() => runtime.stop());
  const operator = createLocalClient(runtime, { principal: testOperator(), tenant: 'acme' });
  const call = (action: string, input: object) => operator.invoke(action as never, input as never);
  const scope: Scope = {
    level: 'tenant',
    backendId: runtime.backendId,
    tenantId: runtime.tenants.acme.id,
  };
  const rows = (
    ref: 'processing.processedHour' | 'processing.segmentDay' | 'processing.dirtyRange',
  ) => {
    const descriptor = runtime.app.registry.entities.get(ref)?.descriptor;
    if (descriptor === undefined) throw new Error(`the app has no ${ref}`);
    return runtime.sealed.unit(
      runtime.namespace,
      scope,
      async (unit) => (await unit.rows.find(descriptor, { includeArchived: false })).rows,
      { readOnly: true },
    );
  };
  return { call, rows };
}

const ids = { personId: randomUUID(), deviceId: randomUUID() };
const window = { from: '2026-12-01T00:00:00.000Z', to: '2026-12-01T02:59:59.000Z' };
const hours = madeUpHours('2026-12-01T00:00:00.000Z', 3, 600);

test('a pass over a window of made-up hours writes its processed hours and segment days and takes the dirty row', async () => {
  const { call, rows } = await started();
  await seedDevice(call, ids, hours, window);
  const counts = await call('processing.pass', { deviceId: ids.deviceId });
  expect(counts).toMatchObject({ dirtyRows: 1, hoursRead: 3, points: 600, daysWritten: 1 });
  const stored = await rows('processing.processedHour');
  expect(stored.map((row) => row.hour).sort()).toEqual(hours.map(({ hour }) => hour));
  expect((await rows('processing.segmentDay')).map((row) => row.day)).toEqual(['2026-12-01']);
  expect(await rows('processing.dirtyRange')).toEqual([]);
});

test('two passes over one window give equal rows', async () => {
  const { call, rows } = await started();
  await seedDevice(call, ids, hours, window);
  await call('processing.pass', { deviceId: ids.deviceId });
  const first = [await rows('processing.processedHour'), await rows('processing.segmentDay')];
  await call('processing.markDirty', {
    deviceId: ids.deviceId,
    kind: 'repair',
    rangeFrom: window.from,
    rangeTo: window.to,
  });
  await call('processing.pass', { deviceId: ids.deviceId });
  const second = [await rows('processing.processedHour'), await rows('processing.segmentDay')];
  const contents = (lists: typeof first) =>
    lists.map((list) =>
      list
        .map((row) => [row.id, row.content])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
    );
  expect(contents(second)).toEqual(contents(first));
});

test('a pass with no dirty row, or for a device that is not there, does nothing', async () => {
  const { call } = await started();
  const nothing = {
    dirtyRows: 0,
    hoursRead: 0,
    points: 0,
    hoursWritten: 0,
    daysWritten: 0,
    segments: 0,
  };
  expect(await call('processing.pass', { deviceId: ids.deviceId })).toEqual(nothing);
  await call('processing.markDirty', {
    deviceId: ids.deviceId,
    kind: 'live',
    rangeFrom: window.from,
    rangeTo: window.to,
  });
  expect(await call('processing.pass', { deviceId: ids.deviceId })).toEqual(nothing);
});

test('the made-up hours are the same for the same arguments and hold the count asked for', () => {
  const again = madeUpHours('2026-12-01T00:00:00.000Z', 3, 600);
  expect(again).toEqual(hours);
  const counts = hours.map(
    ({ content }) => (JSON.parse(content) as { positions: unknown[] }).positions.length,
  );
  expect(counts).toEqual([200, 200, 200]);
  expect(madeUpHours('2026-12-01T00:00:00.000Z', 36, 83_000).length).toBe(36);
});
