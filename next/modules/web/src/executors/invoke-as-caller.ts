import type { HttpContext, Invoker } from '@keelwerk/core';
import { refusalOf } from '../refusal-of.ts';
import type { Refusals } from '../route-types.ts';

/**
 * Calls an action as the caller of a request: their session and carrier (so the client address the
 * host trusts is the one a rate limit counts), the transport `web` (which no rule of the app denies
 * for a signed-in caller). Answers the value; a refusal throws. With `token` the caller is whoever
 * the bearer resolvers say that token is (as if it had come in the header), not the request's session.
 */
export const invokeAsCaller =
  (invoker: Invoker, ctx: HttpContext, token?: string) =>
  async (action: string, input: unknown, refusals?: Refusals): Promise<unknown> => {
    const outcome = await invoker.invoke({
      action,
      input,
      carrier: { ...ctx.carrier, transport: 'web', ...(token === undefined ? {} : { token }) },
      ...(token === undefined ? { session: ctx.session } : {}),
      requestId: ctx.requestId,
      signal: ctx.signal,
    });
    if (outcome.ok) return outcome.value;
    throw refusalOf(outcome.error, refusals);
  };
