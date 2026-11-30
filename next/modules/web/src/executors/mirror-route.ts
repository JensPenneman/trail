import type { HttpHandler, Invoker, Logger } from '@keelwerk/core';
import { readMirrorMessage } from '../read-mirror-message.ts';

const statusOfKind: ReadonlyMap<string, number> = new Map([
  ['unauthenticated', 401],
  ['validation', 400],
  ['conflict', 409],
  ['rate_limited', 429],
]);

const answer = (status: number, body: unknown, headers?: Record<string, string>) =>
  Response.json(body, { status, ...(headers === undefined ? {} : { headers }) });

/**
 * `POST /apply` of the mirror: reads the message strictly, hands it to `tracks.mirrorApply` without
 * a command id (each attempt of production is decided anew, since a receipt is tied to its attempt's
 * MAC) and answers the receipt. A refusal is an error code and never a receipt, a message or a part
 * of one; nothing of the body is logged.
 */
export function mirrorRoute(invoker: Invoker, log: Logger): HttpHandler {
  return async (request, ctx) => {
    if (ctx.path !== '/apply') return answer(404, { error: 'not_found' });
    if (request.method !== 'POST') {
      return answer(405, { error: 'method_not_allowed' }, { allow: 'POST' });
    }
    const input = readMirrorMessage(new Uint8Array(await request.arrayBuffer()));
    if (input === undefined) return answer(400, { error: 'malformed' });
    const outcome = await invoker.invoke({
      action: 'tracks.mirrorApply',
      input,
      carrier: ctx.carrier,
      session: ctx.session,
      requestId: ctx.requestId,
      signal: ctx.signal,
    });
    if (outcome.ok) return answer(200, outcome.value);
    const status = statusOfKind.get(outcome.error.kind) ?? 500;
    if (status === 500) {
      log.error('The mirror request failed.', {
        requestId: ctx.requestId,
        code: outcome.error.code,
      });
    }
    return answer(status, { error: outcome.error.code });
  };
}
