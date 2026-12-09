import { z } from 'zod';

/** `POST /api/auth/link` and `POST /api/auth/link/start`: the token of the link, sent in the body only (never in a path or a query). */
export const linkBody = z.strictObject({
  token: z.string().min(1).max(256),
});
