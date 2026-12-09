import { randomBytes } from 'node:crypto';
import { ApiError } from '../api-error.ts';
import type { Refusals, Route, Routes } from '../route-types.ts';
import { parseBody } from '../routes/parse-body.ts';
import { passkeyBodies } from '../routes/passkey-bodies.ts';
import { sessionUserOf } from '../routes/session-user-of.ts';
import { signedOut } from '../routes/signed-out.ts';
import { passkeyRefusals } from './passkey-refusals.ts';
import { passkeysOf } from './passkeys-of.ts';

/** The answers of adding a passkey: the sign-in must be recent, and an account holds a limited number of passkeys. */
const addRefusals: Refusals = {
  ...passkeyRefusals,
  'auth.reauthentication_required': new ApiError(
    403,
    'forbidden',
    'Sign in again to add a passkey.',
  ),
  'auth.too_many_records': new ApiError(
    409,
    'conflict',
    'This account already holds the most passkeys it can.',
  ),
};

/** The options of a new passkey, as the module makes them, with the address of the person as the user's name. */
interface Options {
  readonly user: { readonly id: string };
  readonly [member: string]: unknown;
}

/** `POST /api/me/passkeys/options`: a fresh handle nonce (32 random bytes) per start, kept in no variable beyond this call. */
const begin: Route = async (call) => {
  if (call.ctx.session.principal.kind !== 'user') throw signedOut;
  const { email } = sessionUserOf(
    await call.invoke('people.me', {}, { 'people.no_person': signedOut }),
  );
  const handleNonce = randomBytes(32).toString('base64url');
  const started = (await call.invoke(
    'auth.startPasskeyRegistration',
    { handleNonce },
    addRefusals,
  )) as {
    ceremonyId: string;
    options: Options;
  };
  const { user } = started.options;
  return Response.json({
    ceremonyId: started.ceremonyId,
    options: { ...started.options, user: { ...user, name: email, displayName: email } },
  });
};

/** `POST /api/me/passkeys`: the registration is finished, and the answer is the passkey the list now holds. */
const add: Route = async (call) => {
  if (call.ctx.session.principal.kind !== 'user') throw signedOut;
  const { ceremonyId, response } = parseBody(passkeyBodies.add, call.body);
  const added = (await call.invoke(
    'auth.finishPasskeyRegistration',
    {
      ceremonyId,
      credential: {
        id: response.id,
        rawId: response.rawId,
        type: response.type,
        response: response.response,
      },
    },
    addRefusals,
  )) as { credentialId: string };
  const entry = (await passkeysOf(call)).find((passkey) => passkey.id === added.credentialId);
  if (entry === undefined) {
    throw new ApiError(500, 'internal', 'The passkey could not be read back.');
  }
  return Response.json({ passkey: entry }, { status: 201 });
};

/** The passkey registration routes of the signed-in person. */
export const passkeyRegisterRoutes: Routes = new Map<string, Route>([
  ['POST /api/me/passkeys/options', begin],
  ['POST /api/me/passkeys', add],
]);
