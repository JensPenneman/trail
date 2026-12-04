import { describe, expect, test } from 'vitest';
import { changed, config, member, text } from './compose-config.ts';
import { type ComposeConfig, violations } from './compose-rules.ts';

const digest = `sha256:${'0'.repeat(64)}`;

describe("the shadow's compose file, which Launchway deploys with trusted mounts on", () => {
  test('holds exactly the seven services, the three volumes of the shadow and no other mount, no port, and a cap, an OOM adjustment and one pinned PostgreSQL reference for every service', () => {
    expect(violations(config, text)).toEqual([]);
    expect(Object.keys(config.services).sort()).toEqual([
      'app',
      'backup',
      'db',
      'migrate',
      'predump',
      'roles',
      'setup',
    ]);
    // the two limits the deploy description stands for: the app's memory and the database's connections
    expect(config.services.app?.mem_limit).toBe(String(1536 * 1024 ** 2));
    expect(config.services.db?.command).toEqual(['postgres', '-c', 'max_connections=200']);
  });

  test.each([
    ['a bind mount', changed('app', { volumes: [{ type: 'bind', source: '/tmp' }] }), 'bind'],
    [
      'an image mount',
      changed('app', { volumes: [{ type: 'image', source: 'postgres' }] }),
      'image',
    ],
    [
      "a volume that is not the shadow's own",
      changed('db', { volumes: [{ type: 'volume', source: 'trail-db' }] }),
      'volume trail-db',
    ],
    ...(
      [
        [
          'the ledger under the name of production’s database volume',
          'ledger',
          { name: 'trail-db' },
        ],
        [
          'the ledger external, under the name of production’s',
          'ledger',
          { name: 'trail-db', external: true },
        ],
        [
          'the ledger with the name of production’s and external false',
          'ledger',
          { name: 'trail-db', external: false },
        ],
        ['the ledger external', 'ledger', { name: 'launchway-trail-next_ledger', external: true }],
        ['the ledger under a name of its own', 'ledger', { name: 'other_ledger' }],
        [
          'the ledger with another driver',
          'ledger',
          { name: 'launchway-trail-next_ledger', driver: 'x' },
        ],
        [
          'the ledger as a bind of a directory',
          'ledger',
          { name: 'launchway-trail-next_ledger', ...member('driver_opts', { o: 'bind' }) },
        ],
        ['the database under the name of production’s', 'db', { name: 'trail-db', external: true }],
        ['the database not external', 'db', { name: 'trail-next-db', external: false }],
        ['the database without its name', 'db', { external: true }],
      ] as const
    ).map(([name, key, entry]): [string, ComposeConfig, string] => [
      name,
      { ...config, volumes: { ...config.volumes, [key]: entry } },
      `volume ${key} is not`,
    ]),
    ['a third volume', { ...config, volumes: { ...config.volumes, more: null } }, 'volumes are'],
    ['a port', changed('app', { ports: [{ target: 3000 }] }), 'publishes a port'],
    [
      'volumes from a container',
      changed('app', member('volumes_from', ['container:x'])),
      'takes volumes',
    ],
    [
      'a service of its own',
      { ...config, services: { ...config.services, extra: {} } },
      'services are',
    ],
    ['no memory cap', changed('setup', member('mem_limit', undefined)), 'setup has no memory cap'],
    [
      'swap beyond the cap',
      changed('db', member('memswap_limit', '2147483648')),
      'db has no memory cap',
    ],
    [
      'a one-shot without the OOM adjustment',
      changed('roles', member('oom_score_adj', 0)),
      'roles has no OOM',
    ],
    [
      'no process limit',
      changed('app', member('pids_limit', undefined)),
      'app has no process limit',
    ],
    [
      'the app waiting for the schema step, not the setup',
      changed('app', {
        ...member('depends_on', {
          db: { condition: 'service_healthy' },
          migrate: { condition: 'service_completed_successfully' },
        }),
      }),
      'app does not wait as',
    ],
    [
      'the setup waiting for the roles, not the schema step',
      changed(
        'setup',
        member('depends_on', { roles: { condition: 'service_completed_successfully' } }),
      ),
      'setup does not wait as',
    ],
    [
      'the schema step waiting for the roles, not the dump before it',
      changed(
        'migrate',
        member('depends_on', { roles: { condition: 'service_completed_successfully' } }),
      ),
      'migrate does not wait as',
    ],
    [
      'the schema step waiting for a dump that is started, not ended',
      changed('migrate', member('depends_on', { predump: { condition: 'service_started' } })),
      'migrate does not wait as',
    ],
    [
      'the dump waiting for nothing',
      changed('predump', member('depends_on', undefined)),
      'predump does not wait as',
    ],
    [
      'the app with the memory cap it had before',
      changed('app', {
        ...member('mem_limit', String(768 * 1024 ** 2)),
        ...member('memswap_limit', String(768 * 1024 ** 2)),
      }),
      'app has no memory cap of 1610612736',
    ],
    [
      'the database with the default connection limit',
      changed('db', member('command', undefined)),
      'db does not run as postgres -c max_connections=200',
    ],
    [
      'the database with another connection limit',
      changed('db', { command: ['postgres', '-c', 'max_connections=100'] }),
      'db does not run as',
    ],
    [
      'the daily dump that never restarts',
      changed('backup', { restart: 'no' }),
      'backup restarts as no',
    ],
    [
      'the dump before the migration run in the daily mode',
      changed('predump', { command: ['x', 'predump', 'daily'] }),
      'predump does not run the script in the mode before-migration',
    ],
    [
      'a capability more on a dump',
      changed('predump', member('cap_add', ['DAC_READ_SEARCH', 'CHOWN'])),
      'predump adds the capabilities',
    ],
    [
      'a dump service on another image',
      changed('backup', { image: 'postgres:18-alpine' }),
      'one PostgreSQL',
    ],
    [
      'the schema step waiting for nothing',
      changed('migrate', member('depends_on', undefined)),
      'migrate does not wait as',
    ],
    [
      'the roles step waiting for a database that is started, not healthy',
      changed('roles', member('depends_on', { db: { condition: 'service_started' } })),
      'roles does not wait as',
    ],
    ['no CPU limit', changed('migrate', { cpus: undefined }), 'migrate has no CPU limit'],
    ['the database by tag only', changed('db', { image: 'postgres:18-alpine' }), 'one PostgreSQL'],
    [
      'another digest in roles',
      changed('roles', { image: `postgres:18-alpine@${digest}` }),
      'one PostgreSQL',
    ],
    ['an image of someone else', changed('app', { image: 'node:26' }), 'not the shadow'],
  ])('refuses %s', (_name, mutated, message) => {
    expect(violations(mutated, text).join('\n')).toContain(message);
  });

  test.each(['extends', 'include', 'volumes_from'])('refuses the word %s in the file', (word) => {
    expect(violations(config, `${text}\n  ${word}: x`)).toContain(`the file uses ${word}`);
  });
});
