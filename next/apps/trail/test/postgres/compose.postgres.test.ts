import { describe, expect, inject, test } from 'vitest';
import { type ComposeConfig, textOf, violations } from './compose-rules.ts';
import { composeConfig } from './roles.ts';

const file = new URL('../../../../.launchway/compose.yaml', import.meta.url);
const text = textOf(file);
const config = (await composeConfig(inject('postgres').passwords)) as ComposeConfig;
/** A member of a configuration under the name `docker compose config` prints it by. */
const member = (name: string, value: unknown) => Object.fromEntries([[name, value]]);
const digest = `sha256:${'0'.repeat(64)}`;

/** The shadow's configuration with one change: a service gets `extra`, or the whole file is changed by `edit`. */
const changed = (name: string, extra: object): ComposeConfig => ({
  ...config,
  services: {
    ...config.services,
    [name]: { ...config.services[name], ...extra },
  },
});

describe("the shadow's compose file, which Launchway deploys with trusted mounts on", () => {
  test('holds exactly the five services, the two volumes of the shadow and no other mount, no port, and a cap, an OOM adjustment and one pinned PostgreSQL reference for every service', () => {
    expect(violations(config, text)).toEqual([]);
    expect(Object.keys(config.services).sort()).toEqual(['app', 'db', 'migrate', 'roles', 'setup']);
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
        ['the ledger external', 'ledger', { name: 'trail-next_ledger', external: true }],
        ['the ledger under a name of its own', 'ledger', { name: 'other_ledger' }],
        ['the ledger with another driver', 'ledger', { name: 'trail-next_ledger', driver: 'x' }],
        [
          'the ledger as a bind of a directory',
          'ledger',
          { name: 'trail-next_ledger', ...member('driver_opts', { o: 'bind' }) },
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
