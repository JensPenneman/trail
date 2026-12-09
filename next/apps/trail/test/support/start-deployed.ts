import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type DeploymentDefinition, startRuntime } from '@keelwerk/core';
import { pgliteAdapterFactory } from '@keelwerk/data/pglite';
import { dumpDatabase, type LoggedLine, recordingLogger } from '@keelwerk/testing';
import { afterEach } from 'vitest';
import { backendConfigOf } from '../../ops/backend-config.ts';
import { enterTenant, inProcess, inTenant } from '../../ops/call.ts';
import { trailOf } from '../../src/trail-of.ts';

const file = new URL('../../../../.launchway/deployment.ts', import.meta.url);
const { deploymentOf } = (await import(file.href)) as {
  deploymentOf: (variables: Record<string, string>) => DeploymentDefinition;
};

/** The public address of the made-up deployment of these tests. */
export const domain = 'trail.test';
/** A person of the tests: made up. */
export const ada = {
  personId: '01900000-0000-7000-8000-000000000001',
  email: 'ada@example.test',
  displayName: 'Ada',
  timeZone: 'Europe/Brussels',
};
/** A password of 15 characters and more, made up. */
export const goodPassword = 'a-made-up-password-1';

export interface Answer {
  readonly status: number;
  readonly cookies: readonly string[];
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly text: string;
}

/**
 * The deployment as deployed (its host finds the tenant by the host name, a peer in `proxies` may
 * name the client), the stores in process, one person imported. `web` is a browser's request to
 * the real listener: from the loopback, with the dashboard's origin on a request that changes
 * something, and the client address of `forwardedFor` when the test names one.
 */
export async function startDeployed(options: { proxies?: string; perMinute?: number } = {}) {
  /** The time of the runtime: it stands still unless a test moves it (so that no rate limit refills by luck). */
  const time = { at: Temporal.Instant.from('2026-12-04T12:00:00Z') };
  const directory = await mkdtemp(join(tmpdir(), 'trail-sign-in-'));
  const variables = Object.fromEntries([
    ['PUBLIC_URL', `https://${domain}`],
    ['TRAIL_TRUSTED_PROXIES', options.proxies ?? '127.0.0.0/8'],
    ['PORT', '0'],
    ['KEELWERK_HOST', '127.0.0.1'],
    ['KEELWERK_LEDGER', join(directory, 'ledger.log')],
    ['KEELWERK_MASTER_KEY', Buffer.alloc(32, 7).toString('base64')],
  ]);
  const deployment = deploymentOf(variables);
  const lines: LoggedLine[] = [];
  const base = pgliteAdapterFactory();
  /** PGlite as its owner sees it: every table, whatever the role's rights. */
  let owner:
    | {
        asOwner<T>(
          fn: (database: {
            query(text: string): Promise<{ rows: readonly Record<string, string>[] }>;
          }) => Promise<T>,
        ): Promise<T>;
      }
    | undefined;
  const factory = {
    ...base,
    create: (
      placement: Parameters<typeof base.create>[0],
      env: Parameters<typeof base.create>[1],
    ) => {
      const adapter = base.create(placement, env);
      if (placement.id === 'default') owner = adapter as unknown as NonNullable<typeof owner>;
      return adapter;
    },
  };
  const runtime = await startRuntime(
    {
      ...deployment,
      apps: [trailOf(variables, options.perMinute)],
      infrastructure: [...deployment.infrastructure, factory],
      control: { adapter: 'pglite' },
      placements: { default: { adapter: 'pglite', strategy: 'shared-tables' } },
    },
    {
      role: 'serve',
      listen: true,
      environment: 'test',
      env: variables,
      logger: recordingLogger(lines),
      clock: { now: () => time.at },
    },
  );
  const backend = await runtime.control.createBackend({
    name: 'trail',
    app: 'trail',
    placement: 'default',
    config: backendConfigOf(),
  });
  const tenant = await runtime.control.createTenant({
    backendId: backend.id,
    name: 'acme',
    domains: [domain],
  });
  const call = inProcess(runtime.invoker, runtime.registry('trail'), 'test');
  await enterTenant(call, tenant.id, 'a test');
  /** An action as the operator, inside the tenant. */
  const operator = (action: string, input: unknown) => call(action, input, inTenant(tenant.id));
  await operator('people.importPerson', {
    ...ada,
    isAdmin: true,
    joinedAt: Temporal.Instant.from('2026-01-01T10:00:00Z'),
  });
  const { port } = runtime;
  const web = (
    method: string,
    path: string,
    init: {
      body?: unknown;
      headers?: Record<string, string>;
      forwardedFor?: string;
      origin?: string;
    } = {},
  ) =>
    new Promise<Answer>((resolve, reject) => {
      const text = init.body === undefined ? undefined : JSON.stringify(init.body);
      const sent = request(
        {
          host: '127.0.0.1',
          port,
          method,
          path,
          headers: {
            host: domain,
            ...(method === 'GET'
              ? {}
              : { origin: init.origin ?? `https://${domain}`, 'sec-fetch-site': 'same-origin' }),
            ...(text === undefined
              ? {}
              : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) }),
            ...(init.forwardedFor === undefined ? {} : { 'x-forwarded-for': init.forwardedFor }),
            ...init.headers,
          },
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () =>
            resolve({
              status: response.statusCode ?? 0,
              cookies: response.headers['set-cookie'] ?? [],
              headers: response.headers,
              text: Buffer.concat(chunks).toString('utf8'),
            }),
          );
        },
      );
      sent.on('error', reject);
      sent.end(text);
    });
  return {
    runtime,
    lines,
    time,
    /** Everything a logical dump of the database holds, as text. */
    dump: () =>
      owner?.asOwner((database) =>
        dumpDatabase(async (text) => (await database.query(text)).rows),
      ) ?? Promise.reject(new Error('no database')),
    operator,
    /** The headers that make an in-process call act in this deployment's tenant. */
    tenantHeaders: inTenant(tenant.id),
    web,
    stop: async () => {
      await runtime.stop(1000);
      await rm(directory, { recursive: true, force: true });
    },
  };
}

export type Deployed = Awaited<ReturnType<typeof startDeployed>>;

/** Registers the stop of the deployment after each test; answers the function that starts one. */
export function useDeployed() {
  let current: Deployed | undefined;
  afterEach(async () => {
    await current?.stop();
    current = undefined;
  });
  return async (options?: Parameters<typeof startDeployed>[0]) => {
    current = await startDeployed(options);
    return current;
  };
}
