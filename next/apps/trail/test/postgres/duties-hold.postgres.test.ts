import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Runtime } from '@keelwerk/core';
import { afterAll, beforeAll, expect, inject, test } from 'vitest';
import { enterTenant, inProcess, inTenant } from '../../duties/call.ts';
import { runPass } from '../../ops/run-pass.ts';
import { runProof } from '../../ops/run-proof.ts';
import { tenantDomain } from '../support/tenant-domain.ts';
import { psql } from './psql.ts';
import { applyMigrations, deploymentFor, startReal, variablesOf } from './real-runtime.ts';

const server = inject('postgres');
const guard = inject('guard');
let directory = '';
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'trail-hold-'));
});
afterAll(() => rm(directory, { recursive: true, force: true }));

/** Waits until the ledger file holds `text`: bounded by the guard of the lane alone. */
async function untilLedgerHolds(file: string, text: string) {
  for (const deadline = Date.now() + guard; !(await readFile(file, 'utf8')).includes(text); ) {
    if (Date.now() >= deadline) throw new Error('The ledger file never held the record.');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

test('a runtime that starts while an erasure is unfinished finds the tenant unavailable until it completes: the pass and the proof by hand exit 1 with that code, then 0', async () => {
  await psql(server.containerId, 'create database duties_hold owner trail_owner');
  const ledger = join(directory, 'ledger.log');
  const variables = {
    ...variablesOf(server, 'duties_hold'),
    ...Object.fromEntries([['KEELWERK_LEDGER', ledger]]),
  };
  // The deployment lists the duties worker right after the erasure worker.
  const ids = (await deploymentFor(variables, [])).infrastructure.map(
    (entry) => (entry as { id: string }).id,
  );
  expect(ids.indexOf('trail.duties')).toBe(ids.indexOf('events.erasure') + 1);
  await applyMigrations(variables);
  // An app without the erasure worker: the erasure is started (recorded in the ledgers) and stays unfinished.
  const started: Runtime[] = [];
  try {
    const first = await startReal(variables, 'all', ['events.erasure']);
    started.push(first);
    const config = {
      tracks: { mirrorKey: randomBytes(32).toString('base64'), mirrorKeyId: 'made-up-key' },
    };
    const backend = await first.control.createBackend({
      name: 'trail',
      app: 'trail',
      placement: 'default',
      config,
    });
    const tenant = await first.control.createTenant({
      backendId: backend.id,
      name: 'acme',
      domains: [tenantDomain],
    });
    const call = inProcess(first.invoker, first.registry('trail'), 'test');
    await enterTenant(call, tenant.id, 'test');
    const person = crypto.randomUUID();
    const commandId = crypto.randomUUID();
    await call('people.importPerson', { personId: person, timeZone: 'UTC' }, inTenant(tenant.id));
    await call(
      'core.eraseSubject',
      { subjectId: person, reason: 'subjectRequest' },
      inTenant(tenant.id),
      { commandId, prefer: 'async' },
    );
    await untilLedgerHolds(ledger, commandId);
    const env = {
      ...variables,
      ...Object.fromEntries([['TRAIL_TENANT_DOMAIN', tenantDomain]]),
    };
    const printed: string[] = [];
    expect(await runPass(env, (text) => printed.push(text))).toBe(1);
    expect(await runProof(env, (text) => printed.push(text))).toBe(1);
    expect(printed).toEqual([
      '{"rechecked":0,"purges":0,"scans":0,"asked":0,"failed":["core.unavailable","core.unavailable"]}',
      '{"proof":"fail","code":"core.unavailable"}',
    ]);
    await first.stop(1000);
    started.pop();
    // The full app finishes the erasure at its start; until then every call into the tenant is refused.
    const second = await startReal(variables, 'all');
    started.push(second);
    const again = inProcess(second.invoker, second.registry('trail'), 'test');
    for (const deadline = Date.now() + guard; ; ) {
      try {
        await enterTenant(again, tenant.id, 'test');
        await again('tracks.seedStatus', {}, inTenant(tenant.id));
        break;
      } catch (error) {
        expect(error).toMatchObject({ code: 'core.unavailable' });
        if (Date.now() >= deadline) throw error;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
    printed.length = 0;
    expect(await runPass(env, (text) => printed.push(text))).toBe(0);
    expect(JSON.parse(printed[0] ?? '{}')).toMatchObject({ failed: [] });
  } finally {
    await Promise.all(started.map((runtime) => runtime.stop(1000)));
  }
});
