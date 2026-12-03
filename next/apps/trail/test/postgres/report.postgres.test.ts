import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, inject, test } from 'vitest';
import { exampleStream, looseText } from '../support/report-kit.ts';
import { tenantDomain } from '../support/tenant-domain.ts';
import { psql } from './psql.ts';
import { applyMigrations, startReal, variablesOf } from './real-runtime.ts';
import { runReportProcess } from './report-process.ts';

const server = inject('postgres');
let ledgerDirectory = '';
beforeAll(async () => {
  ledgerDirectory = await mkdtemp(join(tmpdir(), 'trail-report-'));
});
afterAll(() => rm(ledgerDirectory, { recursive: true, force: true }));

test("as a process of its own, on a real server, with a tenant nobody has entered: standard output holds the input bytes and then the shadow's lines only, and the exit code says whether it answered", async () => {
  await psql(server.containerId, 'create database report_process owner trail_owner');
  const variables = {
    ...variablesOf(server, 'report_process'),
    ...Object.fromEntries([['KEELWERK_LEDGER', join(ledgerDirectory, 'ledger.log')]]),
  };
  await applyMigrations(variables);
  const app = await startReal(variables, 'all');
  try {
    const backend = await app.control.createBackend({
      name: 'trail',
      app: 'trail',
      placement: 'default',
      config: {
        tracks: { mirrorKey: randomBytes(32).toString('base64'), mirrorKeyId: 'made-up-key' },
      },
    });
    await app.control.createTenant({
      backendId: backend.id,
      name: 'acme',
      domains: [tenantDomain],
    });
    const environment = {
      ...variables,
      ...Object.fromEntries([['TRAIL_TENANT_DOMAIN', tenantDomain]]),
    };
    const input = exampleStream()
      .map((line) => `${looseText(line)}\n`)
      .join('');
    // Twice: each run enters the tenant under its own reason, whether or not an entry holds.
    for (const run of [1, 2]) {
      const answer = await runReportProcess(environment, input);
      expect(answer.code, `run ${run}`).toBe(0);
      expect(answer.output.startsWith(input)).toBe(true);
      const own = answer.output.slice(input.length).split('\n');
      expect(own.pop()).toBe('');
      expect(own.map((text) => (JSON.parse(text) as { line: string }).line)).toEqual([
        's.head',
        's.devices',
        's.day',
        's.day',
        's.log',
        's.end',
      ]);
    }
    const cut = exampleStream()
      .slice(0, 3)
      .map((line) => `${looseText(line)}\n`)
      .join('');
    expect(await runReportProcess(environment, cut)).toEqual({
      code: 1,
      output: `${cut}{"line":"s.error","code":"no_end"}\n`,
    });
  } finally {
    await app.stop(1000);
  }
});
