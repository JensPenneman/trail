import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest';
import { enterTenant, inProcess, inTenant } from '../../duties/call.ts';
import { tenantOfDomain } from '../../ops/operator.ts';
import { runSetup } from '../../ops/run-setup.ts';
import { exampleStream, looseText } from '../support/report-kit.ts';
import { directoryOf } from '../support/sync-kit.ts';
import { tenantDomain } from '../support/tenant-domain.ts';
import { runProgram } from './ops-process.ts';
import { psql } from './psql.ts';
import { psqlAs } from './psql-as.ts';
import { applyMigrations, startReal, variablesOf } from './real-runtime.ts';
import { runReportProcess } from './report-process.ts';

// The six operator programs (the import, its mark, the directory sync, the pass, the proof and the
// report) as processes of their own on a real server, as the image runs them, against a database
// that `migrate` and `setup` made.
const server = inject('postgres');
const database = 'programs';
let variables: Record<string, string> = {};
let ledgerDirectory = '';

beforeAll(async () => {
  ledgerDirectory = await mkdtemp(join(tmpdir(), 'trail-programs-'));
  await psql(server.containerId, `create database ${database} owner trail_owner`);
  variables = {
    ...variablesOf(server, database),
    ...Object.fromEntries([
      ['KEELWERK_LEDGER', join(ledgerDirectory, 'ledger.log')],
      ['MIRROR_KEY', Buffer.alloc(32, 7).toString('base64')],
      ['MIRROR_KEY_ID', 'made-up-key'],
      ['TRAIL_TENANT_DOMAIN', tenantDomain],
    ]),
  };
  await applyMigrations(variables);
  const printed: string[] = [];
  expect(await runSetup(variables, (text) => printed.push(text))).toBe(0);
  expect(printed).toEqual(['{"backends":1,"tenants":1}']);
});
afterAll(() => rm(ledgerDirectory, { recursive: true, force: true }));

const report = () =>
  exampleStream()
    .map((one) => `${looseText(one)}\n`)
    .join('');
const directory = () => directoryOf([], []);

/** Each program, the way it is run and the code it prints when it refuses. */
const programs = [
  {
    name: 'import',
    reason: 'seed import',
    run: (v: Record<string, string>) => runProgram(v, [], []),
  },
  {
    name: 'mark',
    reason: 'seed import',
    run: (v: Record<string, string>) => runProgram(v, ['--mark'], []),
  },
  {
    name: 'sync',
    reason: 'directory sync',
    run: (v: Record<string, string>) => runProgram(v, [], directory(), 'sync'),
  },
  {
    name: 'pass',
    reason: 'mirror duties',
    run: (v: Record<string, string>) => runProgram(v, [], [], 'pass'),
  },
  {
    name: 'proof',
    reason: 'proof',
    run: (v: Record<string, string>) => runProgram(v, [], [], 'proof'),
  },
  {
    name: 'report',
    reason: 'comparer',
    run: async (v: Record<string, string>) => {
      const { code, output } = await runReportProcess(v, report());
      const lines = output.split('\n').filter((text) => text !== '');
      return { code, printed: [JSON.parse(lines.at(-1) ?? 'null') as Record<string, unknown>] };
    },
  },
];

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

describe('the operator programs find the tenant by its domain', () => {
  test.each(programs)(
    '$name refuses a domain no tenant holds, and none at all, with no_tenant',
    async ({ run }) => {
      const without = Object.entries(variables).filter(([name]) => name !== 'TRAIL_TENANT_DOMAIN');
      for (const given of [[['TRAIL_TENANT_DOMAIN', 'nobody-app']], []]) {
        const answer = await run(Object.fromEntries([...without, ...given]));
        expect(answer.code, JSON.stringify(given)).toBe(1);
        expect(answer.printed, JSON.stringify(given)).toMatchObject([{ code: 'no_tenant' }]);
      }
    },
  );
});

describe('each operator program enters the tenant at its start under a reason of its own, though another entry holds', () => {
  test('the entry of another carrier (as the duties worker makes it) lets a call of the operator in without any entry of its own', async () => {
    const runtime = await startReal(variables, 'serve');
    try {
      const worker = inProcess(runtime.invoker, runtime.registry('trail'), 'duties');
      const operator = inProcess(runtime.invoker, runtime.registry('trail'), 'ops');
      const tenantId = await tenantOfDomain(operator, tenantDomain);
      await expect(operator('tracks.seedStatus', {}, inTenant(tenantId))).rejects.toMatchObject({
        code: 'core.tenant_not_entered',
      });
      await enterTenant(worker, tenantId, 'mirror duties');
      expect(await operator('tracks.seedStatus', {}, inTenant(tenantId))).toMatchObject({
        seeded: false,
      });
    } finally {
      await runtime.stop(1000);
    }
    expect(await entries()).toEqual(['mirror duties']);
  });

  test.each(programs)('$name is recorded under its own reason', async ({ run, reason }) => {
    const before = await entries();
    await run(variables);
    expect((await entries()).slice(before.length)[0]).toBe(reason);
  });
});
