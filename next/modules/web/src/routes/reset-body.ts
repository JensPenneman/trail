import { z } from 'zod';

/** `POST /api/auth/password/reset`: the token of the link (sent in the body, never in a path or a query) and the new password. */
export const resetBody = z.strictObject({
  token: z.string().min(1).max(256),
  newPassword: z.string().min(1).max(256),
});
