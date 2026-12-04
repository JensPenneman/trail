/*
 * One phase of probe P0, as a process of its own (started by `run-probe.ts`):
 *   seed  puts made-up hour rows for one device into a PostgreSQL database and one dirty range over
 *         them (the tenant is made here), and prints the ids of the deployment;
 *   pass  joins that deployment in a fresh process and runs `processing.pass` once, as the app's
 *         process would run it inside its memory cap, and prints what it cost.
 * The database and its two roles come from the environment (P0_OWNER_URL, P0_APP_URL); the points
 * are made up (`../support/made-up-hours.ts`). Never run in the check: its figures depend on the machine.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import process, { env as hostEnv } from 'node:process';
import { getHeapStatistics } from 'node:v8';
import { postgresAdapter } from '@keelwerk/adapter-postgres';
import { defineApp, type Scope } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import { createLocalClient, startTestRuntime, testOperator } from '@keelwerk/testing';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracks } from '@trail-next/module-tracks';
import { processing } from '../../src/module.generated.ts';
import { madeUpHours } from '../support/made-up-hours.ts';
import { denseWays, rowsOf, tilesCovering } from '../support/made-up-map.ts';
import { seedDevice } from '../support/seed-device.ts';
import { seedWorstCase } from './worst-case.ts';

const [phase] = process.argv.slice(2);
const print = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`);
const given = { ...hostEnv };
const env = (name: string) => given[name] ?? '';
const mib = (bytes: number) => Math.round((bytes / 1024 / 1024) * 10) / 10;
/** The cgroup's own figures where there is a cgroup (inside a container with a memory cap). */
const cgroup = (file: string) => {
  try {
    return mib(Number(readFileSync(`/sys/fs/cgroup/${file}`, 'utf8')));
  } catch {
    return null;
  }
};
const memory = () => ({
  rssMiB: mib(process.memoryUsage.rss()),
  maxRssMiB: mib(process.resourceUsage().maxRSS * 1024),
  heapUsedMiB: mib(process.memoryUsage().heapUsed),
  cgroupCurrentMiB: cgroup('memory.current'),
  cgroupPeakMiB: cgroup('memory.peak'),
});

const app = defineApp({
  id: 'probe',
  modules: [processing, auth, people, devices, tracks] as const,
});
const joined =
  env('P0_JOIN') === ''
    ? undefined
    : (JSON.parse(env('P0_JOIN')) as { backendId: string; tenantId: string });
const runtime = await startTestRuntime(app, {
  external: { factory: postgresAdapter({ ownerUrl: env('P0_OWNER_URL') }), url: env('P0_APP_URL') },
  operators: true,
  tenants: ['acme'],
  ...(joined === undefined
    ? {}
    : { join: { backendId: joined.backendId, tenants: { acme: joined.tenantId } } }),
});
const operator = createLocalClient(runtime, { principal: testOperator(), tenant: 'acme' });
const call = (action: string, input: object) => operator.invoke(action as never, input as never);
const ids = {
  personId: '0b7d9a4e-3c1f-4e5a-8a6b-2f1d3c4b5a69',
  deviceId: '7c2e1f0a-9b3d-4c6e-a1f2-5d4c3b2a1908',
};

/** The segments the tenant holds, as the passes stored them (the worst case checks what it built). */
const segments = async () => {
  const descriptor = runtime.app.registry.entities.get('processing.segmentDay')?.descriptor;
  if (descriptor === undefined) throw new Error('the app has no segment days');
  const scope: Scope = {
    level: 'tenant',
    backendId: runtime.backendId,
    tenantId: runtime.tenants.acme.id,
  };
  const days = await runtime.sealed.unit(
    runtime.namespace,
    scope,
    async (unit) => (await unit.rows.find(descriptor, {})).rows,
    { readOnly: true },
  );
  return days.flatMap(
    (row) =>
      JSON.parse(String(row.content)) as {
        kind: string;
        startT: number;
        endT: number;
        features: { wayKinds: unknown };
      }[],
  );
};
const worst = env('P0_SCENARIO') === 'worst';
/** The tiles of the day's route (home, work, lunch, gym), as dense as asked; the sizes, or nothing when none are asked for. */
async function importTiles() {
  const tileWays = Number(env('P0_TILE_WAYS'));
  if (!(tileWays > 0)) return undefined;
  let tileBytes = 0;
  let largestTileBytes = 0;
  const wanted = rowsOf(
    tilesCovering([-1500, 8000], [-1500, 7000]).map(([x, y]) => ({
      key: `14/${x}/${y}`,
      ways: denseWays(x, y, tileWays, Number(env('P0_TILE_VERTICES')), 1),
    })),
    (text) => createHash('sha256').update(text).digest('hex'),
  );
  for (const row of wanted) {
    tileBytes += row.content.length;
    largestTileBytes = Math.max(largestTileBytes, row.content.length);
    await call('processing.importMapTiles', { rows: JSON.stringify([row]) });
  }
  return { tileBytes, largestTileBytes };
}

try {
  if (phase === 'seed' && worst) {
    // The device's token hash is made up: the worst case only needs one that exists.
    const tiles = await importTiles();
    const seeded = await seedWorstCase(call, tiles !== undefined, ids, 'a'.repeat(64), segments);
    print({
      backendId: runtime.backendId,
      tenantId: runtime.tenants.acme.id,
      tiles,
      ...ids,
      ...seeded,
    });
  } else if (phase === 'seed') {
    const hours = Number(env('P0_HOURS'));
    const start = '2026-12-01T00:00:00.000Z';
    const rows = madeUpHours(
      start,
      hours,
      Number(env('P0_TOTAL')),
      1,
      Number(env('P0_POSITION_BYTES')),
    );
    const bytes = rows.reduce((sum, row) => sum + Buffer.byteLength(row.content), 0);
    const end = new Date(Date.parse(start) + hours * 3_600_000 - 1000).toISOString();
    await seedDevice(call, ids, rows, { from: start, to: end });
    const tiles = await importTiles();
    print({
      tiles,
      backendId: runtime.backendId,
      tenantId: runtime.tenants.acme.id,
      hours,
      rawBytes: bytes,
      ...ids,
    });
  } else if (phase === 'pass') {
    // A pass works out one window (at most 36 hours and 60,000 points) and queues the older hours
    // again: passes run until no dirty row is left, each one's time and the memory so far noted.
    const before = memory();
    const passes: {
      ms: number;
      heapUsedMiB: number;
      cgroupPeakMiB: number | null;
      counts: unknown;
    }[] = [];
    const began = performance.now();
    for (;;) {
      const at = performance.now();
      const counts = await call('processing.pass', { deviceId: ids.deviceId });
      const now = memory();
      passes.push({
        ms: Math.round(performance.now() - at),
        heapUsedMiB: now.heapUsedMiB,
        cgroupPeakMiB: now.cgroupPeakMiB,
        counts,
      });
      const status = (await call('processing.status', {})) as { dirtyRanges: number };
      if (status.dirtyRanges === 0 || passes.length > 50 || worst) break;
    }
    // The worst case says what the pass made of its moves (after the figures were taken).
    const made = worst ? await segments() : [];
    const moves = made.filter((segment) => segment.kind === 'move');
    print({
      moves: worst
        ? {
            all: moves.length,
            mapped: moves.filter((move) => move.features.wayKinds !== null).length,
          }
        : undefined,
      node: process.version,
      heapLimitMiB: mib(getHeapStatistics().heap_size_limit),
      before,
      wallMs: Math.round(performance.now() - began),
      after: memory(),
      passes,
    });
  } else throw new Error('phase is seed or pass');
} finally {
  await runtime.stop();
}
