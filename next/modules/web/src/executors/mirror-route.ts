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
 * The command id of a message: 32 hex characters of its MAC in the form of a version 4 id (the
 * grammar the framework takes). Ids are random elsewhere; here the same bytes posted again must
 * meet the first receipt and store nothing. That rests on the MAC being part of a keyed hash:
 * unreadable without the key, and in the events' meta for good. Production signs every attempt
 * anew (a new `sentAt`, so a new MAC) and never sends the same bytes twice.
 */
const commandIdOf = (mac: string) =>
  `${mac.slice(0, 8)}-${mac.slice(8, 12)}-4${mac.slice(13, 16)}-${'89ab'[Number.parseInt(mac.charAt(16), 16) % 4]}${mac.slice(17, 20)}-${mac.slice(20, 32)}`;

/**
 * `POST /apply` of the mirror: reads the message strictly, hands it to `tracks.mirrorApply` with the
 * command id of its MAC (a message posted again is answered from its first receipt, and a forged one
 * leaves no receipt: the action's refusal of it is retryable, so it is never pinned to an id) and
 * answers the receipt. A refusal is an error code and never a receipt, a message or a part of one;
 * nothing of the body is logged. The invocation carries the transport `web`, not the host's `http`:
 * the rule that denies the action over the general endpoints (the app's policies) names `http`,
 * and this route stays the one way in. The caller's User-Agent, the one large value a caller
 * chooses that a receipt keeps, is not handed on.
 */
export function mirrorRoute(invoker: Invoker, log: Logger): HttpHandler {
  return async (request, ctx) => {
    if (ctx.path !== '/apply') return answer(404, { error: 'not_found' });
    if (request.method !== 'POST') {
      return answer(405, { error: 'method_not_allowed' }, { allow: 'POST' });
    }
    const input = readMirrorMessage(new Uint8Array(await request.arrayBuffer()));
    if (input === undefined) return answer(400, { error: 'malformed' });
    const { 'user-agent': _agent, ...headers } = ctx.carrier.headers ?? {};
    const outcome = await invoker.invoke({
      action: 'tracks.mirrorApply',
      input,
      commandId: commandIdOf(String(input.mac)),
      carrier: { ...ctx.carrier, transport: 'web', headers },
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
