import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findPlaintext } from '@keelwerk/testing';
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest';
import { canaryExport } from '../support/coordinate-canaries.ts';
import { tenantDomain } from '../support/tenant-domain.ts';
import { docker, dockerLogs } from './docker.ts';
import { inVolume, makeVolume, runDump } from './dump-run.ts';
import { runProgram } from './ops-process.ts';
import { psqlAs } from './psql-as.ts';
import { applyMigrations, variablesOf } from './real-runtime.ts';
import { composeServices, runRoles } from './roles.ts';
import { type PostgresServer, startServer, stopServer } from './server.ts';
import { stateOf } from './table-state.ts';

// This file runs a server of its own, with statement logging on, through the whole chain of the
// app (roles, migrate, setup and the seed import) in its first case, and the other cases
// run the steps again: the first case is slower than the others of the lane, which share a server.
const secrets = {
  masterKey: randomBytes(32).toString('base64'),
};
// the made-up export with every coordinate replaced by a distinctive value, so that no clock or chance can show one
const coordinates = canaryExport();
let directory = '';
let server: PostgresServer;
let variables: Record<string, string> = {};
let seeded: Awaited<ReturnType<typeof stateOf>>;
let printed: string[] = [];
const database = 'trail_next';
const marker = 'made-up-marker-of-the-log';

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'trail-oneshots-'));
  server = await startServer(inject('owner'), inject('guard'), 1, ['-c', 'log_statement=all']);
});

afterAll(async () => {
  if (server !== undefined) await stopServer(server.containerId);
  await rm(directory, { recursive: true, force: true });
});

describe('the one-shot steps on a server that holds a seeded shadow', () => {
  test('the chain runs in its order on the empty server and ends with the made-up export imported', async () => {
    const roles = await runRoles(server);
    expect(roles.code, roles.output).toBe(0);
    variables = {
      ...variablesOf(server, database),
      ...Object.fromEntries([
        ['KEELWERK_MASTER_KEY', secrets.masterKey],
        ['KEELWERK_LEDGER', join(directory, 'ledger.log')],
        ['TRAIL_TENANT_DOMAIN', tenantDomain],
      ]),
    };
    await applyMigrations(variables);
    const setup = await runProgram(variables, [], [], 'setup');
    expect(setup).toEqual({ code: 0, printed: [{ backends: 1, tenants: 1 }] });
    printed = [JSON.stringify(setup)];
    // the tenant holds the made-up export
    expect((await runProgram(variables, [], coordinates.lines)).code).toBe(0);
    seeded = await stateOf(server, database);
  });

  test('the state to hold still is a real one: the made-up seed is in the tables, the backend, the tenant and its domain, and the roles are there', () => {
    expect(seeded.tables).toBeGreaterThanOrEqual(12);
    expect(seeded.rows).toContain('trail.tracks__seed_import');
    expect(seeded.rows).toContain('kw__control.core__domain');
    expect(seeded.roles).toContain('trail_app');
  });

  test('roles again changes no row, no schema and no role, and the passwords of the run still log in', async () => {
    const again = await runRoles(server);
    expect(again.code, again.output).toBe(0);
    expect(await stateOf(server, database)).toEqual(seeded);
    const login = await psqlAs(
      server.containerId,
      'trail_app',
      server.passwords.app,
      database,
      'select 1',
    );
    expect(login.code, login.printed).toBe(0);
  });

  test('migrate again applies nothing: no row, no schema and no role changes', async () => {
    await applyMigrations(variables);
    expect(await stateOf(server, database)).toEqual(seeded);
  });

  test('setup again makes no backend and no tenant, finds the tenant by its domain, and changes nothing', async () => {
    const again = await runProgram(variables, [], [], 'setup');
    expect(again).toEqual({ code: 0, printed: [{ backends: 0, tenants: 0 }] });
    printed.push(JSON.stringify(again));
    expect(await stateOf(server, database)).toEqual(seeded);
    // the tenant is the one the import filled: the program finds it by the domain alone and says it is recorded
    expect(await runProgram(variables, [], coordinates.lines)).toMatchObject({
      code: 1,
      printed: [{ code: 'import_recorded' }],
    });
  });

  test('setup with another domain exits 1, prints nothing and changes nothing', async () => {
    expect(
      await runProgram(
        { ...variables, ...Object.fromEntries([['TRAIL_TENANT_DOMAIN', 'another-app']]) },
        [],
        [],
        'setup',
      ),
    ).toEqual({ code: 1, printed: [] });
    expect(await stateOf(server, database)).toEqual(seeded);
  });

  test('with every statement logged, no key and no password reaches the database’s log, what the steps printed, or a command line', async () => {
    const asSuperuser = await psqlAs(
      server.containerId,
      'postgres',
      server.passwords.superuser,
      'postgres',
      `select '${marker}'`,
    );
    expect(asSuperuser.code).toBe(0);
    const log = await dockerLogs(server.containerId);
    // statements are logged at all: the marker, and the statements of the steps
    expect(log.includes(marker)).toBe(true);
    expect(/insert into/i.test(log)).toBe(true);
    const secretValues = [
      secrets.masterKey,
      server.passwords.superuser,
      server.passwords.owner,
      server.passwords.app,
    ];
    const cmd = await docker(['inspect', '--format', '{{json .Config.Cmd}}', server.containerId]);
    for (const secret of secretValues) {
      expect(log.includes(secret)).toBe(false);
      expect(cmd.includes(secret)).toBe(false);
      expect(printed.join('\n').includes(secret)).toBe(false);
    }
    // setup printed counts only
    expect(printed).toEqual([
      '{"code":0,"printed":[{"backends":1,"tenants":1}]}',
      '{"code":0,"printed":[{"backends":0,"tenants":0}]}',
    ]);
  });

  test('a dump of the seeded database holds no position, name, address or key in the clear, and its one plain fingerprint of the device token once', async () => {
    const volumes = {
      backups: await makeVolume(server.owner, `oneshots-backups-${server.owner}`),
      ledger: await makeVolume(server.owner, `oneshots-ledger-${server.owner}`),
    };
    const image = (await composeServices(server.passwords)).predump?.image ?? '';
    const taken = await runDump(server, volumes, 'before-migration', {
      database,
      settings: [['BACKUP_NOW', '20261204T120000Z']],
    });
    expect(taken.code, taken.output).toBe(0);
    expect(JSON.parse(taken.output).entries).toBeGreaterThan(10);
    const text = await inVolume(
      image,
      volumes.backups,
      'pg_restore --file=- /v/pre-migrate/trail-20261204T120000Z-unknown.dump',
    );
    expect(text).toContain('COPY');
    const masterKey = Buffer.from(secrets.masterKey, 'base64');
    const canaries = [
      'MadeUpNet',
      'ada@example.test',
      'Ada Example',
      "Ada's phone",
      'ada-phone',
      ...coordinates.canaries,
      secrets.masterKey,
      masterKey.toString('base64url'),
      masterKey.toString('hex'),
    ];
    expect(findPlaintext(text, canaries)).toEqual([]);
    const tokenHash = '2f9a7c238cef00a87a5a3d56101907fa636fd68c44347d32038feabb0f902ab9';
    expect(text.split(tokenHash).length - 1).toBe(1);
  });
});
