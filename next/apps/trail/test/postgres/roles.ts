import { env } from 'node:process';
import { fileURLToPath } from 'node:url';
import { docker, dockerLogs } from './docker.ts';
import { labelArguments } from './lane.ts';
import type { PostgresServer } from './server.ts';

const composeFile = fileURLToPath(new URL('../../../../.launchway/compose.yaml', import.meta.url));

interface Service {
  readonly image: string;
  readonly entrypoint: readonly string[];
  readonly command: readonly string[];
  readonly environment: Readonly<Record<string, string>>;
  readonly readOnly: boolean;
  readonly capDrop: readonly string[];
  readonly securityOpt: readonly string[];
  readonly tmpfs: readonly string[];
  readonly healthcheck?: { readonly disable?: boolean };
}

/** The names `docker compose config` prints for what `Service` calls readOnly, capDrop and securityOpt. */
type Names = { readonly [Field in 'read_only']?: boolean } & {
  readonly [Field in 'cap_drop' | 'security_opt']?: readonly string[];
};

/** The mirror key the compose file is read with (made up); only `setup` may hold it. */
const mirrorKeyOfTheFile = 'made-up-mirror-key';

/** The environment a compose file of the shadow needs to be read: the variables of its settings. */
const composeEnv = (passwords: Passwords): NodeJS.ProcessEnv =>
  Object.fromEntries([
    ...Object.entries(env),
    ['POSTGRES_PASSWORD', passwords.superuser],
    ['TRAIL_OWNER_PASSWORD', passwords.owner],
    ['TRAIL_APP_PASSWORD', passwords.app],
    ['KEELWERK_MASTER_KEY', 'made-up-master-key'],
    ['MIRROR_KEY', mirrorKeyOfTheFile],
    ['MIRROR_KEY_ID', 'made-up-key-id'],
    ['TRAIL_TENANT_DOMAIN', 'made-up-domain'],
    ['PUBLIC_URL', 'https://made-up-domain'],
    ['TRAIL_TRUSTED_PROXIES', '172.16.0.0/12'],
  ]);

/** The passwords of a server of the tests (made up for the run): its superuser, `trail_owner` and `trail_app`. */
export interface Passwords {
  readonly superuser: string;
  readonly owner: string;
  readonly app: string;
}

/** The shadow's compose file as `docker compose config` reads it, parsed as it is. */
export async function composeConfig(passwords: Passwords) {
  const config = await docker(
    ['compose', '-f', composeFile, 'config', '--format', 'json'],
    composeEnv(passwords),
  );
  return JSON.parse(config) as unknown;
}

/** The services of the shadow's compose file as `docker compose config` reads them. */
export async function composeServices(passwords: Passwords) {
  const { services } = (await composeConfig(passwords)) as {
    services: Record<string, Omit<Service, 'readOnly' | 'capDrop' | 'securityOpt'> & Names>;
  };
  return Object.fromEntries(
    Object.entries(services).map(([name, service]) => [
      name,
      {
        ...service,
        readOnly: service.read_only === true,
        capDrop: service.cap_drop ?? [],
        securityOpt: service.security_opt ?? [],
        tmpfs: service.tmpfs ?? [],
      },
    ]),
  );
}

/**
 * Runs the `roles` service of the shadow's compose file as the file defines it (its image, entrypoint,
 * command, environment and hardening: read-only root, dropped capabilities, security options, tmpfs)
 * against the server `server`, in that container's network, where its host `db` is the
 * loopback address. The passwords reach the container through its environment
 * only (the docker command line names the variables, not their values). Answers the exit code, what
 * the container printed, the command and entrypoint it was created with, and the names of the volumes
 * it held (none: the cluster's directory, where the image declares one, is a tmpfs); the container is removed with them.
 */
export async function runRoles({ containerId, owner, passwords }: PostgresServer) {
  const roles = (await composeServices(passwords)).roles;
  if (roles === undefined) throw new Error("The shadow's compose file has no roles service.");
  const environment = Object.fromEntries([
    ...Object.entries(roles.environment),
    ['PGHOST', '127.0.0.1'],
  ]);
  const created = await docker(
    [
      ...['create', '--network', `container:${containerId}`, ...labelArguments(owner)],
      ...(roles.readOnly ? ['--read-only'] : []),
      ...roles.capDrop.flatMap((capability) => ['--cap-drop', capability]),
      ...roles.securityOpt.flatMap((option) => ['--security-opt', option]),
      ...roles.tmpfs.flatMap((path) => ['--tmpfs', path]),
      ...Object.keys(environment).flatMap((name) => ['--env', name]),
      ...['--entrypoint', roles.entrypoint[0] ?? ''],
      roles.image,
      ...roles.entrypoint.slice(1),
      ...roles.command,
    ],
    { ...env, ...environment },
  );
  try {
    await docker(['start', created]);
    const code = Number(await docker(['wait', created]));
    const output = await dockerLogs(created);
    const inspect = (path: string) => docker(['inspect', '--format', `{{json ${path}}}`, created]);
    const cmd = [
      ...(JSON.parse(await inspect('.Config.Entrypoint')) as string[]),
      ...(JSON.parse(await inspect('.Config.Cmd')) as string[]),
    ];
    const volumes = (
      await docker([
        ...[
          'inspect',
          '--format',
          '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}} {{end}}{{end}}',
        ],
        created,
      ])
    )
      .split(' ')
      .filter((name) => name !== '');
    return { code, output, cmd, volumes };
  } finally {
    await docker(['rm', '--force', '--volumes', created]);
  }
}

/** The services of the compose file that hold the mirror key (read with a made-up one). */
export async function holdersOfMirrorKey(passwords: Passwords) {
  const services = await composeServices(passwords);
  return Object.keys(services)
    .sort()
    .filter((name) => JSON.stringify(services[name]).includes(mirrorKeyOfTheFile));
}
