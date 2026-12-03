import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Runtime, startRuntime } from '@keelwerk/core';
import { type LoggedLine, recordingLogger } from '@keelwerk/testing';
import { afterAll, beforeAll, expect, inject, test } from 'vitest';
import { productionVectors } from '../support/production-vectors.ts';
import { clockStart } from '../support/start-shadow.ts';
import { tenantDomain } from '../support/tenant-domain.ts';
import { runProgram } from './ops-process.ts';
import { psql } from './psql.ts';
import { applyMigrations, deploymentFor, variablesOf } from './real-runtime.ts';

const server = inject('postgres');
const { key, messages } = productionVectors;
let directory = '';
let app: Runtime | undefined;
const lines: LoggedLine[] = [];

/** Posts a body to the listener as production does: the host name of the shadow on the proxy network with its port, and no tenant header. */
function post(port: number, host: string, body: string) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const sent = request(
      { host: '127.0.0.1', port, path: '/_mirror/v1/apply', method: 'POST', headers: { host } },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    sent.on('error', reject);
    sent.end(body);
  });
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'trail-listener-'));
});
afterAll(async () => {
  await app?.stop(1000);
  await rm(directory, { recursive: true, force: true });
});

test("through the real listener on a real server, the tenant is found from the Host alone: production's own message gets the receipt production verifies, an unknown Host gets none, and no key or payload is logged", async () => {
  await psql(server.containerId, 'create database listener_real owner trail_owner');
  const variables = {
    ...variablesOf(server, 'listener_real'),
    ...Object.fromEntries([
      ['KEELWERK_LEDGER', join(directory, 'ledger.log')],
      ['MIRROR_KEY', key],
      ['MIRROR_KEY_ID', 'test-key-1'],
      ['TRAIL_TENANT_DOMAIN', tenantDomain],
      ['PORT', '0'],
    ]),
  };
  await applyMigrations(variables);
  expect((await runProgram(variables, [], [], 'setup')).code).toBe(0);
  // The runtime's clock stands where the vectors were made, so that a message is within the window.
  app = await startRuntime(await deploymentFor(variables, []), {
    role: 'all',
    listen: true,
    env: variables,
    clock: { now: () => clockStart },
    logger: recordingLogger(lines),
  });
  const { port } = app;
  if (port === undefined) throw new Error('The runtime listens on no port.');
  const answer = await post(port, `${tenantDomain}:3000`, messages.ingest.body);
  expect(answer.status).toBe(200);
  expect(JSON.parse(answer.body)).toEqual(messages.ingest.receipts.notSeeded);
  // the same name without its port, and in capitals, is the same host
  expect(
    JSON.parse((await post(port, tenantDomain.toUpperCase(), messages.deleteDevice.body)).body),
  ).toEqual(messages.deleteDevice.receipts.notSeeded);
  const stranger = await post(port, 'nobody-app:3000', messages.ingest.body);
  expect(stranger.status).toBeGreaterThanOrEqual(400);
  expect(stranger.body).not.toContain('not_seeded');
  const logged = JSON.stringify(lines);
  expect(logged.includes(key)).toBe(false);
  expect(logged).not.toMatch(/café|Feature/);
});
