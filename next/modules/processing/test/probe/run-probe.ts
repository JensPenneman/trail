/*
 * Probe P0, the driver: `node run-probe.ts <hours> <points> [bytes a position] [ways a tile] [nodes a way]` on this machine, through the test lock.
 * It starts a throwaway PostgreSQL container (the image of the shadow's compose file, data on tmpfs,
 * reachable on the loopback address only, labelled with this process), makes the two roles and a
 * database, seeds made-up hour rows (probe.ts seed), runs ONE pass in a container of the app's
 * limits (768 MiB, no swap on top, one CPU; probe.ts pass) and prints the figures as one JSON line.
 * It removes what it made, also at a signal. It connects to nothing outside this machine.
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import process, { env as hostEnv } from 'node:process';
import { fileURLToPath } from 'node:url';

const print = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`);
const [hours = '36', total = '83000', positionBytes = '0', tileWays = '0', tileVertices = '12'] =
  process.argv.slice(2);
// P0_SCENARIO=worst: the stored stop with dense growth (worst-case.ts), one pass; P0_CAP_MIB: the container's cap.
const given = { ...hostEnv };
const scenario = given.P0_SCENARIO ?? '';
const capMiB = given.P0_CAP_MIB ?? '768';
const owner = String(process.pid);
const nextDir = fileURLToPath(new URL('../../../../', import.meta.url));
const probe = 'modules/processing/test/probe/probe.ts';
const labels = ['--label', 'trail-next-probe=p0', '--label', `trail-next-probe-owner=${owner}`];
const docker = (args: readonly string[], env?: NodeJS.ProcessEnv, input = '') =>
  execFileSync('docker', [...args], {
    encoding: 'utf8',
    env: env ?? hostEnv,
    input,
    stdio: ['pipe', 'pipe', 'inherit'],
  }).trim();

const compose = readFileSync(`${nextDir}.launchway/compose.yaml`, 'utf8').split('\n');
const image = compose
  .find((line) => line.startsWith('    image: postgres:'))
  ?.slice('    image: '.length);
const initdb = compose
  .find((line) => line.startsWith('      POSTGRES_INITDB_ARGS: '))
  ?.slice('      POSTGRES_INITDB_ARGS: '.length);
if (image === undefined || initdb === undefined)
  throw new Error('the compose file has no database image');
const nodeImage = 'node:26.13.1-trixie';
const password = {
  postgres: randomBytes(24).toString('hex'),
  owner: randomBytes(24).toString('hex'),
  app: randomBytes(24).toString('hex'),
};

const removeMine = () => {
  const found = docker([
    'ps',
    '--all',
    '--quiet',
    '--filter',
    `label=trail-next-probe-owner=${owner}`,
  ]);
  for (const id of found.split('\n').filter((line) => line !== ''))
    docker(['rm', '--force', '--volumes', id]);
};
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.once(signal, () => {
    removeMine();
    process.exit(1);
  });
}

/** Runs a node process on this machine and answers its last printed line as JSON. */
function seed(env: NodeJS.ProcessEnv) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const child = spawn(process.execPath, ['--conditions=@keelwerk/source', probe, 'seed'], {
      cwd: nextDir,
      env,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.on('close', (code) =>
      code === 0
        ? resolve(JSON.parse(out.trim().split('\n').at(-1) ?? '{}'))
        : reject(new Error(`seed ended with ${code}`)),
    );
  });
}

try {
  const server = docker([
    ...['run', '--detach', '--rm', ...labels],
    ...[
      '--env',
      `POSTGRES_PASSWORD=${password.postgres}`,
      '--env',
      `POSTGRES_INITDB_ARGS=${initdb}`,
    ],
    ...[
      '--tmpfs',
      '/var/lib/postgresql:rw',
      '--publish',
      '127.0.0.1::5432',
      image,
      '-c',
      'max_connections=300',
    ],
  ]);
  for (let tries = 0; ; tries += 1) {
    try {
      docker(['exec', server, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']);
      break;
    } catch (error) {
      if (tries > 100) throw error;
      execFileSync('sleep', ['0.3']);
    }
  }
  const port = docker(['port', server, '5432']).split(':').at(-1);
  /** Runs the statements (on standard input, one by one) as the superuser; answers the rows, `|` between columns. */
  const psql = (database: string, sql: string) =>
    docker(
      [
        'exec',
        '-i',
        server,
        'psql',
        '-U',
        'postgres',
        '-d',
        database,
        '-v',
        'ON_ERROR_STOP=1',
      ].concat(['-At', '-F', '|']),
      undefined,
      sql,
    );
  psql(
    'postgres',
    `create role trail_owner login password '${password.owner}';
create role trail_app login password '${password.app}';
create database probe owner trail_owner;
revoke all on database probe from public;
grant connect on database probe to trail_app;`,
  );
  const url = (role: string, secret: string, host: string) =>
    `postgres://${role}:${secret}@${host}:${port}/probe`;
  const urls = (host: string) =>
    Object.fromEntries([
      ['P0_OWNER_URL', url('trail_owner', password.owner, host)],
      ['P0_APP_URL', url('trail_app', password.app, host)],
    ]);
  const seeded = await seed({
    ...hostEnv,
    ...urls('127.0.0.1'),
    ...Object.fromEntries([
      ['P0_HOURS', hours],
      ['P0_TOTAL', total],
      ['P0_POSITION_BYTES', positionBytes],
      ['P0_SCENARIO', scenario],
      ['P0_TILE_WAYS', tileWays],
      ['P0_TILE_VERTICES', tileVertices],
    ]),
  });
  if (scenario === 'worst')
    psql('probe', "delete from probe.processing__dirty_range where kind = 'live'");
  const passEnv = {
    ...hostEnv,
    ...urls('host.docker.internal'),
    ...Object.fromEntries([
      ['P0_JOIN', JSON.stringify({ backendId: seeded.backendId, tenantId: seeded.tenantId })],
      ['P0_SCENARIO', scenario],
    ]),
  };
  const passed = docker(
    [
      ...[
        'run',
        '--rm',
        ...labels,
        '--memory',
        `${capMiB}m`,
        '--memory-swap',
        `${capMiB}m`,
        '--cpus',
        '1',
      ],
      ...[
        '--add-host',
        'host.docker.internal:host-gateway',
        '--volume',
        `${nextDir}:/app:ro`,
        '--workdir',
        '/app',
      ],
      ...[
        '--env',
        'P0_OWNER_URL',
        '--env',
        'P0_APP_URL',
        '--env',
        'P0_JOIN',
        '--env',
        'P0_SCENARIO',
      ],
      nodeImage,
      'node',
      '--conditions=@keelwerk/source',
      probe,
      'pass',
    ],
    passEnv,
  );
  const tables = psql(
    'probe',
    "select schemaname || '.' || tablename from pg_tables where schemaname not in ('pg_catalog', 'information_schema') order by 1",
  )
    .split('\n')
    .filter((name) =>
      /processed_hour|segment_day|dirty_range|processing_state|track_hour/.test(name),
    );
  /** Per table: the rows, the bytes on disk (with the table's toast and indexes), and for a table with a sealed `content` its total and largest value in bytes. */
  const figures = Object.fromEntries(
    tables.map((name) => {
      const sealed =
        psql(
          'probe',
          `select count(*) from information_schema.columns where table_schema || '.' || table_name = '${name}' and column_name = 'content'`,
        ) === '1';
      const content = sealed
        ? ', coalesce(sum(octet_length(content)), 0), coalesce(max(octet_length(content)), 0)'
        : '';
      const [rows, disk, sum, max] = psql(
        'probe',
        `select count(*), pg_total_relation_size('${name}')${content} from ${name}`,
      )
        .split('|')
        .map(Number);
      return [
        name,
        {
          rows,
          diskBytes: disk,
          contentBytes: sealed ? sum : undefined,
          largestContentBytes: sealed ? max : undefined,
        },
      ];
    }),
  );
  print({
    hours: Number(hours),
    points: Number(total),
    seed: { rawBytes: seeded.rawBytes, tiles: seeded.tiles, stored: seeded.stored },
    pass: JSON.parse(passed.split('\n').at(-1) ?? '{}'),
    tables: figures,
  });
} finally {
  removeMine();
}
