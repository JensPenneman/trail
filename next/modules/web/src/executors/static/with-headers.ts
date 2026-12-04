import type { HttpHandler } from '@keelwerk/core';

/** A handler whose answers carry `headers` where they set no header of that name themselves. */
export const withHeaders =
  (handler: HttpHandler, headers: Readonly<Record<string, string>>): HttpHandler =>
  async (request, ctx) => {
    const response = await handler(request, ctx);
    for (const [name, value] of Object.entries(headers)) {
      if (!response.headers.has(name)) response.headers.set(name, value);
    }
    return response;
  };
