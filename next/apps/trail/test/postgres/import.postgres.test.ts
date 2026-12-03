import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Runtime } from '@keelwerk/core';
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest';
import { runImport } from '../../ops/run-import.ts';
import { runSetup } from '../../ops/run-setup.ts';
import { edited } from '../support/export-edits.ts';
import { exportLines, importNow } from '../support/import-export.ts';
import { tenantDomain } from '../support/tenant-domain.ts';
import { runProgram } from './ops-process.ts';
import { psql } from './psql.ts';
import { applyMigrations, startReal, variablesOf } from './real-runtime.ts';

const server = inject('postgres');
const key = randomBytes(32).toString('base64');
let ledgerDirectory = '';
beforeAll(async () => {
  ledgerDirectory = await mkdtemp(join(tmpdir(), 'trail-import-'));
});
afterAll(() => rm(ledgerDirectory, { recursive: true, force: true }));

async function* asLines(lines: readonly string[]) {
  yield* lines;
}

/** A database of its own, migrated as the `migrate` service does and set up as `setup` does (a backend with a made-up mirror key, a tenant that holds the domain), with the app's process running on it. */
async function deployed(name: string) {
  await psql(server.containerId, `create database ${name} owner trail_owner`);
  const variables = {
    ...variablesOf(server, name),
    ...Object.fromEntries([
      ['KEELWERK_LEDGER', join(ledgerDirectory, 'ledger.log')],
      ['MIRROR_KEY', key],
      ['MIRROR_KEY_ID', 'made-up-key'],
      ['TRAIL_TENANT_DOMAIN', tenantDomain],
    ]),
  };
  await applyMigrations(variables);
  const printed: string[] = [];
  expect(await runSetup(variables, (text) => printed.push(text))).toBe(0);
  expect(printed).toEqual(['{"backends":1,"tenants":1}']);
  return { variables, app: await startReal(variables, 'all') };
}

/** The ops program as the image runs it, in this process: its own runtime beside the app's, the real deployment file and the environment of the app. */
async function ops(variables: Record<string, string>, argv: string[], lines: readonly string[]) {
  const printed: string[] = [];
  const code = await runImport(argv, asLines(lines), (text) => printed.push(text), variables, {
    now: () => importNow,
  });
  return { code, printed: printed.map((text) => JSON.parse(text) as Record<string, unknown>) };
}

describe('the ops program on a real server, with the roles of the compose file, beside the running app', () => {
  let app: Runtime | undefined;
  afterAll(() => app?.stop(1000));

  test('the import, the check-only run and --mark go through the real deployment, and what is recorded stays between runs', async () => {
    const deployment = await deployed('import_real');
    app = deployment.app;
    const { variables } = deployment;
    expect((await ops(variables, ['--check-only'], exportLines)).code).toBe(0);
    const imported = await ops(variables, [], exportLines);
    expect(imported).toMatchObject({
      code: 0,
      printed: [{ imported: true, calls: 13, hourRows: 7 }],
    });
    expect(await ops(variables, [], exportLines)).toMatchObject({
      code: 1,
      printed: [{ code: 'import_recorded' }],
    });
    expect(await ops(variables, ['--mark'], [])).toEqual({ code: 0, printed: [{ seeded: true }] });
    expect(await ops(variables, ['--mark'], [])).toMatchObject({
      code: 1,
      printed: [{ code: 'already_seeded' }],
    });
  });

  test('after a cut import the database is emptied and the same ledger file kept: the app starts, nothing is replayed, and a new import succeeds', async () => {
    const first = await deployed('import_cut');
    const cut = await ops(first.variables, [], edited().slice(0, 20));
    expect(cut).toMatchObject({ code: 1, printed: [{ code: 'no_end' }] });
    await first.app.stop(1000);
    await psql(server.containerId, 'drop database import_cut with (force)');
    const again = await deployed('import_cut');
    try {
      expect((await ops(again.variables, [], exportLines)).code).toBe(0);
    } finally {
      await again.app.stop(1000);
    }
  });

  test('as a process of its own, as T28 runs it, the import ends with exit code 0 for what it did and 1 for a refusal', async () => {
    const deployment = await deployed('import_process');
    const { variables } = deployment;
    try {
      expect(await runProgram(variables, [], exportLines)).toMatchObject({
        code: 0,
        printed: [{ imported: true, calls: 13, hourRows: 7 }],
      });
      expect(await runProgram(variables, [], exportLines)).toMatchObject({
        code: 1,
        printed: [{ code: 'import_recorded' }],
      });
    } finally {
      await deployment.app.stop(1000);
    }
  });

  test('as a process of its own, as T28 runs it, --mark ends with exit code 0 for what it did and 1 for a refusal', async () => {
    const deployment = await deployed('import_mark_process');
    const { variables } = deployment;
    try {
      expect((await ops(variables, [], exportLines)).code).toBe(0);
      expect(await runProgram(variables, ['--mark'], [])).toEqual({
        code: 0,
        printed: [{ seeded: true }],
      });
      expect(await runProgram(variables, ['--mark'], [])).toMatchObject({
        code: 1,
        printed: [{ code: 'already_seeded' }],
      });
    } finally {
      await deployment.app.stop(1000);
    }
  });
});
