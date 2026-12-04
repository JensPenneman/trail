import { ApiError } from '../api-error.ts';
import type { Route } from '../route-types.ts';
import { parseBody } from '../routes/parse-body.ts';
import { resetBody } from '../routes/reset-body.ts';

const invalid = new ApiError(400, 'link_invalid', 'This link does not work. Ask for a new one.');

/**
 * `POST /api/auth/password/reset` (the interim sign-in): sets the new password with the token of a
 * link, once; every other session of the person ends. A token that is wrong, used, expired or forged
 * is one answer.
 */
export const resetRoute: Route = async ({ invoke, body }) => {
  const { token, newPassword } = parseBody(resetBody, body);
  await invoke(
    'auth.resetPassword',
    { token, newPassword },
    { 'auth.reset_token_invalid': invalid },
  );
  return new Response(null, { status: 204 });
};
