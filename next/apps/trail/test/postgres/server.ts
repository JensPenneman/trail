import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { maxConnections } from './budget.ts';
import { docker } from './docker.ts';
import { labelArguments } from './lane.ts';
import type { Passwords } from './roles.ts';

/** The image and the initdb arguments of the database in the shadow's compose file, the one Dependabot keeps up to date. */
export function composeDatabase() {
  const compose = readFileSync(
    new URL('../../../../.launchway/compose.yaml', import.meta.url),
    'utf8',
  );
  const image = /^ {4}image: (postgres:\S+)$/m.exec(compose)?.[1];
  const initdb = /^ {6}POSTGRES_INITDB_ARGS: (.+)$/m.exec(compose)?.[1];
  if (image === undefined || initdb === undefined) {
    throw new Error(
      "The database service of the shadow's compose file has no image or no initdb arguments.",
    );
  }
  return { image, initdb };
}

/** A server of the tests as they reach it: its container, the process that owns it, its loopback port and the passwords of its superuser and its two roles (made up). */
export interface PostgresServer {
  readonly containerId: string;
  /** The id of the process whose end removes the container (by its label, see lane.ts). */
  readonly owner: number;
  readonly port: number;
  readonly passwords: Passwords;
}

/** Stops a container this run started, by its id (it removes itself). */
export const stopServer = (containerId: string) => docker(['stop', containerId]);

/**
 * Starts the plain PostgreSQL container of the shadow's compose file (its image and initdb arguments,
 * read from the file, data on tmpfs, reachable on the loopback address only), with a superuser and
 * no other role: the compose file's `roles` service makes those. The server's connection limit is the
 * lane's budget for `workers` test files at once (budget.ts: one for a server that a single file
 * starts); `settings` are further server settings given on its command line (`['-c', 'log_statement=all']`).
 * The wait for it has no count of its own:
 * `deadlineMs`, the guard for hooks, ends it.
 */
export async function startServer(
  owner: number,
  deadlineMs: number,
  workers: number,
  settings: readonly string[] = [],
): Promise<PostgresServer> {
  const { image, initdb } = composeDatabase();
  const passwords = {
    superuser: randomBytes(32).toString('hex'),
    owner: randomBytes(32).toString('hex'),
    app: randomBytes(32).toString('hex'),
  };
  const containerId = await docker([
    ...['run', '--detach', '--rm', ...labelArguments(owner)],
    ...['--env', `POSTGRES_PASSWORD=${passwords.superuser}`],
    ...['--env', `POSTGRES_INITDB_ARGS=${initdb}`],
    ...[
      '--tmpfs',
      '/var/lib/postgresql:rw',
      '--publish',
      '127.0.0.1::5432',
      image,
      ...['-c', `max_connections=${maxConnections(workers)}`, ...settings],
    ],
  ]);
  try {
    // The image starts a throwaway server first; only the final one answers on the network address.
    for (const deadline = Date.now() + deadlineMs; ; ) {
      try {
        await docker(['exec', containerId, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']);
        break;
      } catch (error) {
        if (Date.now() >= deadline) throw error;
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
    const port = Number((await docker(['port', containerId, '5432'])).split(':').at(-1));
    return { containerId, owner, port, passwords };
  } catch (error) {
    await stopServer(containerId);
    throw error;
  }
}
