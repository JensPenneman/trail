import type { Clock, HttpContext, HttpHandler, Logger } from '@keelwerk/core';
import { addressLimit } from '../address-limit.ts';
import { ApiError } from '../api-error.ts';
import { errorResponse } from '../error-response.ts';
import { isJsonType } from '../is-json-type.ts';
import { keyIdOf } from '../mcp/key-id-of.ts';
import { mcpLimits } from '../mcp/limits.ts';
import { methodRefusalOf } from '../mcp/method-refusal.ts';
import { parsedBody } from '../mcp/parsed-body.ts';
import { normaliseOrigin } from '../normalise-origin.ts';

/** Only a key answers `/mcp`: its sign-in is the bearer's, never a cookie's and never the lack of one. */
const unauthorized = () =>
  new ApiError(401, 'unauthorized', 'Send an API key: Authorization: Bearer <key>.', {
    headers: { 'www-authenticate': 'Bearer realm="trail"' },
  });

/**
 * The body of at most `limit` bytes, read as it arrives: a longer one is refused before it is held
 * whole. Undefined when it is longer.
 */
async function boundedBody(request: Request, limit: number): Promise<Uint8Array | undefined> {
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) > limit) return undefined;
  const reader = request.body?.getReader();
  if (reader === undefined) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export interface McpRouteOptions {
  /** The origins the dashboard runs at (web's allowed origins). */
  readonly allowedOrigins: readonly string[];
  readonly clock: Clock;
  readonly log: Logger;
  /** Answers a call that passed every check: the protocol (the library's handler, see `mcp/protocol.ts`). */
  readonly serve: (request: Request, ctx: HttpContext) => Promise<Response>;
}

/**
 * `POST /mcp`: the checks that stand before the protocol, in this order. Anything but POST is 405
 * (`Allow: POST`); an Origin that is present and not the dashboard's is 403; a caller that is not an
 * API key (no key, a cookie session) is 401 with `WWW-Authenticate`; a key over its calls in a minute is
 * 429; a Content-Type that is not JSON, an encoded body or a body that does not parse is 415; one over
 * 64 KiB is 413; a batch is 400. Only then the call goes to `serve`. The query is never read: a key in it counts as no key.
 */
export function mcpRoute(options: McpRouteOptions): HttpHandler {
  const calls = addressLimit({
    limit: mcpLimits.callsPerMinute,
    windowMs: 60_000,
    clock: options.clock,
  });

  const answer = async (request: Request, ctx: HttpContext): Promise<Response> => {
    if (request.method !== 'POST') {
      throw new ApiError(405, 'method_not_allowed', 'Use POST for MCP.', {
        headers: { allow: 'POST' },
      });
    }
    if (ctx.path !== '/') throw new ApiError(404, 'not_found', 'No such route.');
    const origin = request.headers.get('origin');
    if (origin !== null) {
      const allowed = normaliseOrigin(origin);
      if (allowed === undefined || !options.allowedOrigins.includes(allowed)) {
        throw new ApiError(403, 'origin_not_allowed', 'This origin may not call the MCP endpoint.');
      }
    }
    const keyId = keyIdOf(ctx.session.principal);
    if (keyId === undefined) throw unauthorized();
    const wait = calls.take(keyId);
    if (wait !== undefined) {
      throw new ApiError(429, 'rate_limited', 'Too many calls. Wait a minute and try again.', {
        headers: { 'retry-after': String(wait) },
      });
    }
    if (!isJsonType(request)) {
      throw new ApiError(415, 'bad_request', 'Send the request body as application/json.');
    }
    const encoding = request.headers.get('content-encoding');
    if (encoding !== null && encoding.trim().toLowerCase() !== 'identity') {
      throw new ApiError(415, 'bad_request', 'Unsupported request body encoding.');
    }
    const bytes = await boundedBody(request, mcpLimits.bodyBytes);
    if (bytes === undefined) {
      throw new ApiError(413, 'payload_too_large', 'The request body is over 64 KiB.');
    }
    const parsed = parsedBody(bytes);
    if (parsed === undefined) {
      throw new ApiError(415, 'bad_request', 'Send the request body as application/json.');
    }
    if (Array.isArray(parsed)) {
      throw new ApiError(400, 'bad_request', 'A batch is not accepted: send one call per request.');
    }
    const refused = methodRefusalOf(parsed);
    if (refused !== undefined) return refused;
    // The protocol needs none of the caller's credentials: its copy carries neither.
    const headers = new Headers(request.headers);
    headers.delete('authorization');
    headers.delete('cookie');
    const copy = new Request(request.url, {
      method: 'POST',
      headers,
      body: bytes,
      signal: ctx.signal,
    });
    return options.serve(copy, ctx);
  };

  return async (request, ctx) => {
    let response: Response;
    try {
      response = await answer(request, ctx);
    } catch (error) {
      if (error instanceof ApiError) {
        response = errorResponse(error);
      } else {
        options.log.error('The MCP request failed.', {
          requestId: ctx.requestId,
          error: error instanceof Error ? error.name : 'unknown',
        });
        response = errorResponse(
          new ApiError(500, 'internal', 'Something went wrong on the server.'),
        );
      }
    }
    response.headers.set('cache-control', 'no-store');
    return response;
  };
}
