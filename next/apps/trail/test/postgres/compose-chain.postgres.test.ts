import { createHash } from 'node:crypto';
import { describe, expect, inject, test } from 'vitest';
import { tenantDomain } from '../support/tenant-domain.ts';
import { containersOf } from './chain.ts';
import { memoryCaps, processLimits } from './compose-rules.ts';
import { docker, dockerLogs } from './docker.ts';
import { labelsOf } from './lane.ts';

// The whole stack of the shadow as Launchway starts it, which the lane's global setup built and
// started (twice: on an empty volume and again, every container made anew, on the volume that
// then held the data). The cases only read it.
const chain = inject('chain');
const services = Object.keys(memoryCaps);

/** One field of the one container of a service: `docker inspect --format` with a single field, never the container's configuration as a whole. */
async function field(service: string, path: string) {
  return docker(['inspect', '--format', `{{${path}}}`, await containersOf(chain.id, service)]);
}

/** What every container of the project reads back: the cap, the swap limit, the process limit, the CPU limit, the OOM adjustment, whether it was killed for memory, and its restarts. */
async function readBack(service: string) {
  return {
    memory: Number(await field(service, '.HostConfig.Memory')),
    swap: Number(await field(service, '.HostConfig.MemorySwap')),
    processes: Number(await field(service, '.HostConfig.PidsLimit')),
    cpus: Number(await field(service, '.HostConfig.NanoCpus')),
    adjustment: Number(await field(service, '.HostConfig.OomScoreAdj')),
    killed: await field(service, '.State.OOMKilled'),
    restarts: Number(await field(service, '.RestartCount')),
  };
}

/** When a service's container started and when it ended (empty for one that still runs), in nanoseconds since the epoch: an order of events, not a duration. */
async function span(service: string) {
  const time = async (path: string) =>
    (await field(service, `.State.${path}`)) === '0001-01-01T00:00:00Z'
      ? Number.POSITIVE_INFINITY
      : Temporal.Instant.from(await field(service, `.State.${path}`)).epochNanoseconds;
  return { started: await time('StartedAt'), ended: await time('FinishedAt') };
}

describe('the whole compose chain, as the platform deploys it', () => {
  test('roles, migrate and setup ended with 0, the database and the app are running and healthy', async () => {
    const state = async (service: string) =>
      `${await field(service, '.State.Status')} ${await field(service, '.State.ExitCode')}`;
    expect({
      roles: await state('roles'),
      migrate: await state('migrate'),
      setup: await state('setup'),
      db: [await state('db'), await field('db', '.State.Health.Status')],
      app: [await state('app'), await field('app', '.State.Health.Status')],
    }).toEqual({
      roles: 'exited 0',
      migrate: 'exited 0',
      setup: 'exited 0',
      db: ['running 0', 'healthy'],
      app: ['running 0', 'healthy'],
    });
  });

  test('each step started only when the one before it had ended: roles, then migrate, then setup, then the app', async () => {
    const [roles, migrate, setup, app] = await Promise.all(
      ['roles', 'migrate', 'setup', 'app'].map(span),
    );
    expect(roles?.ended).toBeLessThanOrEqual(migrate?.started ?? 0);
    expect(migrate?.ended).toBeLessThanOrEqual(setup?.started ?? 0);
    expect(setup?.ended).toBeLessThanOrEqual(app?.started ?? 0);
  });

  test.each(services)(
    '%s shows its cap, its swap limit, its process limit, its CPU limit and its OOM adjustment, and was not killed or restarted',
    async (service) => {
      const cap = memoryCaps[service];
      expect(await readBack(service)).toEqual({
        memory: cap,
        swap: cap,
        processes: processLimits[service],
        cpus: 1_000_000_000,
        adjustment: 1000,
        killed: 'false',
        restarts: 0,
      });
    },
  );

  test('the database was made on an empty volume and started again on the kept one with only five capabilities, and answers to its alias on the backend network alone', async () => {
    expect(await field('db', 'json .HostConfig.CapDrop')).toBe('["ALL"]');
    expect(JSON.parse(await field('db', 'json .HostConfig.CapAdd')).sort()).toEqual([
      'CAP_CHOWN',
      'CAP_DAC_OVERRIDE',
      'CAP_FOWNER',
      'CAP_SETGID',
      'CAP_SETUID',
    ]);
    const networks = await field(
      'db',
      'range $name, $one := .NetworkSettings.Networks}}{{$name}} {{json $one.Aliases}} {{end',
    );
    expect(networks.trim()).toMatch(
      new RegExp(`^${chain.id}_backend \\[[^\\]]*"trail-next-db"[^\\]]*\\]$`),
    );
  });

  test('setup made the backend and the tenant on the first start and nothing on the second', async () => {
    expect(chain.firstSetup).toBe('{"backends":1,"tenants":1}');
    const second = await dockerLogs(await containersOf(chain.id, 'setup'));
    expect(second.trim()).toBe('{"backends":0,"tenants":0}');
  });

  test('the ops programs of the app container find the tenant by the domain of its environment', async () => {
    const app = await containersOf(chain.id, 'app');
    // An import of nothing finds and enters the tenant, then refuses the stream for its missing end:
    // a tenant it could not find would be refused as no_tenant. Nothing is written.
    const refused = await docker([
      'exec',
      app,
      'node',
      'apps/trail/ops/import.ts',
      '--sha256',
      createHash('sha256').digest('hex'),
    ]).then(
      () => undefined,
      (error: { stdout: string }) => JSON.parse(error.stdout) as unknown,
    );
    expect(refused).toMatchObject({ code: 'no_end' });
  });

  test('the app serves the API the deployment configured: its liveness, its health with the database, and its configuration with the public address of the environment', async () => {
    const app = await containersOf(chain.id, 'app');
    // A request as the proxy sends it: the host name of the tenant, from inside the container.
    const script = `
      const { get } = require('node:http');
      const ask = (path) => new Promise((resolve, reject) => get(
        { host: '127.0.0.1', port: process.env.PORT, path, headers: { host: process.argv[1] } },
        (answer) => { let body = ''; answer.on('data', (chunk) => { body += chunk; });
          answer.on('end', () => resolve({ status: answer.statusCode, body: JSON.parse(body) })); },
      ).on('error', reject));
      Promise.all(['/api/health/live', '/api/health', '/api/config']).then(
        (paths) => Promise.all(paths.map(ask)),
      ).then((answers) => console.log(JSON.stringify(answers)));`;
    const answers = JSON.parse(await docker(['exec', app, 'node', '-e', script, tenantDomain])) as {
      status: number;
      body: Record<string, unknown>;
    }[];
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
    expect(answers[0]?.body).toMatchObject({ status: 'ok' });
    expect(answers[1]?.body).toMatchObject({ status: 'ok', db: 'ok' });
    expect(answers[2]?.body).toMatchObject({ publicUrl: `https://${tenantDomain}` });
  });

  test('no setting is in a log or a command of any container', async () => {
    const secrets = Object.entries(chain.secrets)
      .filter(([name]) => name !== 'TRAIL_TENANT_DOMAIN')
      .map(([, value]) => value);
    for (const service of services) {
      const container = await containersOf(chain.id, service);
      const log = await dockerLogs(container);
      const cmd = await docker(['inspect', '--format', '{{json .Config.Cmd}}', container]);
      for (const secret of secrets) {
        expect(log.includes(secret), `${service} log`).toBe(false);
        expect(cmd.includes(secret), `${service} command`).toBe(false);
      }
    }
  });

  test('the containers mount exactly two volumes, both named: the database volume of the run and the project’s ledger', async () => {
    const mounted = new Set<string>();
    for (const service of services) {
      const names = await docker([
        ...[
          'inspect',
          '--format',
          '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}} {{end}}{{end}}',
        ],
        await containersOf(chain.id, service),
      ]);
      for (const name of names.split(' ').filter((one) => one !== '')) mounted.add(name);
    }
    expect([...mounted].sort()).toEqual([`${chain.id}-db`, `${chain.id}_ledger`]);
  });

  test('every container, the network, both volumes and the image carry the labels of the lane and of its owner', async () => {
    const labels = Object.entries(labelsOf(inject('owner'))).flatMap(([name, value]) => [
      ...['--filter', `label=${name}=${value}`],
    ]);
    const count = async (command: string[], ...filters: string[]) =>
      (await docker([...command, '--quiet', ...filters])).split('\n').filter(Boolean).length;
    const project = ['--filter', `label=com.docker.compose.project=${chain.id}`];
    for (const [what, command, own, expected] of [
      ['containers', ['ps', '--all'], project, services.length],
      ['networks', ['network', 'ls'], project, 1],
      ['the ledger volume', ['volume', 'ls'], project, 1],
      ['the database volume', ['volume', 'ls'], ['--filter', `name=${chain.id}-db`], 1],
      ['the image', ['image', 'ls'], ['--filter', `reference=${chain.id}:image`], 1],
    ] as const) {
      expect(await count([...command], ...own), what).toBe(expected);
      expect(await count([...command], ...own, ...labels), what).toBe(expected);
    }
  });
});
