import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest';
import { runImport } from '../../ops/run-import.ts';
import { edited } from '../support/export-edits.ts';
import { exportLines } from '../support/import-export.ts';
import { setupLines } from '../support/setup-lines.ts';
import { tenantDomain } from '../support/tenant-domain.ts';
import { createDatabase } from './budget.ts';
import { runProgram } from './ops-process.ts';
import { psql } from './psql.ts';
import { applyMigrations, startReal, variablesOf } from './real-runtime.ts';

const server = inject('postgres');
let ledgerDirectory = '';
beforeAll(async () => {
  ledgerDirectory = await mkdtemp(join(tmpdir(), 'trail-import-'));
});
afterAll(() => rm(ledgerDirectory, { recursive: true, force: true }));

async function* asLines(lines: readonly string[]) {
  yield* lines;
}

/** A database of its own, migrated as the `migrate` service does and set up as `setup` does (a backend, a tenant that holds the domain), with the app's process running on it. */
async function deployed(name: string) {
  await createDatabase(server.containerId, name);
  const variables = {
    ...variablesOf(server, name),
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
  return { variables, app: await startReal(variables, 'all') };
}

/** The ops program as the image runs it, in this process: its own runtime beside the app's, the real deployment file and the environment of the app. */
async function ops(variables: Record<string, string>, argv: string[], lines: readonly string[]) {
  const printed: string[] = [];
  const digest = createHash('sha256')
    .update(lines.map((line) => `${line}\n`).join(''))
    .digest('hex');
  const code = await runImport(
    [...argv, '--sha256', digest],
    asLines(lines),
    (text) => printed.push(text),
    variables,
  );
  return { code, printed: printed.map((text) => JSON.parse(text) as Record<string, unknown>) };
}

describe('the ops program on a real server, with the roles of the compose file, beside the running app', () => {
  test('the import and the check-only run go through the real deployment, and what is recorded stays between runs', async () => {
    const { variables, app } = await deployed('import_real');
    try {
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
    } finally {
      await app.stop(1000);
    }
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
});
