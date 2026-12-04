import type { KeelwerkError } from '@keelwerk/core';
import { ApiError } from './api-error.ts';
import type { Refusals } from './route-types.ts';

const answers: ReadonlyMap<string, readonly [number, ApiError['code']]> = new Map([
  ['validation', [400, 'validation_failed']],
  ['unauthenticated', [401, 'unauthorized']],
  ['forbidden', [403, 'forbidden']],
  ['not_found', [404, 'not_found']],
  ['conflict', [409, 'conflict']],
  ['rate_limited', [429, 'rate_limited']],
  ['unavailable', [503, 'unavailable']],
]);

/** The `reason` an error of the form `{ reason }` carries, or undefined. */
function reasonOf(error: KeelwerkError): string | undefined {
  const { details } = error;
  const reason =
    typeof details === 'object' && details !== null
      ? (details as { reason?: unknown }).reason
      : undefined;
  return typeof reason === 'string' ? reason : undefined;
}

/**
 * The answer to a refused action: the route's own for the action's error code (`code:reason` for
 * one reason of it first), else the one of its kind (never the action's own words).
 */
export function refusalOf(error: KeelwerkError, refusals: Refusals | undefined): ApiError {
  const own = refusals?.[`${error.code}:${reasonOf(error)}`] ?? refusals?.[error.code];
  if (own !== undefined) return own;
  const [status, code] = answers.get(error.kind) ?? [500, 'internal'];
  const headers =
    error.kind === 'rate_limited' && error.retryAfter !== undefined
      ? { 'retry-after': String(Math.ceil(error.retryAfter)) }
      : undefined;
  const fields: Record<string, string[]> = {};
  if (error.kind === 'validation') {
    for (const issue of error.issues ?? []) {
      const name = issue.path.map(String).join('.') || 'body';
      fields[name] = [...(fields[name] ?? []), issue.message];
    }
  }
  return new ApiError(status, code, 'The request was refused.', {
    ...(Object.keys(fields).length === 0 ? {} : { fields }),
    ...(headers === undefined ? {} : { headers }),
  });
}
