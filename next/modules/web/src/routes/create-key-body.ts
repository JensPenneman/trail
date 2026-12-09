import { z } from 'zod';

// The rule lives here, not in the contracts package: the image that runs the app holds no contracts
// package, so the app's code must not import it. A test holds this rule to the contract's.
/** `POST /api/me/tokens`: a name of 1 to 60 characters, the scope `read` and no other, and the expiry, which is required. */
export const createKeyBody = z.strictObject({
  name: z.string().trim().min(1).max(60),
  scopes: z.tuple([z.literal('read')]),
  expiresAt: z.iso.datetime({ offset: true }),
});
