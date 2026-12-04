import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest';
import { exportClient } from '../../ops/export-connection.ts';
import { oldData, oldSchema } from '../support/old-database.ts';
import { oldMapSql } from '../support/old-map.ts';
import { setupLines } from '../support/setup-lines.ts';
import { tenantDomain } from '../support/tenant-domain.ts';
import { createDatabase } from './budget.ts';
import { runProgram } from './ops-process.ts';
import { applyMigrations, startReal, variablesOf } from './real-runtime.ts';

const server = inject('postgres');
let directory = '';
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'trail-export-pg-'));
});
afterAll(() => rm(directory, { recursive: true, force: true }));

/** Where a connection to `database` goes, as the role that owns it or as the server's superuser. */
const target = (database: string, as: 'owner' | 'superuser' = 'owner') => ({
  host: '127.0.0.1',
  port: server.port,
  database,
  user: as === 'owner' ? 'trail_owner' : 'postgres',
  password: as === 'owner' ? server.passwords.owner : server.passwords.superuser,
});
/** The same as the standard variables a program reads. */
const variables = (database: string) => {
  const { host, port, user, password } = target(database);
  return Object.fromEntries([
    ['PGHOST', host],
    ['PGPORT', String(port)],
    ['PGUSER', user],
    ['PGPASSWORD', password],
    ['PGDATABASE', database],
  ]) as Record<string, string>;
};

/** Runs statements on a database on a connection of their own, which is closed after. */
async function withClient<T>(config: pg.ClientConfig, use: (client: pg.Client) => Promise<T>) {
  const client = new pg.Client(config);
  await client.connect();
  try {
    return await use(client);
  } finally {
    await client.end();
  }
}

/** A database of its own with the current app's tables and made-up rows, no session left on it. */
async function oldDatabase(name: string) {
  await createDatabase(server.containerId, name);
  await withClient(target(name), async (client) => {
    await client.query(oldSchema);
    await client.query(oldData(300));
  });
}

/** What the server says of a database: sessions opened since its statistics began, and sessions open now. */
const sessionsOf = (name: string) =>
  withClient(target('postgres', 'superuser'), async (client) => {
    const { rows } = await client.query<{ sessions: string; open: string }>(
      'select sessions::text as sessions, numbackends::text as open from pg_stat_database where datname = $1',
      [name],
    );
    return { sessions: Number(rows[0]?.sessions), open: Number(rows[0]?.open) };
  });

/** Waits until the server holds no session on the database: it closes a backend a moment after the client's last message, and the wait ends with the guard. */
async function untilNoSession(name: string) {
  for (const deadline = Date.now() + inject('guard'); ; ) {
    if ((await sessionsOf(name)).open === 0) return;
    if (Date.now() >= deadline) throw new Error('a session stayed open');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

describe('the export program on a real server', () => {
  test('one session for the whole run, none left after it, and the file with its checksum is all it writes', async () => {
    await oldDatabase('old_one');
    const out = join(directory, 'one.jsonl');
    const before = await sessionsOf('old_one');
    const run = await runProgram(variables('old_one'), ['--out', out], [], 'export');
    expect(run).toMatchObject({ code: 0, printed: [{ exported: true }] });
    await untilNoSession('old_one');
    expect((await sessionsOf('old_one')).sessions - before.sessions).toBe(1);
    expect((await readFile(`${out}.sha256`, 'utf8')).split(' ')[0]).toBe(
      (run.printed[0] as { sha256: string }).sha256,
    );
    expect((await readdir(directory)).filter((name) => name.startsWith('one.'))).toEqual([
      'one.jsonl',
      'one.jsonl.sha256',
    ]);
  });

  test('the session it opens is read-only: a write is refused by the server', async () => {
    await oldDatabase('old_readonly');
    const client = exportClient(target('old_readonly'));
    await client.connect();
    try {
      await expect(client.query('delete from users')).rejects.toMatchObject({ code: '25006' });
      await expect(client.query('update devices set name = name')).rejects.toMatchObject({
        code: '25006',
      });
    } finally {
      await client.end();
    }
    const { rows } = await withClient(target('old_readonly'), (other) =>
      other.query<{ n: string }>('select count(*)::text as n from users'),
    );
    expect(rows[0]?.n).toBe('2');
  });

  test('while another session of the same role is open the export is refused, and it goes once that session ends', async () => {
    await oldDatabase('old_busy');
    const out = join(directory, 'busy.jsonl');
    const busy = new pg.Client(target('old_busy'));
    await busy.connect();
    const refused = await runProgram(variables('old_busy'), ['--out', out], [], 'export');
    await busy.end();
    expect(refused).toEqual({ code: 1, printed: [{ code: 'app_connected' }] });
    await untilNoSession('old_busy');
    expect(await runProgram(variables('old_busy'), ['--out', out], [], 'export')).toMatchObject({
      code: 0,
    });
  });

  test('a database error prints its code only, and leaves no file and no session', async () => {
    await createDatabase(server.containerId, 'old_empty');
    const out = join(directory, 'empty.jsonl');
    const run = await runProgram(variables('old_empty'), ['--out', out], [], 'export');
    expect(run).toEqual({ code: 1, printed: [{ code: 'failed', sqlstate: '42P01' }] });
    expect((await readdir(directory)).filter((name) => name.startsWith('empty.'))).toEqual([]);
    await untilNoSession('old_empty');
  });
});

describe('the whole way on a real server: export, then the import program as a process of its own', () => {
  test('the import ends with exit code 0, holds no session after it, and a second run is refused', async () => {
    await oldDatabase('old_way');
    const out = join(directory, 'way.jsonl');
    expect(await runProgram(variables('old_way'), ['--out', out], [], 'export')).toMatchObject({
      code: 0,
    });
    const database = 'new_way';
    await createDatabase(server.containerId, database);
    const environment = {
      ...variablesOf(server, database),
      ...Object.fromEntries([
        ['KEELWERK_LEDGER', join(directory, 'ledger.log')],
        ['TRAIL_TENANT_DOMAIN', tenantDomain],
      ]),
    };
    await applyMigrations(environment);
    expect(await setupLines(environment)).toMatchObject({ code: 0 });
    // the app is not running: an operator's program is never assumed to run beside another one
    await untilNoSession(database);
    const imported = await runProgram(environment, ['--file', out], []);
    expect(imported).toMatchObject({ code: 0, printed: [{ imported: true }] });
    await untilNoSession(database);
    expect(await runProgram(environment, ['--file', out], [])).toMatchObject({
      code: 1,
      printed: [{ code: 'import_recorded' }],
    });
    await untilNoSession(database);
    // startReal is how the lane's other tests start the app; one start after the import shows it left a usable database
    const app = await startReal(environment, 'all');
    await app.stop(1000);
  });
});

describe('the map export and the map import as processes of their own on a real server', () => {
  test('each holds one session for its run and none after it, and a second import changes nothing', async () => {
    await oldDatabase('old_map');
    await withClient(target('old_map'), (client) => client.query(oldMapSql));
    const out = join(directory, 'map.jsonl');
    const before = await sessionsOf('old_map');
    const exported = await runProgram(variables('old_map'), ['--out', out], [], 'map-export');
    expect(exported).toMatchObject({
      code: 0,
      printed: [{ exported: true, counts: { tile: 2, way: 3, poi: 1 } }],
    });
    await untilNoSession('old_map');
    expect((await sessionsOf('old_map')).sessions - before.sessions).toBe(1);

    const database = 'new_map';
    await createDatabase(server.containerId, database);
    const environment = {
      ...variablesOf(server, database),
      ...Object.fromEntries([
        ['KEELWERK_LEDGER', join(directory, 'map-ledger.log')],
        ['TRAIL_TENANT_DOMAIN', tenantDomain],
      ]),
    };
    await applyMigrations(environment);
    expect(await setupLines(environment)).toMatchObject({ code: 0 });
    await untilNoSession(database);
    expect(await runProgram(environment, ['--file', out], [], 'map-import')).toMatchObject({
      code: 0,
      printed: [{ imported: true, tile: 2, created: 2, replaced: 0, unchanged: 0 }],
    });
    await untilNoSession(database);
    expect(await runProgram(environment, ['--file', out], [], 'map-import')).toMatchObject({
      code: 0,
      printed: [{ imported: true, created: 0, replaced: 0, unchanged: 2 }],
    });
    await untilNoSession(database);
  });
});
