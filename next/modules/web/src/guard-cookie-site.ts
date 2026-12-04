import { ApiError } from './api-error.ts';

/**
 * A browser that holds a session reaches the API from Trail's own pages only: a request with a
 * cookie that another site or a sibling site made is refused, whatever its method (a link or an
 * image there sends a GET with the cookie and no Origin). A request with a bearer token is no
 * ambient credential and passes from anywhere.
 */
export function guardCookieSite(request: Request, hasToken: boolean): void {
  const site = request.headers.get('sec-fetch-site');
  if (
    site !== null &&
    site !== 'same-origin' &&
    site !== 'none' &&
    request.headers.has('cookie') &&
    !hasToken
  ) {
    throw new ApiError(
      403,
      'origin_not_allowed',
      "A signed-in browser can use the API from Trail's own pages only.",
    );
  }
}
