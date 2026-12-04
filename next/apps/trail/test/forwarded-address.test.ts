import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DeploymentDefinition, startRuntime } from '@keelwerk/core';
import { pgliteAdapterFactory } from '@keelwerk/data/pglite';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { backendConfigOf } from '../ops/backend-config.ts';
import { trailOf } from '../src/trail-of.ts';
import { key } from './support/start-shadow.ts';

const file = new URL('../../../.launchway/deployment.ts', import.meta.url);
const { deploymentOf } = (await import(file.href)) as {
  deploymentOf: (variables: Record<string, string>) => DeploymentDefinition;
};

const domain = 'trail.test';
let directory: string;
let runtime: Awaited<ReturnType<typeof startRuntime>> | undefined;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'trail-forwarded-'));
});
afterEach(async () => {
  await runtime?.stop(1000);
  runtime = undefined;
  await rm(directory, { recursive: true, force: true });
});

/** The deployment as deployed, with the budget of a client lowered to two requests and its stores in process; its host listens on a port of its own and finds the tenant by the host name. */
async function start(proxies: string) {
  const variables = Object.fromEntries([
    ['PUBLIC_URL', `https://${domain}`],
    ['TRAIL_TRUSTED_PROXIES', proxies],
    ['PORT', '0'],
    ['KEELWERK_HOST', '127.0.0.1'],
    ['KEELWERK_LEDGER', join(directory, 'ledger.log')],
    ['KEELWERK_MASTER_KEY', Buffer.alloc(32, 7).toString('base64')],
  ]);
  const deployment = deploymentOf(variables);
  runtime = await startRuntime(
    {
      ...deployment,
      apps: [trailOf(variables, 2)],
      infrastructure: [...deployment.infrastructure, pgliteAdapterFactory()],
      control: { adapter: 'pglite' },
      placements: { default: { adapter: 'pglite', strategy: 'shared-tables' } },
    },
    { role: 'serve', listen: true, environment: 'test', env: variables },
  );
  const backend = await runtime.control.createBackend({
    name: 'trail',
    app: 'trail',
    placement: 'default',
    config: backendConfigOf(key, 'test-key-1'),
  });
  await runtime.control.createTenant({ backendId: backend.id, name: 'acme', domains: [domain] });
  const { port } = runtime;
  /** A request to the real listener, from the loopback, with the forwarding header of a proxy. */
  return (forwardedFor: string) =>
    new Promise<number>((resolve, reject) => {
      const sent = request(
        {
          host: '127.0.0.1',
          port,
          path: '/api/nope',
          headers: { host: domain, 'x-forwarded-for': forwardedFor },
        },
        (response) => {
          response.resume();
          response.on('end', () => resolve(response.statusCode ?? 0));
        },
      );
      sent.on('error', reject);
      sent.end();
    });
}

test('behind a proxy of the trusted network the forwarded address is the client: each address has its own budget', async () => {
  const get = await start('127.0.0.0/8');
  const statuses = [];
  for (const address of ['198.51.100.1', '198.51.100.1', '198.51.100.1', '198.51.100.2']) {
    statuses.push(await get(address));
  }
  expect(statuses).toEqual([404, 404, 429, 404]);
});

test('from a peer outside the trusted network the forwarded address is ignored: a made-up address per request buys no fresh budget', async () => {
  const get = await start('10.0.0.0/8');
  const statuses = [];
  for (const address of ['198.51.100.1', '198.51.100.2', '198.51.100.3', '198.51.100.4']) {
    statuses.push(await get(address));
  }
  expect(statuses).toEqual([404, 404, 429, 429]);
});
