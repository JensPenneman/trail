import { randomBytes } from 'node:crypto';
import { env } from 'node:process';
import { fileURLToPath } from 'node:url';
import { docker, dockerLogs } from './docker.ts';
import { labelArguments, labelsOf } from './lane.ts';

const composeFile = fileURLToPath(new URL('../../../../.launchway/compose.yaml', import.meta.url));

/**
 * The limits of the two long commands of the lane, ten times the slowest time measured on 3 Dec 2026
 * (ten cores, load 2.0 to 2.7, the base images on the machine already): the build took 33.7 s with
 * no layer cache and the dependencies fetched, 2.5 s with every layer cached; the start of the chain
 * (roles, migrate, setup, then the app healthy) took 16.3 s on an empty volume and 16.7 s again,
 * every container made anew, on the volume that then held the data. A change in the sources adds
 * about 11 s to the build. A build that takes longer than its limit, or a start that does, fails the run.
 */
const buildLimitMs = 340_000;
const startLimitMs = 170_000;

/** The variables of the shadow's settings, all made up for this run. */
function chainEnv(domain: string) {
  const secrets = Object.fromEntries([
    ['POSTGRES_PASSWORD', randomBytes(32).toString('hex')],
    ['TRAIL_OWNER_PASSWORD', randomBytes(32).toString('hex')],
    ['TRAIL_APP_PASSWORD', randomBytes(32).toString('hex')],
    ['KEELWERK_MASTER_KEY', randomBytes(32).toString('hex')],
    ['TRAIL_TENANT_DOMAIN', domain],
  ]);
  // Settings that are no secret: the address the dashboard is served at, and the edge's network (any range will do here).
  const settings = Object.fromEntries([
    ['PUBLIC_URL', `https://${domain}`],
    ['TRAIL_TRUSTED_PROXIES', '172.16.0.0/12'],
  ]);
  return { secrets, env: { ...env, ...secrets, ...settings } };
}

/**
 * What the lane changes in the file as Launchway has it, as a compose file read from standard input:
 * the image and the database volume carry the names of this run (the file's own are the shadow's,
 * which no test touches), the checks that wait for a healthy service look every two seconds
 * instead of every ten or thirty, and every container, the network, the ledger volume and the
 * image carry the labels of the lane.
 */
function override(id: string, owner: number, failingDump = false) {
  const labels = labelsOf(owner);
  const image = `${id}:image`;
  const built = { image, build: { labels }, labels };
  const checks = { healthcheck: { interval: '2s' } };
  return JSON.stringify({
    services: {
      app: { ...built, ...checks },
      migrate: built,
      setup: built,
      db: { labels, ...checks },
      roles: { labels },
      // the dump before the migration, which a lane may make fail
      predump: { labels, ...(failingDump ? { command: ['exit 1'] } : {}) },
      backup: { labels },
    },
    networks: { backend: { labels } },
    volumes: { db: { name: `${id}-db` }, ledger: { labels }, backups: { labels } },
  });
}

/** What the chain is, as the tests read it: the names of its project, the settings it started with and the line the setup step printed on the first start. */
export interface Chain {
  readonly id: string;
  /** The made-up settings of this run's stack. */
  readonly secrets: Readonly<Record<string, string>>;
  /** What `setup` printed when the stack started on an empty database volume. */
  readonly firstSetup: string;
}

/**
 * A chain whose dump before the migration fails (its command is `exit 1`): the image is built and the
 * stack started as for `startChain`, once; answers the project's name and whether the start failed.
 * The migration, setup and the app must not have started.
 */
export async function startWithFailingDump(owner: number, domain: string) {
  const id = `dumpfails${randomBytes(4).toString('hex')}`;
  const { env: variables } = chainEnv(domain);
  const compose = (limit: number, ...args: string[]) =>
    docker(['compose', '-p', id, '-f', composeFile, '-f', '-', ...args], variables, {
      input: override(id, owner, true),
      timeout: limit,
    });
  await docker(['volume', 'create', ...labelArguments(owner), `${id}-db`]);
  await compose(buildLimitMs, 'build', '--quiet');
  const failed = await compose(
    startLimitMs,
    ...['up', '--detach', '--wait', '--wait-timeout', String(startLimitMs / 1000 - 10)],
  ).then(
    () => false,
    () => true,
  );
  return { id, failed };
}

/** The services of one chain's project, found by the labels compose gives its containers. */
export const containersOf = async (id: string, service: string) =>
  (
    await docker([
      ...['ps', '--all', '--quiet'],
      ...['--filter', `label=com.docker.compose.project=${id}`],
      ...['--filter', `label=com.docker.compose.service=${service}`],
    ])
  ).trim();

/**
 * The whole chain as Launchway starts it, from the shadow's own compose file: its image is built,
 * then `up --detach --wait ...` (the flags of its agent) starts roles, migrate, setup, the database
 * and the app on an empty database volume of its own; then once more with every container made
 * again, on the volume that now holds the data. The build and each start have a limit of their own.
 * Everything it makes carries the labels of the lane, so `removeOwned` finds it; a failure leaves
 * that to the caller.
 */
export async function startChain(owner: number, domain: string): Promise<Chain> {
  const id = `shadowchain${randomBytes(4).toString('hex')}`;
  const { secrets, env: variables } = chainEnv(domain);
  const compose = (limit: number, ...args: string[]) =>
    docker(['compose', '-p', id, '-f', composeFile, '-f', '-', ...args], variables, {
      input: override(id, owner),
      timeout: limit,
    });
  const up = (...more: string[]) =>
    compose(
      startLimitMs,
      ...['up', '--detach', '--wait', '--wait-timeout', String(startLimitMs / 1000 - 10)],
      ...['--remove-orphans', '--timeout', '60', ...more],
    );
  await docker(['volume', 'create', ...labelArguments(owner), `${id}-db`]);
  await compose(buildLimitMs, 'build', '--quiet');
  await up();
  const firstSetup = (await dockerLogs(await containersOf(id, 'setup'))).trim();
  await up('--force-recreate');
  return { id, secrets, firstSetup };
}
