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

/** How many sessions of the app's two roles the database holds, read as the superuser (whose own session is not counted). */
async function sessions() {
  const { code, printed } = await psqlAs(
    server.containerId,
    'postgres',
    server.passwords.superuser,
    database,
    `select count(*) from pg_stat_activity where datname = '${database}' and usename in ('trail_app', 'trail_owner')`,
  );
  expect(code, printed).toBe(0);
  return Number(printed.trim());
}

describe('the operator programs end by themselves and leave no connection behind', () => {
  // A program that has ended has closed its sockets; the server's backends end as they read the close,
  // so the count is waited for until it is zero. A connection that is not closed never gets there:
  // the wait has a deadline of half the guard, so that it fails with its own message before the
  // test's timeout (the guard) can end the test.
  async function noneLeft() {
    for (const deadline = Date.now() + inject('guard') / 2; (await sessions()) !== 0; ) {
      if (Date.now() >= deadline) throw new Error('a session stayed open');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  test.each([
    ['setup', [], { backends: 0, tenants: 0 }],
    ['requeue', ['processing.requeueAll'], { requeued: ['processing.requeueAll'], dirtyRanges: 0 }],
  ] as const)('%s', async (program, argv, printed) => {
    const answer = await runProgram(variables, argv, [], program);
    expect(answer.code).toBe(0);
    expect(answer.printed).toMatchObject([printed]);
    await noneLeft();
  });

  test('the sign-in link and the replay, which need a terminal, end at once with 2 and open no connection', async () => {
    expect(await runProgram(variables, ['ada@example.test'], [], 'sign-in-link')).toEqual({
      code: 2,
      printed: [],
    });
    const replay = [
      '--device',
      'x',
      '--since',
      '2026-01-01T00:00:00Z',
      '--to',
      'http://127.0.0.1:1',
    ];
    expect(
      await runProgram(
        variables,
        [...replay, '--state', '/made-up/state.json'],
        [],
        'replay-to-old',
      ),
    ).toEqual({ code: 2, printed: [] });
    expect(await sessions()).toBe(0);
  });
});
