import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest';
import { setupLines } from '../support/setup-lines.ts';
import { tenantDomain } from '../support/tenant-domain.ts';
import { createDatabase } from './budget.ts';
import { runProgram } from './ops-process.ts';
import { psqlAs } from './psql-as.ts';
import { applyMigrations, variablesOf } from './real-runtime.ts';

// The operator program (the import) as a process of its own on a real server, as the image runs
// it, against a database that `migrate` and `setup` made.
const server = inject('postgres');
const database = 'programs';
let variables: Record<string, string> = {};
let ledgerDirectory = '';

beforeAll(async () => {
  ledgerDirectory = await mkdtemp(join(tmpdir(), 'trail-programs-'));
  await createDatabase(server.containerId, database);
  variables = {
    ...variablesOf(server, database),
    ...Object.fromEntries([
      ['KEELWERK_LEDGER', join(ledgerDirectory, 'ledger.log')],
      ['TRAIL_TENANT_DOMAIN', tenantDomain],
    ]),
  };
  await applyMigrations(variables);
  expect(await setupLines(variables)).toEqual({
    code: 0,
    printed: ['{"backends":1,"tenants":1}'],
    errors: [],
  });
});
afterAll(() => rm(ledgerDirectory, { recursive: true, force: true }));

/** The reasons of the entries into tenants, in the order the control namespace recorded them. */
async function entries() {
  const { code, printed } = await psqlAs(
    server.containerId,
    'postgres',
    server.passwords.superuser,
    database,
    "select coalesce(string_agg(data->>'reason', '|' order by position), '') from kw__control.kw_events where stream_type = 'core.tenant' and name = 'entered'",
  );
  expect(code, printed).toBe(0);
  return printed.trim() === '' ? [] : printed.trim().split('|');
}

describe('the import program', () => {
  test('refuses a domain no tenant holds, and none at all, with no_tenant', async () => {
    const without = Object.entries(variables).filter(([name]) => name !== 'TRAIL_TENANT_DOMAIN');
    for (const given of [[['TRAIL_TENANT_DOMAIN', 'nobody-app']], []]) {
      const answer = await runProgram(Object.fromEntries([...without, ...given]), [], []);
      expect(answer.code, JSON.stringify(given)).toBe(1);
      expect(answer.printed, JSON.stringify(given)).toMatchObject([{ code: 'no_tenant' }]);
    }
  });

  test('enters the tenant at its start under a reason of its own', async () => {
    const before = await entries();
    await runProgram(variables, [], []);
    expect((await entries()).slice(before.length)[0]).toBe('seed import');
  });
});
