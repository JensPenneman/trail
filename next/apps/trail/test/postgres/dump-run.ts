import { env } from 'node:process';
import { docker, dockerLogs } from './docker.ts';
import { labelArguments } from './lane.ts';
import { composeServices } from './roles.ts';
import type { PostgresServer } from './server.ts';

/** What compose writes `$` as in a file it prints: the script of the dump service, as the container runs it. */
const unescaped = (text: string) => text.replaceAll('$$', '$');

/** What a dump step is run with: the database, further variables, shell text that runs first, and (for a service that must restart) its restart policy. */
interface DumpOptions {
  readonly database?: string;
  readonly settings?: readonly (readonly [string, string])[];
  readonly before?: string;
  readonly restart?: string;
}

/**
 * Makes (does not start) a container of the compose file's dump service `service` (`predump` or
 * `backup`), its script and image as the file has them, in the mode `mode` (the last word of its
 * command, as `backup` runs `daily`), against `server`'s database, in that server's network, with the
 * backups in the volume `backups` and the ledger in the volume `ledger`. `settings` are further
 * variables (the clock of the script, the hour, a wrong password); `before` is shell text that runs
 * first (a function that stands in for a tool). Answers the container's id and the image.
 */
async function createDump(
  server: PostgresServer,
  volumes: { readonly backups: string; readonly ledger: string },
  service: 'predump' | 'backup',
  mode: string,
  { database = 'trail_next', settings = [], before = '', restart }: DumpOptions = {},
) {
  const config = (await composeServices(server.passwords))[service];
  if (config === undefined) throw new Error(`The shadow's compose file has no ${service} service.`);
  const environment = Object.fromEntries([
    ...Object.entries(config.environment),
    ['PGHOST', '127.0.0.1'],
    ['PGDATABASE', database],
    ...settings,
  ]);
  const [script = '', name = service] = config.command;
  const created = await docker(
    [
      ...[
        'create',
        '--network',
        `container:${server.containerId}`,
        ...labelArguments(server.owner),
      ],
      ...(restart === undefined ? [] : ['--restart', restart]),
      ...(config.readOnly ? ['--read-only'] : []),
      ...config.capDrop.flatMap((capability) => ['--cap-drop', capability]),
      ...config.capAdd.flatMap((capability) => ['--cap-add', capability]),
      ...config.securityOpt.flatMap((option) => ['--security-opt', option]),
      ...config.tmpfs.flatMap((path) => ['--tmpfs', path]),
      ...['--volume', `${volumes.backups}:/backups`],
      ...['--volume', `${volumes.ledger}:/var/lib/keelwerk/ledger:ro`],
      ...Object.keys(environment).flatMap((variable) => ['--env', variable]),
      ...['--entrypoint', config.entrypoint[0] ?? ''],
      config.image,
      ...config.entrypoint.slice(1),
      `${before}\n${unescaped(script)}`,
      name,
      mode,
    ],
    { ...env, ...environment },
  );
  return { created, image: config.image };
}

/**
 * Runs the compose file's `predump` service (or, with `service`, its `backup` service) as
 * `createDump` makes it, and waits for it to end. Answers the exit code and what the container printed,
 * standard output and error together.
 */
export async function runDump(
  server: PostgresServer,
  volumes: { readonly backups: string; readonly ledger: string },
  mode: string,
  options: DumpOptions = {},
) {
  const { created, image } = await createDump(server, volumes, 'predump', mode, options);
  try {
    await docker(['start', created]);
    const code = Number(await docker(['wait', created]));
    return { code, output: await dockerLogs(created), image };
  } finally {
    await docker(['rm', '--force', '--volumes', created]);
  }
}

/**
 * Starts the compose file's `backup` service in daily mode with its restart policy, as the file has it,
 * and does not wait: it runs until the caller removes it. Answers the container's id.
 */
export async function startDaily(
  server: PostgresServer,
  volumes: { readonly backups: string; readonly ledger: string },
  options: DumpOptions = {},
) {
  const { created } = await createDump(server, volumes, 'backup', 'daily', {
    ...options,
    restart: 'unless-stopped',
  });
  await docker(['start', created]);
  return created;
}

/** A volume of the lane (labelled, so that the end of the run removes it). */
export async function makeVolume(owner: number, name: string) {
  await docker(['volume', 'create', ...labelArguments(owner), name]);
  return name;
}

/** Runs shell text in a container of `image` with the volume `volume` at /v (read only unless `write`); answers what it printed. */
export const inVolume = (image: string, volume: string, script: string, write = false) =>
  docker([
    ...['run', '--rm', '--entrypoint', 'sh', '--volume', `${volume}:/v${write ? '' : ':ro'}`],
    ...[image, '-c', script],
  ]);

/** Restores the dump `file` of the volume `volume` into the database `database` of `server`, as the superuser, the roles being there (the guide's restore command); answers the exit code and what was printed. */
export async function restoreDump(
  server: PostgresServer,
  image: string,
  volume: string,
  file: string,
  database: string,
) {
  const created = await docker(
    [
      ...[
        'create',
        '--network',
        `container:${server.containerId}`,
        ...labelArguments(server.owner),
      ],
      ...['--volume', `${volume}:/v:ro`],
      ...['--env', 'PGHOST=127.0.0.1', '--env', 'PGUSER=postgres', '--env', 'PGPASSWORD'],
      ...['--entrypoint', 'pg_restore', image],
      ...[`--dbname=${database}`, `/v/${file}`],
    ],
    { ...env, ...Object.fromEntries([['PGPASSWORD', server.passwords.superuser]]) },
  );
  try {
    await docker(['start', created]);
    const code = Number(await docker(['wait', created]));
    return { code, output: await dockerLogs(created) };
  } finally {
    await docker(['rm', '--force', '--volumes', created]);
  }
}
