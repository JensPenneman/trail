import { redactSecrets } from './redact-secrets.ts';

/** Deeper than anything an app sends; `storableJson` cuts there as well. */
const maxDepth = 16;

/**
 * Keys that hold a credential in what the apps send, compared in lower case without separators
 * (`access_token`, `accessToken` and `access-token` alike).
 */
const secretKeys = new Set([
  'password',
  'passwd',
  'pass',
  'secret',
  'encryptionkey',
  'token',
  'accesstoken',
  'authorization',
  'apikey',
]);

const isSecretKey = (key: string): boolean =>
  secretKeys.has(
    [...key.toLowerCase()].filter((c) => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')).join(''),
  );

/**
 * A value as Trail may keep it, without keys that hold a credential and with every token-shaped
 * text replaced: whatever a phone sent, its token never lands in a row, the dead letter or a log.
 */
export function withoutSecrets(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return redactSecrets(value);
  if (typeof value !== 'object' || value === null) return value;
  if (depth >= maxDepth) return null;
  if (Array.isArray(value)) return value.map((item: unknown) => withoutSecrets(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !isSecretKey(key))
      .map(([key, item]) => [redactSecrets(key), withoutSecrets(item, depth + 1)]),
  );
}
