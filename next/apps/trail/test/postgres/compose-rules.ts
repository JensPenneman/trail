import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

type ServiceConfig = {
  readonly image?: string;
  readonly volumes?: readonly { readonly type: string; readonly source?: string }[];
  readonly ports?: readonly unknown[];
  readonly cpus?: number;
} & { readonly [Field in 'mem_limit' | 'memswap_limit']?: string | number } & {
  readonly [Field in 'volumes_from']?: readonly unknown[];
} & { readonly [Field in 'oom_score_adj' | 'pids_limit']?: number } & {
  readonly [Field in 'depends_on']?: Readonly<Record<string, { readonly condition?: string }>>;
} & { readonly [Field in 'cap_add' | 'cap_drop']?: readonly string[] } & {
  readonly restart?: string;
  readonly command?: readonly string[];
  readonly environment?: Readonly<Record<string, string>>;
  readonly networks?: Readonly<Record<string, { readonly aliases?: readonly string[] } | null>>;
};

/**
 * The three volumes of the shadow as `docker compose config` prints them, with everything that decides
 * which volume Docker mounts: the database's (made once by hand, outside the project, under a name
 * of its own), keelwerk's ledger and the dumps (the project's own, named by the project
 * `launchway-trail-next`; no external setting, no driver and no option of any other kind passes).
 */
const volumes = {
  db: { external: true, name: 'trail-next-db' },
  ledger: { name: 'launchway-trail-next_ledger' },
  backups: { name: 'launchway-trail-next_backups' },
};
/** The project's name, Launchway's own for the app (a run by hand lands on it, never on production's), and the one name the database answers to on the backend network (`db` is also the name of other apps' databases). */
const project = 'launchway-trail-next';
const databaseAlias = 'trail-next-db';
/** What the database keeps of the capabilities (the rest are dropped): what the image's entrypoint and initdb need. */
const databaseCapabilities = ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'SETGID', 'SETUID'];
/** The services that dump: they keep the one capability that reads the ledger the app wrote, and only they hold the dump variables. */
const dumpers = ['predump', 'backup'];
/** The mode of the dump script each dumping service runs (its last argument). */
const dumpModes: Readonly<Record<string, string>> = {
  predump: 'before-migration',
  backup: 'daily',
};
/** The connection limit of the database server: what the connection arithmetic of the deploy description counts against. */
const connectionLimit = 200;
/** The words of the database's command line: the server and its one setting. */
const databaseCommand = ['postgres', '-c', `max_connections=${connectionLimit}`];
/** The restart rule of each service: the app and the database come back by themselves after the host restarts; a one-shot never. */
const restarts = {
  app: 'unless-stopped',
  backup: 'unless-stopped',
  db: 'unless-stopped',
  predump: 'no',
  migrate: 'no',
  roles: 'no',
  setup: 'no',
};
/** What each service waits for, and how: the order of a deploy (the database, its roles, the schema, the setup, the app). */
const waits = { healthy: 'service_healthy', ended: 'service_completed_successfully' };
const order: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  db: {},
  backup: { roles: waits.ended },
  roles: { db: waits.healthy },
  predump: { roles: waits.ended },
  migrate: { predump: waits.ended },
  setup: { migrate: waits.ended },
  app: { db: waits.healthy, setup: waits.ended },
};
/** The one image reference of PostgreSQL, by digest. */
const postgres = /^postgres:[\w.-]+@sha256:[0-9a-f]{64}$/;

/** The names of the variables the file requires of its deploy (`:?`): a change in them is a change in what the deploy needs. */
export const requiredVariables = [
  'KEELWERK_MASTER_KEY',
  'POSTGRES_PASSWORD',
  'PUBLIC_URL',
  'TRAIL_APP_PASSWORD',
  'TRAIL_OWNER_PASSWORD',
  'TRAIL_TENANT_DOMAIN',
  'TRAIL_TRUSTED_PROXIES',
];

/** The parts of `docker compose config --format json` that the rules read (the names of its members as it prints them). */
export interface ComposeConfig {
  readonly name?: string;
  readonly services: Readonly<Record<string, ServiceConfig>>;
  readonly volumes?: Readonly<Record<string, unknown>>;
}
/** The most processes (threads too) each service may hold: ten times what a one-shot holds (a node program 7 to 12, measured on 3 Dec 2026) and at least eight times the app (12) and the database (30) hold at rest. */
export const processLimits: Readonly<Record<string, number>> = {
  app: 256,
  backup: 128,
  db: 256,
  predump: 128,
  migrate: 128,
  roles: 128,
  setup: 128,
};
/** The memory cap of each service in bytes: its swap limit is the same number. */
export const memoryCaps: Readonly<Record<string, number>> = {
  app: 1536 * 1024 ** 2,
  backup: 256 * 1024 ** 2,
  db: 1024 ** 3,
  predump: 256 * 1024 ** 2,
  migrate: 256 * 1024 ** 2,
  roles: 256 * 1024 ** 2,
  setup: 256 * 1024 ** 2,
};
/** The compose file's own text without its comments (the mounts and files `config` resolves away show only there). */
export const textOf = (file: URL) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');

/**
 * What the compose file holds that it may not (D15 of the design: Launchway, with trusted mounts on,
 * would let any of it through): a service not on the list, a volume entry that is not exactly one of
 * the two of the shadow (`volumes`: the name Docker mounts and the external setting are fixed, so
 * production's volume under any key fails), a mount that is neither one of those nor a tmpfs (a
 * bind, an image mount, another volume), a port, `volumes_from`, `extends` or `include`; and what a
 * service must have: the order of the deploy, a memory cap equal to its swap limit (the cap of
 * `memoryCaps`), a process limit, a CPU limit and the OOM adjustment 1000, and for PostgreSQL one
 * reference by digest, the same in `db` and `roles`.
 */
export function violations(config: ComposeConfig, text: string): string[] {
  const found: string[] = [];
  const names = Object.keys(config.services).sort();
  if (names.join() !== Object.keys(memoryCaps).sort().join())
    found.push(`services are ${names.join(', ')}`);
  if (config.name !== project) found.push(`the project is ${config.name}`);
  const required = [...new Set(text.match(/(?<=\$\{)\w+(?=:\?)/g))].sort();
  if (required.join() !== requiredVariables.join())
    found.push(`the file requires ${required.join(', ')}`);
  const declared = Object.keys(config.volumes ?? {}).sort();
  if (declared.join() !== Object.keys(volumes).sort().join())
    found.push(`volumes are ${declared.join(', ')}`);
  for (const [key, own] of Object.entries(volumes)) {
    if (!isDeepStrictEqual(config.volumes?.[key], own))
      found.push(`volume ${key} is not the shadow's own`);
  }
  for (const word of ['extends', 'include', 'volumes_from']) {
    if (new RegExp(`^\\s*${word}:`, 'm').test(text)) found.push(`the file uses ${word}`);
  }
  for (const [name, service] of Object.entries(config.services)) {
    for (const mount of service.volumes ?? []) {
      const own =
        mount.type === 'tmpfs' ||
        (mount.type === 'volume' && mount.source !== undefined && mount.source in volumes);
      if (!own) found.push(`${name} mounts a ${mount.type} ${mount.source ?? ''}`);
    }
    if ((service.ports ?? []).length > 0) found.push(`${name} publishes a port`);
    if ((service.volumes_from ?? []).length > 0)
      found.push(`${name} takes volumes from a container`);
    const waiting = Object.fromEntries(
      Object.entries(service.depends_on ?? {}).map(([other, wait]) => [other, wait.condition]),
    );
    if (!isDeepStrictEqual(waiting, order[name] ?? {}))
      found.push(`${name} does not wait as the deploy's order has it`);
    const cap = memoryCaps[name];
    if (Number(service.mem_limit) !== cap || Number(service.memswap_limit) !== cap) {
      found.push(`${name} has no memory cap of ${cap ?? '?'} equal to its swap limit`);
    }
    if (service.pids_limit !== processLimits[name])
      found.push(`${name} has no process limit of ${processLimits[name] ?? '?'}`);
    if (typeof service.cpus !== 'number') found.push(`${name} has no CPU limit`);
    if (service.restart !== restarts[name as keyof typeof restarts])
      found.push(`${name} restarts as ${service.restart}`);
    // no variable names the host `db`: the alias is the one name, and only the database has it
    for (const [variable, value] of Object.entries(service.environment ?? {})) {
      const host = /^KEELWERK_.*_URL$/.test(variable)
        ? new URL(value).hostname
        : variable === 'PGHOST'
          ? value
          : '';
      if (host !== '' && host !== databaseAlias)
        found.push(`${name} ${variable} names the host ${host}`);
    }
    // libpq has no connect limit of its own: the steps that connect with it end a database that does not answer at 60 seconds
    const connects = name === 'roles' || dumpers.includes(name);
    if (service.environment?.PGCONNECT_TIMEOUT !== (connects ? '60' : undefined))
      found.push(`${name} has a connect limit of ${service.environment?.PGCONNECT_TIMEOUT}`);
    const aliases = Object.entries(service.networks ?? {}).filter(
      ([, network]) => network?.aliases,
    );
    if (
      JSON.stringify(aliases) !==
      JSON.stringify(name === 'db' ? [['backend', { aliases: [databaseAlias] }]] : [])
    )
      found.push(
        `${name} has aliases on ${aliases.map(([network]) => network).join(', ') || 'no network'}`,
      );
    if (Object.keys(service.networks ?? {}).join() !== 'backend')
      found.push(`${name} is on ${Object.keys(service.networks ?? {}).join()}`);
    if (service.cap_drop?.join() !== 'ALL') found.push(`${name} drops no capability`);
    if (
      JSON.stringify(service.cap_add ?? []) !==
      JSON.stringify(
        name === 'db' ? databaseCapabilities : dumpers.includes(name) ? ['DAC_READ_SEARCH'] : [],
      )
    )
      found.push(`${name} adds the capabilities ${(service.cap_add ?? []).join()}`);
    if (service.oom_score_adj !== 1000) found.push(`${name} has no OOM score adjustment of 1000`);
    const mode = dumpModes[name];
    if (mode !== undefined && service.command?.at(-1) !== mode)
      found.push(`${name} does not run the script in the mode ${mode}`);
  }
  const postgresServices = ['db', 'roles', ...dumpers];
  const images = postgresServices.map((name) => config.services[name]?.image ?? '');
  if (!images.every((image) => postgres.test(image)) || new Set(images).size !== 1) {
    found.push('db, roles, predump and backup are not on one PostgreSQL reference by digest');
  }
  if (!isDeepStrictEqual(config.services.db?.command, databaseCommand)) {
    found.push(`db does not run as ${databaseCommand.join(' ')}`);
  }
  for (const [name, { image }] of Object.entries(config.services)) {
    if (!postgresServices.includes(name) && !image?.startsWith('trail-next-local:')) {
      found.push(`${name} runs an image that is not the shadow's own`);
    }
  }
  return found;
}
