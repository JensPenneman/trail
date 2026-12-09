import { ApiError } from '../api-error.ts';
import type { Refusals } from '../route-types.ts';

/** The answers of the passkey actions that every passkey route shares (the kinds of the others are the module's own). */
export const passkeyRefusals: Refusals = {
  'auth.ceremony_invalid': new ApiError(
    400,
    'ceremony_expired',
    'This attempt expired. Please try again.',
  ),
  'auth.passkey_refused': new ApiError(
    400,
    'webauthn_failed',
    'The passkey could not be verified.',
  ),
  'auth.unknown_credential': new ApiError(
    401,
    'unknown_credential',
    'This passkey is not known here.',
  ),
  'auth.passkeys_not_configured': new ApiError(
    503,
    'unavailable',
    'Passkeys are not set up for this site yet. Sign in with your password at /sign-in.html',
  ),
};
