import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { byHostname, env, startRuntime } from '@keelwerk/core';
import { pgliteAdapterFactory } from '@keelwerk/data/pglite';
import { afterEach, expect, test, vi } from 'vitest';
import { maxBodyBytes } from './support/start-shadow.ts';

type Deployment = Parameters<typeof startRuntime>[0];

const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

test('the deployment uses PostgreSQL as the compose file wires it, and its host answers that it is alive', {
  timeout: 120_000,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'trail-next-liveness-'));
  directories.push(directory);
  vi.stubEnv('PORT', '0');
  vi.stubEnv('KEELWERK_HOST', '127.0.0.1');
  vi.stubEnv('KEELWERK_LEDGER', join(directory, 'ledger.log'));
  const loaded: unknown = await import(
    new URL('../../../.launchway/deployment.ts', import.meta.url).href
  );
  const deployment = (loaded as { default: Deployment }).default;
  // The deployment as deployed: PostgreSQL for the control store and the default placement, with
  // the variables the compose file sets. (The test below swaps both for PGlite to start it; the
  // start against a real PostgreSQL belongs to the integration check.)
  const compose = await readFile(
    new URL('../../../.launchway/compose.yaml', import.meta.url),
    'utf8',
  );
  for (const name of ['KEELWERK_CONTROL_URL', 'KEELWERK_DATA_URL']) {
    expect(compose).toMatch(new RegExp(`^\\s+${name}:`, 'm'));
  }
  expect(deployment.infrastructure.map((entry) => (entry as { id?: string }).id)).toContain(
    'postgres',
  );
  expect(deployment.control).toEqual({ adapter: 'postgres', url: env('KEELWERK_CONTROL_URL') });
  expect(deployment.placements).toEqual({
    default: { adapter: 'postgres', url: env('KEELWERK_DATA_URL'), strategy: 'shared-tables' },
  });
  // The tenant comes from the host name (production sends no tenant header), and the host reads the
  // largest body production's mirror can post before any handler runs.
  expect(deployment.tenantResolution).toEqual([byHostname()]);
  const host = deployment.infrastructure.find(
    (entry) => (entry as { kind?: string }).kind === 'httpHost',
  ) as { options: { maxBodyBytes: number } } | undefined;
  expect(host?.options.maxBodyBytes).toBe(maxBodyBytes);
  const runtime = await startRuntime(
    {
      ...deployment,
      infrastructure: [...deployment.infrastructure, pgliteAdapterFactory()],
      control: { adapter: 'pglite' },
      placements: { default: { adapter: 'pglite', strategy: 'shared-tables' } },
    },
    {
      role: 'all',
      listen: true,
      environment: 'test',
      env: Object.fromEntries([['KEELWERK_MASTER_KEY', Buffer.alloc(32, 7).toString('base64')]]),
    },
  );
  try {
    const answer = await fetch(`http://127.0.0.1:${runtime.port}/_keelwerk/health`);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ status: 'ok' });
  } finally {
    await runtime.stop(1000);
  }
});
