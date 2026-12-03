import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { env as hostEnv } from 'node:process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { type DeploymentDefinition, type Runtime, startRuntime } from '@keelwerk/core';
import type { PostgresServer } from './server.ts';

const nextDir = fileURLToPath(new URL('../../../../', import.meta.url));
const run = promisify(execFile);

/** The deployment file's definition for these variables (the file is read where it lies, not compiled with the tests), without the infrastructure entries named in `without`. */
export async function deploymentFor(
  variables: Record<string, string | undefined>,
  without: readonly string[],
) {
  const file = new URL('../../../../.launchway/deployment.ts', import.meta.url);
  const { deploymentOf } = (await import(file.href)) as {
    deploymentOf: (given: typeof variables) => DeploymentDefinition;
  };
  const deployment = deploymentOf(variables);
  return {
    ...deployment,
    infrastructure: deployment.infrastructure.filter(
      (entry) => !without.includes((entry as { id: string }).id),
    ),
  };
}

/** The variables of a process of the shadow on `database` of the server, as its compose file gives them (the three urls, the master key), with the passwords of the roles. */
export const variablesOf = (
  server: PostgresServer,
  database: string,
  passwords = { owner: server.passwords.owner, app: server.passwords.app },
  roles = { owner: 'trail_owner', app: 'trail_app' },
): Record<string, string> => {
  const url = (role: string, password: string) =>
    `postgres://${role}:${password}@127.0.0.1:${server.port}/${database}`;
  return Object.fromEntries([
    ['KEELWERK_OWNER_URL', url(roles.owner, passwords.owner)],
    ['KEELWERK_CONTROL_URL', url(roles.app, passwords.app)],
    ['KEELWERK_DATA_URL', url(roles.app, passwords.app)],
    ['KEELWERK_MASTER_KEY', randomBytes(32).toString('base64')],
  ]);
};

/** What the `migrate` service runs: `keelwerk db apply` on the deployment file, with the three urls. */
export async function applyMigrations(variables: Record<string, string>) {
  await run(
    './node_modules/.bin/keelwerk',
    ['db', 'apply', '--config', '.launchway/deployment.ts'],
    {
      cwd: nextDir,
      env: { ...hostEnv, ...variables },
    },
  );
}

/** Starts a process of the shadow as `keelwerk start` does (`all`) or as the ops program does (`serve`), with no listener; `without` names infrastructure entries to leave out (the erasure worker, for an erasure that stays unfinished). */
export async function startReal(
  variables: Record<string, string | undefined>,
  role: 'all' | 'serve' = 'all',
  without: readonly string[] = [],
): Promise<Runtime> {
  return startRuntime(await deploymentFor(variables, without), {
    role,
    listen: false,
    env: variables,
  });
}
