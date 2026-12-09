import type { HttpContext } from '@keelwerk/core';

/** The id of the API key that made the call: only a principal of the key resolver has one. */
export function keyIdOf(principal: HttpContext['session']['principal']): string | undefined {
  if (principal.via !== 'api-keys.key') return undefined;
  const keyId = (principal.ref as { readonly keyId?: unknown } | null)?.keyId;
  return typeof keyId === 'string' ? keyId : undefined;
}
