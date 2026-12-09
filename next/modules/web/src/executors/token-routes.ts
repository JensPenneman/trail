import type { Clock } from '@keelwerk/core';
import { ApiError } from '../api-error.ts';
import { plainIds } from '../plain-ids.ts';
import type { Route, Routes } from '../route-types.ts';
import { createKeyBody } from '../routes/create-key-body.ts';
import { parseBody } from '../routes/parse-body.ts';
import { signedOut } from '../routes/signed-out.ts';

type Call = Parameters<Route>[0];

/** The module-auth resolver of a browser's session: the owner's keys are for a signed-in browser alone. */
const sessionResolver = 'auth.session';

/** A key as the module's actions answer it; the verifier is never read. */
interface KeyRow {
  readonly id: string;
  readonly publicId: string;
  readonly label: string;
  readonly createdAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
  readonly lastUsedAt?: Temporal.Instant | undefined;
  readonly revokedAt?: Temporal.Instant | undefined;
}

const notFound = new ApiError(404, 'not_found', 'No such API token.');

/** The status of a key by the runtime's clock: a revoked key is revoked, whatever its expiry. */
const statusOf = (key: KeyRow, now: Temporal.Instant): 'active' | 'expired' | 'revoked' => {
  if (key.revokedAt !== undefined) return 'revoked';
  return Temporal.Instant.compare(key.expiresAt, now) <= 0 ? 'expired' : 'active';
};

/** A key as the settings list it: its hint is the last four characters of the public id; no address is recorded. */
const viewOf = (key: KeyRow, now: Temporal.Instant) => ({
  id: key.id,
  name: key.label,
  hint: key.publicId.slice(-4),
  scopes: ['read'],
  expiresAt: key.expiresAt.toString(),
  createdAt: key.createdAt.toString(),
  lastUsedAt: key.lastUsedAt?.toString() ?? null,
  lastUsedIp: null,
  revokedAt: key.revokedAt?.toString() ?? null,
  status: statusOf(key, now),
});

/**
 * `/api/me/tokens`: the signed-in person's API keys (the dashboard's token screen). The keys are the
 * module's: they are read, made and revoked by its actions as the person, so another person's key is an
 * unknown one. Only the session makes a key (a key's own request is refused by the app's rule over the
 * web transport). The secret is in the answer that makes the key, and nowhere else.
 */
export function tokenRoutes(deps: { readonly clock: Clock }): Routes {
  const { clock } = deps;
  /** An action as the signed-in person; a request with no signed-in browser session is 401 before the action is called. */
  const run = async <O>(call: Call, action: string, input: unknown): Promise<O> => {
    const { principal } = call.ctx.session;
    if (principal.kind !== 'user' || principal.via !== sessionResolver) throw signedOut;
    return (await call.invoke(action, input)) as O;
  };
  /**
   * The person's keys, newest first: every unrevoked key (the module holds those to a hundred) and the
   * newest hundred revoked ones, so an active key is listed whatever newer keys were revoked.
   */
  const keysOf = async (call: Call): Promise<readonly KeyRow[]> => {
    const query = (filter: Record<string, unknown>) =>
      run<{ items: readonly KeyRow[] }>(call, 'api-keys.key.query', {
        filter,
        sort: [{ field: 'createdAt', direction: 'desc' }],
        first: 100,
      });
    const live = await query({ revokedAt: null });
    const revoked = await query({ revokedAt: { isNull: false } });
    return [...live.items, ...revoked.items].sort((a, b) =>
      Temporal.Instant.compare(b.createdAt, a.createdAt),
    );
  };

  const list: Route = async (call) => {
    const now = clock.now();
    return Response.json({ tokens: (await keysOf(call)).map((key) => viewOf(key, now)) });
  };

  const create: Route = async (call) => {
    const { name, expiresAt } = parseBody(createKeyBody, call.body);
    const until = Temporal.Instant.from(expiresAt);
    const made = await run<{ id: string; key: string; publicId: string }>(call, 'api-keys.create', {
      label: name,
      scopes: ['read'],
      expiresAt: until,
    });
    const now = clock.now();
    const token = viewOf(
      { id: made.id, publicId: made.publicId, label: name, createdAt: now, expiresAt: until },
      now,
    );
    return Response.json({ token, secret: made.key }, { status: 201 });
  };

  /** Revoking a revoked key is answered as the first revoke was: 204, whatever its age. An unknown or another person's key is 404. */
  const revoke: Route = async (call) => {
    const id = plainIds.uuid(call.ctx.path.split('/')[3] ?? '');
    if (id === undefined) throw notFound;
    try {
      await run(call, 'api-keys.key.revoke', { id });
    } catch (error) {
      // The module answers a key that is revoked already as not found, as it answers another person's: the get tells them apart, whatever the key's age.
      if (!(error instanceof ApiError) || error.status !== 404) throw error;
      const own = await run<{ list: readonly KeyRow[] }>(call, 'api-keys.key.get', { ids: [id] });
      if (!own.list.some((key) => key.id === id)) throw notFound;
    }
    return new Response(null, { status: 204 });
  };

  return new Map<string, Route>([
    ['GET /api/me/tokens', list],
    ['POST /api/me/tokens', create],
    ['DELETE /api/me/tokens/:id', revoke],
  ]);
}
