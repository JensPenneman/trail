import { z } from "zod";

/*
 * API keys of the new Trail (keelwerk's API-key module): credentials of the owner's assistants.
 * A key only reads; the signed-in person makes, lists and revokes them (`/api/me/tokens`), never
 * a key.
 */

/** An API key secret: `kwk_`, then 26 and 52 lower-case base32 characters (RFC 4648, no padding). */
export const apiKeySecretPattern = /^kwk_[a-z2-7]{26}_[a-z2-7]{52}$/;

/** The secret of an API key, shown once: in the answer that makes it. */
export const apiKeySecretSchema = z.string().regex(apiKeySecretPattern);

export const apiKeyStatuses = ["active", "expired", "revoked"] as const;

export const apiKeyStatusSchema = z.enum(apiKeyStatuses).meta({
  id: "ApiKeyStatus",
  description:
    "`active` until the key is revoked or reaches its expiry; a key that is not active is refused.",
  example: "active",
});
export type ApiKeyStatus = z.infer<typeof apiKeyStatusSchema>;

/** An API key as the settings list it; the secret and its verifier are never sent again. */
export const apiKeySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** The last four characters of the public id, to tell keys apart. */
  hint: z.string(),
  scopes: z.tuple([z.literal("read")]),
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
  /** Not recorded: always null. */
  lastUsedIp: z.null(),
  revokedAt: z.iso.datetime().nullable(),
  status: apiKeyStatusSchema,
});
export type ApiKey = z.infer<typeof apiKeySchema>;

/** `POST /api/me/tokens`: a name of 1 to 60 characters, the scope `read` and the expiry, which is always stated. */
export const createApiKeyRequestSchema = z.object({
  name: z.string().trim().min(1).max(60),
  scopes: z.tuple([z.literal("read")]),
  expiresAt: z.iso.datetime({ offset: true }),
});
export type CreateApiKeyRequest = z.input<typeof createApiKeyRequestSchema>;

/** `GET /api/me/tokens`: newest first, revoked and expired keys included. */
export const apiKeyListResponseSchema = z.object({ tokens: z.array(apiKeySchema) });
export type ApiKeyListResponse = z.infer<typeof apiKeyListResponseSchema>;

/** `POST /api/me/tokens` (201): the one time the secret is shown. */
export const apiKeyWithSecretResponseSchema = z.object({
  token: apiKeySchema,
  secret: apiKeySecretSchema,
});
export type ApiKeyWithSecretResponse = z.infer<typeof apiKeyWithSecretResponseSchema>;
