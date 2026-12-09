import { ApiError } from '../api-error.ts';
import type { Refusals, Route, Routes } from '../route-types.ts';
import { parseBody } from '../routes/parse-body.ts';
import { passkeyBodies } from '../routes/passkey-bodies.ts';
import { signedOut } from '../routes/signed-out.ts';
import { passkeyRefusals } from './passkey-refusals.ts';
import { passkeysOf } from './passkeys-of.ts';

type Call = Parameters<Route>[0];

/** The module-auth resolver of a browser's session: a passkey is renamed or removed by a signed-in browser alone. */
const sessionResolver = 'auth.session';

/** The answers of a removal: the last way to sign in stays, and a sign-in older than the window is asked again. */
const removeRefusals: Refusals = {
  ...passkeyRefusals,
  'auth.last_credential': new ApiError(
    409,
    'last_passkey',
    'This is the last way to sign in. Keep another one first.',
  ),
  'auth.reauthentication_required': new ApiError(
    403,
    'forbidden',
    'Sign in again to remove a passkey.',
  ),
};

const notFound = new ApiError(404, 'not_found', 'No such passkey.');

/** A request with no signed-in browser session is 401 before anything is read or called. */
const browserSession = (call: Call): void => {
  const { principal } = call.ctx.session;
  if (principal.kind !== 'user' || principal.via !== sessionResolver) throw signedOut;
};

/** The id in the path, which must be one of the signed-in person's live passkeys (as the list answers them); any other is 404, with no action called. */
const ownPasskeyId = async (call: Call): Promise<string> => {
  const id = call.ctx.path.split('/')[3] ?? '';
  const listed = await passkeysOf(call);
  if (!listed.some((passkey) => passkey.id === id)) throw notFound;
  return id;
};

/** `PATCH /api/me/passkeys/:id`: names the passkey; answers the list entry the list now holds. */
const rename: Route = async (call) => {
  browserSession(call);
  const id = await ownPasskeyId(call);
  const { name } = parseBody(passkeyBodies.rename, call.body);
  await call.invoke('auth.credential.rename', { id, label: name }, passkeyRefusals);
  const entry = (await passkeysOf(call)).find((passkey) => passkey.id === id);
  if (entry === undefined) throw notFound;
  return Response.json({ passkey: entry });
};

/** `DELETE /api/me/passkeys/:id`: removes the passkey; the sessions opened with it end, the caller's own too, and then the browser's cookie is cleared as the sign-out clears it. */
const remove: Route = async (call) => {
  browserSession(call);
  const id = await ownPasskeyId(call);
  // The session's reference names the credential it was opened with (module-auth's principalOfSession);
  // the public type of a reference does not carry it, so it is read here.
  const sessionRef = call.ctx.session.principal.ref as { credentialId?: unknown } | null | undefined;
  const ownSession = sessionRef?.credentialId === id;
  await call.invoke('auth.credential.revoke', { id }, removeRefusals);
  const response = new Response(null, { status: 204 });
  if (ownSession) {
    for (const cookie of call.cookies('auth.logout', undefined)) {
      response.headers.append('set-cookie', cookie);
    }
  }
  return response;
};

/** The passkey routes that rename and remove a passkey of the signed-in person. */
export const passkeyManageRoutes: Routes = new Map<string, Route>([
  ['PATCH /api/me/passkeys/:id', rename],
  ['DELETE /api/me/passkeys/:id', remove],
]);
