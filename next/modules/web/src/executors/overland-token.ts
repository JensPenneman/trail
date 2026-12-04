const base64url = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

/** Whether a text has the shape of a device token: `trl_` and 43 base64url characters. Anything else costs no lookup. */
const isDeviceToken = (value: string): boolean =>
  value.length === 47 &&
  value.startsWith('trl_') &&
  [...value.slice(4)].every((char) => base64url.includes(char));

/** The value of `Authorization: Bearer <value>` (any letter case), or undefined. */
function bearerOf(header: string | null): string | undefined {
  const trimmed = header?.trim() ?? '';
  const gap = trimmed.search(/\s/);
  if (gap < 0 || trimmed.slice(0, gap).toLowerCase() !== 'bearer') return undefined;
  const value = trimmed.slice(gap).trim();
  return value === '' || value.search(/\s/) >= 0 ? undefined : value;
}

/**
 * The device token of an Overland request: `Authorization: Bearer ...`, else `?token=` or
 * `?access_token=` for clients that cannot set headers, and which of the two it came in. A value
 * that is not shaped like a token is as good as none.
 */
export function deviceTokenOf(
  request: Request,
): { readonly token: string; readonly header: boolean } | undefined {
  const query = new URL(request.url).searchParams;
  const bearer = bearerOf(request.headers.get('authorization'));
  const token =
    bearer ??
    [query.get('token'), query.get('access_token')].find(
      (value) => value !== null && value !== '',
    ) ??
    undefined;
  return token !== undefined && isDeviceToken(token)
    ? { token, header: bearer !== undefined }
    : undefined;
}
