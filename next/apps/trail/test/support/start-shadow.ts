import type { Clock, DataAdapterFactory, EventWorker, LiveTimers, Scope } from '@keelwerk/core';
import {
  createLocalClient,
  dumpDatabase,
  type LoggedLine,
  recordingLogger,
  startTestRuntime,
  testOperator,
} from '@keelwerk/testing';
import { httpHost } from '@keelwerk/transport-http';
import { expect } from 'vitest';
import { inProcess } from '../../duties/call.ts';
import { backendConfigOf } from '../../ops/backend-config.ts';
import { trailOf } from '../../src/trail-of.ts';
import { productionVectors } from './production-vectors.ts';
import { tenantDomain } from './tenant-domain.ts';

const origin = 'http://shadow.test';
/** The one address every request of a test comes from (the harness would give each its own): a documentation address. */
const caller = '192.0.2.7';
const keyId = 'test-key-1';

type RowsRef =
  | 'core.commandReceipt'
  | 'devices.device'
  | 'people.person'
  | 'tracks.deviceRemoval'
  | 'tracks.erasureRequest'
  | 'tracks.logEntry'
  | 'tracks.mirrorDelivery'
  | 'tracks.rangeDeletion'
  | 'tracks.reject'
  | 'tracks.seedState'
  | 'tracks.syncState'
  | 'tracks.trackHour';

/** The pinned clock of the tests, two minutes after the vectors' time of sending. */
export const clockStart = Temporal.Instant.from('2026-11-30T12:02:00.000Z');
export const key = productionVectors.key;
/** The key id the shadow's backend holds. */
export const mirrorKeyId = keyId;
/** The body limit of the deployment (13 MiB), asserted there by the liveness test. */
export const maxBodyBytes = 13 * 1024 * 1024;

/** The shadow as deployed for the mirror: the trail app on PGlite (or on the PostgreSQL server of `external`), its host reading bodies to 13 MiB, the mirror key configured. */
export async function startShadow(
  options: {
    readonly external?: { readonly factory: DataAdapterFactory; readonly url: string };
    /** Event workers (the erasure worker) to run with the kernel's workers. */
    readonly eventWorkers?: readonly EventWorker[];
    /** The runtime's clock, and the waits that follow it (for a test that moves time): the pinned clock otherwise. */
    /** A second tenant, `beta`, beside `acme` (whose runtime, rows and client the shadow answers). */
    readonly second?: true;
    readonly time?: { readonly clock: Clock; readonly timers: LiveTimers };
  } = {},
) {
  const lines: LoggedLine[] = [];
  const runtime = await startTestRuntime(trailOf(Object.fromEntries([['PUBLIC_URL', origin]])), {
    ...(options.external === undefined ? { adapter: 'pglite' } : { external: options.external }),
    ...(options.eventWorkers === undefined
      ? {}
      : { eventWorkers: options.eventWorkers, workers: true }),
    operators: true,
    tenants: options.second === true ? ['acme', 'beta'] : ['acme'],
    clock: options.time?.clock ?? { now: () => clockStart },
    ...(options.time === undefined ? {} : { timers: options.time.timers }),
    logger: recordingLogger(lines),
    host: httpHost({ maxBodyBytes }),
    config: backendConfigOf(key, keyId),
  });
  await inProcess(runtime.invoker, runtime.app.registry, 'test')(
    'core.tenant.update',
    { id: runtime.tenants.acme.id, patch: { domains: [tenantDomain] } },
    {},
  );
  const operator = createLocalClient(runtime, { principal: testOperator(), tenant: 'acme' });
  const scope: Scope = {
    level: 'tenant',
    backendId: runtime.backendId,
    tenantId: runtime.tenants.acme.id,
  };
  /** The rows of an entity of the tenant as the kernel reads them, archived ones included. */
  const rows = (ref: RowsRef) => {
    const descriptor = runtime.app.registry.entities.get(ref)?.descriptor;
    if (descriptor === undefined) throw new Error(`the app has no ${ref}`);
    return runtime.sealed.unit(
      runtime.namespace,
      scope,
      async (unit) => (await unit.rows.find(descriptor, { includeArchived: true })).rows,
      { readOnly: true },
    );
  };
  const headers = { 'x-tenant': runtime.tenants.acme.id, 'content-type': 'application/json' };
  /** PGlite as its owner sees it: every table, whatever the role's rights. */
  const owner = runtime.adapter as unknown as {
    asOwner<T>(
      fn: (database: {
        query(text: string): Promise<{ rows: readonly Record<string, string>[] }>;
      }) => Promise<T>,
    ): Promise<T>;
  };
  /** The rows a statement answers, as the database's owner. */
  const query = (text: string) =>
    owner.asOwner(async (database) => (await database.query(text)).rows);
  /** Everything a logical dump of the database holds, as text. */
  const dump = () =>
    owner.asOwner((database) => dumpDatabase(async (text) => (await database.query(text)).rows));
  /** A digest of the rows of every table of the database, by table name. */
  const tableDigests = async (): Promise<Record<string, string>> => {
    return owner.asOwner(async (database) => {
      const digests: Record<string, string> = {};
      const tables = await database.query(
        "select schemaname || '.' || tablename as tablename from pg_tables where schemaname not in ('pg_catalog', 'information_schema') order by 1",
      );
      for (const { tablename } of tables.rows) {
        const [digest] = (
          await database.query(
            `select md5(coalesce(string_agg(t::text, ',' order by t::text), '')) as digest from ${String(tablename).replace(/^(.*)\.(.*)$/, '"$1"."$2"')} t`,
          )
        ).rows;
        digests[String(tablename)] = String(digest?.digest);
      }
      return digests;
    });
  };
  /** The number of rows of every table of the database. */
  const rowCounts = async (): Promise<Record<string, number>> =>
    owner.asOwner(async (database) => {
      const counts: Record<string, number> = {};
      const tables = await database.query(
        "select format('%I.%I', schemaname, tablename) as tablename from pg_tables where schemaname not in ('pg_catalog', 'information_schema') order by 1",
      );
      for (const { tablename } of tables.rows) {
        const [count] = (await database.query(`select count(*) as n from ${tablename}`)).rows;
        counts[String(tablename)] = Number(count?.n);
      }
      return counts;
    });
  /** Takes the tables as they are; the check it answers fails when one changed since, but the limiter's own rows (the rate buckets of the caller's address) and the receipts of messages that production signed (retention removes them; a call without the key leaves none, which `rowCounts` shows). */
  const watch = async () => {
    const before = await tableDigests();
    return async () => {
      const after = await tableDigests();
      const changed = Object.keys(after).filter((table) => after[table] !== before[table]);
      expect(changed.filter((table) => !/kw_rate_buckets|command_receipt/.test(table))).toEqual([]);
    };
  };
  const send = (
    path: string,
    init: { method?: string; body?: string | Uint8Array; headers?: Record<string, string> } = {},
    address = caller,
  ) =>
    runtime.fetch(
      new Request(`${origin}${path}`, {
        method: 'POST',
        ...init,
        headers: { ...headers, ...init.headers },
      }),
      { remoteAddress: address },
    );
  return {
    runtime,
    lines,
    operator,
    rows,
    watch,
    rowCounts,
    dump,
    query,
    /** Posts a body to the mirror's route. */
    post: (body: string | Uint8Array, path = '/_mirror/v1/apply') => send(path, { body }),
    send,
    /** Posts to the framework's own invoke endpoint. */
    invoke: (action: string, input: unknown, commandId?: string) =>
      send('/_keelwerk/v1/invoke', {
        body: JSON.stringify({ action, input, ...(commandId === undefined ? {} : { commandId }) }),
      }),
    markSeeded: () =>
      operator.invoke('tracks.markSeeded', {
        snapshotAt: Temporal.Instant.from('2026-11-30T11:00:00Z'),
      }),
  };
}

export type Shadow = Awaited<ReturnType<typeof startShadow>>;
