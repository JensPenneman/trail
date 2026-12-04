import type { HttpContext } from '@keelwerk/core';

/** The client address the host names (the socket peer, or a forwarded one from a trusted proxy). */
export const addressOf = (ctx: HttpContext): string =>
  ctx.carrier.connection?.remote.address ?? 'unknown';
