import { describe, expect, test } from 'vitest';
import { changed, config, member, text, withVariable } from './compose-config.ts';
import { requiredVariables, violations } from './compose-rules.ts';

describe('what the compose file shows a deploy: the project, the alias of the database, the capabilities, the restart rules and the variables it requires', () => {
  test('the file holds all of it as pinned', () => {
    expect(violations(config, text)).toEqual([]);
    expect(config.name).toBe('launchway-trail-next');
    expect(config.services.db?.networks).toEqual({ backend: { aliases: ['trail-next-db'] } });
    expect(config.services.db?.cap_add).toEqual([
      'CHOWN',
      'DAC_OVERRIDE',
      'FOWNER',
      'SETGID',
      'SETUID',
    ]);
    expect(config.services.app?.restart).toBe('unless-stopped');
  });

  test.each([
    ['another project name', { ...config, name: 'trail-next' }, 'the project is trail-next'],
    [
      'the database url on the host db',
      withVariable('app', 'KEELWERK_DATA_URL', 'postgres://u:p@db:5432/x'),
      'KEELWERK_DATA_URL names the host db',
    ],
    [
      'the owner url on the host db',
      withVariable('migrate', 'KEELWERK_OWNER_URL', 'postgres://u:p@db:5432/x'),
      'KEELWERK_OWNER_URL names the host db',
    ],
    [
      'the control url on the host db',
      withVariable('setup', 'KEELWERK_CONTROL_URL', 'postgres://u:p@db:5432/x'),
      'KEELWERK_CONTROL_URL names the host db',
    ],
    [
      'the roles step on the host db',
      withVariable('roles', 'PGHOST', 'db'),
      'PGHOST names the host db',
    ],
    [
      'the roles step without its connect limit',
      withVariable('roles', 'PGCONNECT_TIMEOUT', '0'),
      'roles has a connect limit of 0',
    ],
    [
      'a connect limit on the app, which has none',
      withVariable('app', 'PGCONNECT_TIMEOUT', '60'),
      'app has a connect limit of 60',
    ],
    [
      'no alias on the database',
      changed('db', { networks: { backend: null } }),
      'db has aliases on no network',
    ],
    [
      'the alias also on the proxy network',
      changed('db', {
        networks: {
          backend: { aliases: ['trail-next-db'] },
          'launchway-proxy': { aliases: ['trail-next-db'] },
        },
      }),
      'db has aliases on backend, launchway-proxy',
    ],
    [
      'the alias on the app',
      changed('app', { networks: { backend: { aliases: ['trail-next-db'] } } }),
      'app has aliases on backend',
    ],
    [
      'the database on the proxy network instead',
      changed('db', { networks: { 'launchway-proxy': { aliases: ['trail-next-db'] } } }),
      'db is on launchway-proxy',
    ],
    [
      'a capability added to the database',
      changed('db', member('cap_add', [...(config.services.db?.cap_add ?? []), 'NET_ADMIN'])),
      'db adds the capabilities',
    ],
    [
      'a capability dropped from the database list',
      changed('db', member('cap_add', ['CHOWN'])),
      'db adds the capabilities',
    ],
    [
      'the capabilities not dropped on the database',
      changed('db', member('cap_drop', [])),
      'db drops no capability',
    ],
    [
      'a capability added to the app',
      changed('app', member('cap_add', ['CHOWN'])),
      'app adds the capabilities',
    ],
    [
      'the app restarting on failure only',
      changed('app', { restart: 'on-failure' }),
      'app restarts as on-failure',
    ],
    ['the database never restarting', changed('db', { restart: 'no' }), 'db restarts as no'],
  ])('refuses %s', (_name, mutated, message) => {
    expect(violations(mutated, text).join('\n')).toContain(message);
  });

  test('requires exactly the nine variables of the deploy, no other', () => {
    expect(violations(config, `${text}\n    x: \${NEW_SECRET:?set it}`)).toContain(
      'the file requires KEELWERK_MASTER_KEY, MIRROR_KEY, MIRROR_KEY_ID, NEW_SECRET, POSTGRES_PASSWORD, PUBLIC_URL, TRAIL_APP_PASSWORD, TRAIL_OWNER_PASSWORD, TRAIL_TENANT_DOMAIN, TRAIL_TRUSTED_PROXIES',
    );
    expect(requiredVariables).toHaveLength(9);
  });
});
