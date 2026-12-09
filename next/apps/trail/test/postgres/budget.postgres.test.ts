import { readdirSync, readFileSync } from 'node:fs';
import { expect, inject, test } from 'vitest';
import {
  adaptersOfTheDeployment,
  databaseLimit,
  droppingDatabaseLimit,
  maxConnections,
} from './budget.ts';
import { psqlAs } from './psql-as.ts';
import { deploymentFor } from './real-runtime.ts';

// The guards of the lane's connection budget (budget.ts). None of them waits for anything: each reads a fact
// that the arithmetic of the budget stands on, and fails when the fact changes.
const { containerId, passwords } = inject('postgres');
const asSuperuser = async (sql: string) => {
  const answer = await psqlAs(containerId, 'postgres', passwords.superuser, 'postgres', sql);
  expect(answer.code, answer.printed).toBe(0);
  return answer.printed.trim();
};

test("the server runs with the limit the budget computes, and every database of the lane is held to the budget's own", async () => {
  expect(await asSuperuser('show max_connections')).toBe(String(maxConnections(inject('workers'))));
  expect(
    await asSuperuser(
      `select datname || ' ' || datconnlimit from pg_database where not datistemplate and datname <> 'postgres' and datconnlimit <> ${databaseLimit} and datconnlimit <> ${droppingDatabaseLimit}`,
    ),
  ).toBe('');
});

test('only the budget makes a database, so that none is made without its limit', () => {
  const folder = new URL('./', import.meta.url);
  const makers = readdirSync(folder).filter(
    (name) =>
      name.endsWith('.ts') &&
      name !== 'budget.ts' &&
      name !== 'budget.postgres.test.ts' &&
      /create\s+database/i.test(readFileSync(new URL(name, folder), 'utf8')),
  );
  expect(makers).toEqual([]);
});

test('the deployment has the adapters the budget counts, and none names a pool of its own', async () => {
  const { control, placements } = await deploymentFor({}, []);
  const adapters = [control, ...Object.values(placements ?? {})];
  expect(adapters).toHaveLength(adaptersOfTheDeployment);
  expect(adapters.filter((adapter) => 'pool' in adapter)).toEqual([]);
});
