import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DeploymentDefinition, startRuntime } from '@keelwerk/core';
import { pgliteAdapterFactory } from '@keelwerk/data/pglite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { trailOf } from '../src/trail-of.ts';

const file = new URL('../../../.launchway/deployment.ts', import.meta.url);
const { deploymentOf } = (await import(file.href)) as {
  deploymentOf: (variables: Record<string, string>) => DeploymentDefinition;
};

const domain = 'trail.test';
const limit = 5 * 1024 * 1024;
let directory: string;
let runtime: Awaited<ReturnType<typeof startRuntime>>;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'trail-body-'));
  const variables = Object.fromEntries([
    ['PUBLIC_URL', `https://${domain}`],
    ['PORT', '0'],
    ['KEELWERK_HOST', '127.0.0.1'],
    ['KEELWERK_LEDGER', join(directory, 'ledger.log')],
    ['KEELWERK_MASTER_KEY', Buffer.alloc(32, 7).toString('base64')],
  ]);
  const deployment = deploymentOf(variables);
  runtime = await startRuntime(
    {
      ...deployment,
      apps: [trailOf(variables)],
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
  });
  await runtime.control.createTenant({ backendId: backend.id, name: 'acme', domains: [domain] });
});
afterAll(async () => {
  await runtime.stop(1000);
  await rm(directory, { recursive: true, force: true });
});

/**
 * The status the host's real listener answers to a POST of `size` bytes that no route reads as a
 * request. With `declaredOnly` only the headers are sent (the size is declared, no body follows), so
 * the host's refusal cannot race a body that is still being written.
 */
const statusOf = (size: number, declaredOnly = false) =>
  new Promise<number>((resolve, reject) => {
    const sent = request(
      {
        host: '127.0.0.1',
        port: runtime.port,
        path: '/_keelwerk/v1/invoke',
        method: 'POST',
        headers: { host: domain, 'content-type': 'application/json', 'content-length': size },
      },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode ?? 0));
        // The refusal on a declared size comes before any body: the client stops there.
        if (declaredOnly) response.on('end', () => sent.destroy());
      },
    );
    sent.on('error', reject);
    if (declaredOnly) sent.flushHeaders();
    else sent.end(Buffer.alloc(size, 'x'));
  });

test('a body of 5 MiB and a byte is refused by the host as too large', async () => {
  expect(await statusOf(limit + 1, true)).toBe(413);
});

test('a body of 5 MiB less a byte is read as any body is: it gets the answer a small one gets', async () => {
  const small = await statusOf(10);
  expect(small).not.toBe(413);
  expect(await statusOf(limit - 1)).toBe(small);
});
