import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { TestProject } from 'vitest/node';
import { docker } from './docker.ts';
import { psql } from './psql.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    postgres: PostgresServer;
  }
}

/** The server of this run as the tests reach it: its container, its loopback port and the passwords of its two roles (made up for the run). */
interface PostgresServer {
  readonly containerId: string;
  readonly port: number;
  readonly ownerPassword: string;
  readonly appPassword: string;
}

let containerId: string | undefined;

/** The image and the initdb arguments of the database in the shadow's compose file, the one Dependabot keeps up to date. */
function composeDatabase() {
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

/**
 * Starts the plain PostgreSQL container of the shadow's compose file (its image and initdb arguments,
 * read from the file, data on tmpfs, reachable on the loopback address only) for the tests that need two units
 * open at once; `teardown` stops it by its id at the end (it removes itself). The roles are the shadow's
 * own: an owner that owns the databases and applies the schema, and an application role that is
 * neither superuser nor allowed to bypass row-level security (keelwerk refuses any other).
 */
export async function setup(project: TestProject) {
  const { image, initdb } = composeDatabase();
  const ownerPassword = randomBytes(12).toString('hex');
  const appPassword = randomBytes(12).toString('hex');
  const started = await docker(
    'run',
    '--detach',
    '--rm',
    '--label',
    'trail-next-test=postgres',
    '--env',
    `POSTGRES_PASSWORD=${randomBytes(12).toString('hex')}`,
    '--env',
    `POSTGRES_INITDB_ARGS=${initdb}`,
    '--tmpfs',
    '/var/lib/postgresql:rw',
    '--publish',
    '127.0.0.1::5432',
    image,
  );
  containerId = started;
  try {
    // The image starts a throwaway server first; only the final one answers on the network address.
    // The wait has no count of its own: the guard for hooks (the project's configuration) ends it.
    for (const deadline = Date.now() + project.config.hookTimeout; ; ) {
      try {
        await docker('exec', started, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres');
        break;
      } catch (error) {
        if (Date.now() >= deadline) throw error;
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
    await psql(
      started,
      `create role kw_owner login password '${ownerPassword}' nosuperuser nobypassrls`,
      `create role kw_app login password '${appPassword}' nosuperuser nobypassrls`,
    );
    const port = Number((await docker('port', started, '5432')).split(':').at(-1));
    project.provide('postgres', { containerId: started, port, ownerPassword, appPassword });
  } catch (error) {
    await teardown();
    throw error;
  }
}

/** Stops the container this run started, by its id (the container removes itself). */
export async function teardown() {
  if (containerId !== undefined) await docker('stop', containerId);
  containerId = undefined;
}
