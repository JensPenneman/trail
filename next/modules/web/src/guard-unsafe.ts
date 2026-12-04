import { ApiError } from './api-error.ts';
import { isJsonType } from './is-json-type.ts';
import { normaliseOrigin } from './normalise-origin.ts';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * The defence against cross-site requests on a request that changes something: an allowed
 * `Origin`, the same site when the browser says so, and JSON when there is a body. A cross-site
 * form post can satisfy none of them.
 */
export function guardUnsafe(
  request: Request,
  allowedOrigins: readonly string[],
  hasBody: boolean,
): void {
  if (safeMethods.has(request.method)) return;
  const origin = normaliseOrigin(request.headers.get('origin') ?? '');
  if (origin === undefined || !allowedOrigins.includes(origin)) {
    throw new ApiError(403, 'origin_not_allowed', 'This origin may not use the API.');
  }
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') {
    throw new ApiError(403, 'origin_not_allowed', 'Cross-site requests are not allowed.');
  }
  if (hasBody && !isJsonType(request)) {
    throw new ApiError(415, 'bad_request', 'Send the request body as application/json.');
  }
}
