import { describe, expect, inject, test } from 'vitest';
import { tenantDomain } from '../support/tenant-domain.ts';
import { containersOf, startWithFailingDump } from './chain.ts';
import { docker } from './docker.ts';

// The compose file as the platform deploys it, with the dump before the migration made to fail: the
// stack must stop at the dump, and the schema, the setup and the app must not have started.
describe('a dump before the migration that fails', () => {
  test('stops the deploy: no migration runs, nothing after it starts and the database holds no table', async () => {
    const { id, failed } = await startWithFailingDump(inject('owner'), tenantDomain);
    expect(failed).toBe(true);
    const state = async (service: string) => {
      const container = await containersOf(id, service);
      if (container === '') return 'none';
      const status = await docker([
        'inspect',
        '--format',
        '{{.State.Status}} {{.State.ExitCode}}',
        container,
      ]);
      const started = await docker(['inspect', '--format', '{{.State.StartedAt}}', container]);
      return started === '0001-01-01T00:00:00Z' ? 'never started' : status;
    };
    expect({
      roles: await state('roles'),
      predump: await state('predump'),
      migrate: await state('migrate'),
      setup: await state('setup'),
      app: await state('app'),
    }).toEqual({
      roles: 'exited 0',
      predump: 'exited 1',
      migrate: expect.stringMatching(/^(none|never started)$/),
      setup: expect.stringMatching(/^(none|never started)$/),
      app: expect.stringMatching(/^(none|never started)$/),
    });
    const tables = await docker([
      ...[
        'exec',
        await containersOf(id, 'db'),
        'psql',
        '-U',
        'postgres',
        '-d',
        'trail_next',
        '-At',
      ],
      ...[
        '-c',
        "select count(*) from pg_tables where schemaname not in ('pg_catalog', 'information_schema')",
      ],
    ]);
    expect(tables).toBe('0');
  });
});
