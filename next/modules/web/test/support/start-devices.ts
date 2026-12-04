import { defineApp, type PrincipalResolver, type Scope } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import {
  createLocalClient,
  dumpDatabase,
  type LoggedLine,
  recordingLogger,
  startTestRuntime,
  testOperator,
} from '@keelwerk/testing';
import { httpHost } from '@keelwerk/transport-http';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracks } from '@trail-next/module-tracks';
import { createWeb } from '../../src/web.ts';

const publicUrl = 'https://trail.test';
const startOfTests = Temporal.Instant.from('2026-12-04T12:00:00Z');
/** The header that holds a session of a person: a stand-in for module-auth's resolver of the same id. */
const sessionHeader = 'x-test-session';

/**
 * A resolver with the id of module-auth's session resolver that reads a person from a header: the
 * rules that make an action session-only name that id, and the tests need a principal that has it
 * (and, by the test principal of the harness, one that has not).
 */
const sessions: PrincipalResolver = {
  id: 'auth.session',
  describe: () => ({ scheme: 'apiKey', name: sessionHeader }),
  // biome-ignore lint/correctness/useYield: a resolver is a generator by contract; this one asks for nothing
  *resolve(carrier, ctx) {
    const text = carrier.headers?.[sessionHeader];
    if (text === undefined) return null;
    const { subject } = JSON.parse(text) as { subject: string };
    return {
      principal: {
        kind: 'user',
        subject: subject as never,
        subjectRef: null,
        scope: {
          backend: ctx.scope.level === 'deployment' ? null : ctx.scope.backendId,
          tenant: ctx.scope.level === 'tenant' ? ctx.scope.tenantId : null,
        },
        claims: {},
        roles: [],
        memberships: [],
        via: 'auth.session',
        ref: { resolver: 'auth.session', principalId: subject },
      },
    };
  },
};

const app = defineApp({
  id: 'devices-routes',
  modules: [
    auth,
    people,
    devices,
    tracks,
    createWeb(Object.fromEntries([['PUBLIC_URL', publicUrl]])),
  ] as const,
});

/** The app with the session resolver added to the core's resolvers, as the harness adds its own. */
const withSessions = <const App extends typeof app>(served: App): App => {
  const key = 'core.principalResolvers';
  return {
    ...served,
    registry: {
      ...served.registry,
      fills: new Map([
        ...served.registry.fills,
        [
          key,
          [
            ...(served.registry.fills.get(key) ?? []),
            { point: key, module: 'core', bound: false, fill: sessions },
          ],
        ],
      ]),
    },
  };
};

const adaId = '01900000-0000-7000-8000-000000000001';
const bobId = '01900000-0000-7000-8000-000000000002';

/** The device routes on the real modules: people, devices and tracks with the web module, on one in-memory database, signed in by header. */
export async function startDevices(live?: NonNullable<Parameters<typeof httpHost>[0]>['live']) {
  const now = { at: startOfTests };
  const lines: LoggedLine[] = [];
  const runtime = await startTestRuntime(withSessions(app), {
    adapter: 'pglite',
    operators: true,
    workers: true,
    clock: { now: () => now.at },
    // The body limit of the deployment (5 MiB): the phone's uploads are taken up to it.
    host: httpHost({ maxBodyBytes: 5 * 1024 * 1024, ...(live === undefined ? {} : { live }) }),
    logger: recordingLogger(lines),
  });
  const operator = createLocalClient(runtime, { principal: testOperator(), tenant: 'acme' });
  for (const [personId, email, timeZone] of [
    [adaId, 'ada@example.test', 'Europe/Brussels'],
    [bobId, 'bob@example.test', 'Asia/Tokyo'],
  ] as const) {
    await operator.invoke('people.importPerson', { personId: personId as never, email, timeZone });
    await operator.invoke('auth.signUp', { identifier: email, password: 'a-made-up-password-1' });
  }
  const scope: Scope = {
    level: 'tenant',
    backendId: runtime.backendId,
    tenantId: runtime.tenants.acme.id,
  };
  /** The rows of an entity as the kernel reads them; archived ones only when asked for. */
  const rows = (
    ref:
      | 'people.person'
      | 'devices.device'
      | 'tracks.trackHour'
      | 'tracks.logEntry'
      | 'tracks.reject'
      | 'tracks.dayStat'
      | 'tracks.dayMark',
    includeArchived = false,
  ) => {
    const descriptor = runtime.app.registry.entities.get(ref)?.descriptor;
    if (descriptor === undefined) throw new Error(`the app has no ${ref}`);
    return runtime.sealed.unit(
      runtime.namespace,
      scope,
      async (unit) => (await unit.rows.find(descriptor, { includeArchived })).rows,
      { readOnly: true },
    );
  };
  /** The sign-in subject of each person (the link the sign-up made): a request names a person by id. */
  const subjects = new Map(
    (await rows('people.person')).map((row) => [row.id, String(row.authSubject)]),
  );
  const subjectOf = (who: string) => subjects.get(who) ?? who;
  /** One request as a person with a session (`as` a subject), as a credential that is no session (`token`), or as nobody. */
  const send = (
    method: string,
    path: string,
    options: {
      as?: string;
      token?: string;
      body?: unknown;
      from?: string;
      headers?: Record<string, string>;
    } = {},
  ) =>
    runtime.fetch(
      new Request(`http://api.test${path}`, {
        method,
        headers: {
          'x-tenant': runtime.tenants.acme.id,
          origin: publicUrl,
          ...options.headers,
          ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(options.as === undefined
            ? {}
            : { [sessionHeader]: JSON.stringify({ subject: subjectOf(options.as) }) }),
          ...(options.token === undefined
            ? {}
            : {
                'x-test-principal': JSON.stringify({
                  subject: subjectOf(options.token),
                  roles: [],
                  claims: {},
                }),
              }),
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      }),
      options.from === undefined ? undefined : { remoteAddress: options.from },
    );
  /** PGlite as its owner sees it: everything a logical dump of the database holds, as text. */
  const owner = runtime.adapter as unknown as {
    asOwner<T>(
      fn: (database: {
        query(text: string): Promise<{ rows: readonly Record<string, string>[] }>;
      }) => Promise<T>,
    ): Promise<T>;
  };
  const dump = () =>
    owner.asOwner((database) => dumpDatabase(async (text) => (await database.query(text)).rows));
  return { runtime, operator, rows, send, dump, lines, now };
}

/** The public address of the made-up deployment, and two persons of the tests (made-up ids). */
export const origin = publicUrl;
export const ada = adaId;
export const bob = bobId;
