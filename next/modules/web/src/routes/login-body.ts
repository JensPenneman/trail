import { z } from 'zod';

/** `POST /api/auth/password/login`: the e-mail address and the password (never longer than module-auth takes). */
export const loginBody = z.strictObject({
  email: z.string().min(1).max(254),
  password: z.string().min(1).max(256),
});
