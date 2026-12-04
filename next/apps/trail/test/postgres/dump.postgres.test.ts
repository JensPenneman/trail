import { beforeAll, describe, expect, inject, test } from 'vitest';
import { createDatabase } from './budget.ts';
import { inVolume, makeVolume, restoreDump, runDump } from './dump-run.ts';
import { psqlAs } from './psql-as.ts';
import { composeServices } from './roles.ts';

// The dump script of the compose file, run as the file has it (its `predump` service, image, script and
// hardening) against a database of the lane's server that holds a made-up row. The clock of the
// script is given (BACKUP_NOW), so that no case reads the time and none waits.
const server = inject('postgres');
const owner = inject('owner');
const database = 'dumps';
const marker = 'made-up-marker-row';
let image = '';
let count = 0;

/** A pair of fresh volumes for a case: the dumps' and the ledger's, the ledger holding one made-up file owned as the app owns its own (user 1000, mode 644: no capability is added to read it). */
async function fresh(withLedger = true) {
  count += 1;
  const volumes = {
    backups: await makeVolume(owner, `dumps-backups-${owner}-${count}`),
    ledger: await makeVolume(owner, `dumps-ledger-${owner}-${count}`),
  };
  if (withLedger) {
    await inVolume(
      image,
      volumes.ledger,
      'echo made-up-ledger > /v/ledger.log && chown 1000:1000 /v/ledger.log && chmod 644 /v/ledger.log',
      true,
    );
  }
  return volumes;
}
const list = (volume: string, dir: string) =>
  inVolume(image, volume, `ls -1 /v/${dir} 2> /dev/null || true`);

beforeAll(async () => {
  await createDatabase(server.containerId, database);
  const made = await psqlAs(
    server.containerId,
    'trail_owner',
    server.passwords.owner,
    database,
    `create table probe (note text); insert into probe values ('${marker}')`,
  );
  expect(made.code, made.printed).toBe(0);
  image = (await composeServices(server.passwords)).predump?.image ?? '';
});

const at = (day: string, time = '030000') => ['BACKUP_NOW', `${day}T${time}Z`] as const;

describe('the dump before a migration', () => {
  test('writes a dump that can be read back with its rows, a copy of the ledger and one line of counts, and leaves nothing half written', async () => {
    const volumes = await fresh();
    const answer = await runDump(server, volumes, 'before-migration', {
      database,
      settings: [at('20261204', '120000'), ['LAUNCHWAY_COMMIT_SHA_SHORT', 'abc1234']],
    });
    expect(answer.code, answer.output).toBe(0);
    expect(answer.output.trim()).toBe('{"dump":"ok","entries":1,"ledger":1}');
    expect(await list(volumes.backups, 'pre-migrate')).toBe(
      ['trail-20261204T120000Z-abc1234.dump', 'trail-20261204T120000Z-abc1234.ledger.tar'].join(
        '\n',
      ),
    );
    const rows = await inVolume(
      image,
      volumes.backups,
      'pg_restore --data-only --table=probe --file=- /v/pre-migrate/trail-20261204T120000Z-abc1234.dump',
    );
    expect(rows).toContain(marker);
    const tarred = await inVolume(
      image,
      volumes.backups,
      'tar -xOf /v/pre-migrate/trail-20261204T120000Z-abc1234.ledger.tar ./ledger.log',
    );
    expect(tarred).toBe('made-up-ledger');
  });

  test('the dump restores into an empty database of the same server with its rows', async () => {
    const volumes = await fresh();
    const taken = await runDump(server, volumes, 'before-migration', {
      database,
      settings: [at('20261204', '130000'), ['LAUNCHWAY_COMMIT_SHA_SHORT', 'abc1234']],
    });
    expect(taken.code, taken.output).toBe(0);
    await createDatabase(server.containerId, 'restored');
    const restored = await restoreDump(
      server,
      image,
      volumes.backups,
      'pre-migrate/trail-20261204T130000Z-abc1234.dump',
      'restored',
    );
    expect(restored, restored.output).toMatchObject({ code: 0 });
    const read = await psqlAs(
      server.containerId,
      'trail_owner',
      server.passwords.owner,
      'restored',
      'select note from probe',
    );
    expect(read).toEqual({ code: 0, printed: `${marker}\n` });
  });

  test('a database that cannot be reached stops it: exit 1, one line naming the step, no dump, no password in what it printed', async () => {
    const volumes = await fresh();
    const answer = await runDump(server, volumes, 'before-migration', {
      database,
      settings: [at('20261204'), ['PGPORT', '1']],
    });
    expect(answer.code).toBe(1);
    expect(answer.output).toContain('{"dump":"failed","step":"dump"}');
    expect(answer.output).not.toContain(server.passwords.superuser);
    expect(await list(volumes.backups, 'pre-migrate')).toBe('');
  });

  test('a dump that cannot be read back stops it and leaves no file', async () => {
    const volumes = await fresh();
    const answer = await runDump(server, volumes, 'before-migration', {
      database,
      settings: [at('20261204')],
      before: `pg_dump() { printf 'not a dump' > "\${2#--file=}"; }`,
    });
    expect(answer.code).toBe(1);
    expect(answer.output).toContain('{"dump":"failed","step":"read_back"}');
    expect(await list(volumes.backups, 'pre-migrate')).toBe('');
  });

  test('an empty ledger is not copied, and a database that is not there stops it at the dump', async () => {
    const volumes = await fresh(false);
    const answer = await runDump(server, volumes, 'before-migration', {
      database,
      settings: [at('20261204')],
    });
    expect(answer.output.trim()).toBe('{"dump":"ok","entries":1,"ledger":0}');
    const missing = await runDump(server, volumes, 'before-migration', {
      database: 'no_such_database',
      settings: [at('20261205')],
    });
    expect(missing.code).toBe(1);
    expect(missing.output).toContain('"step":"dump"');
  });
});

describe('the daily dump', () => {
  test('once a day, from BACKUP_HOUR on: not before the hour, one dump a day however often it runs, the next day another', async () => {
    const volumes = await fresh();
    const run = (stamp: readonly [string, string]) =>
      runDump(server, volumes, 'once', { database, settings: [stamp, ['BACKUP_HOUR', '5']] });
    expect((await run(at('20261204', '045959'))).output).toBe('');
    expect(await list(volumes.backups, 'daily')).toBe('');
    expect((await run(at('20261204', '050000'))).output.trim()).toBe(
      '{"dump":"ok","entries":1,"ledger":1}',
    );
    expect((await run(at('20261204', '230000'))).output).toBe('');
    expect((await run(at('20261205', '050000'))).code).toBe(0);
    expect(await list(volumes.backups, 'daily')).toBe(
      [
        'trail-20261204T050000Z.dump',
        'trail-20261204T050000Z.ledger.tar',
        'trail-20261205T050000Z.dump',
        'trail-20261205T050000Z.ledger.tar',
      ].join('\n'),
    );
  });

  test('keeps 14 days by the date in the name, never touches a file that is not a dump of the service, and a dump of today is never deleted', async () => {
    const volumes = await fresh();
    await inVolume(
      image,
      volumes.backups,
      [
        'mkdir -p /v/daily',
        'for name in trail-20261118T030000Z.dump trail-20261119T235959Z.ledger.tar trail-20261120T000000Z.dump notes.txt trail-bad.dump; do echo x > /v/daily/$name; done',
      ].join(' && '),
      true,
    );
    const answer = await runDump(server, volumes, 'now', { database, settings: [at('20261204')] });
    expect(answer.code, answer.output).toBe(0);
    expect(await list(volumes.backups, 'daily')).toBe(
      [
        'notes.txt',
        'trail-20261120T000000Z.dump',
        'trail-20261204T030000Z.dump',
        'trail-20261204T030000Z.ledger.tar',
        'trail-bad.dump',
      ].join('\n'),
    );
  });

  test('refuses an hour that is none and a mode that is none, taking nothing', async () => {
    const volumes = await fresh();
    const hour = await runDump(server, volumes, 'once', {
      database,
      settings: [at('20261204'), ['BACKUP_HOUR', '25']],
    });
    expect([hour.code, hour.output.trim()]).toEqual([1, '{"dump":"failed","step":"hour"}']);
    const mode = await runDump(server, volumes, 'sometimes', { database });
    expect([mode.code, mode.output.trim()]).toEqual([1, '{"dump":"failed","step":"mode"}']);
    expect(await list(volumes.backups, 'daily')).toBe('');
  });
});
