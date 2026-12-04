import type { Invoker, KeelwerkError } from '@keelwerk/core';
import { ApiError } from '../api-error.ts';
import type { Route } from '../route-types.ts';

type Call = Parameters<Route>[0];

const messageOf = (error: KeelwerkError): string => error.message;

/** The API answer of an action's refusal; a kind this API does not know is a failure of the server (500, logged by the chain). */
function refusal(error: KeelwerkError): ApiError {
  switch (error.kind) {
    case 'not_found':
      return new ApiError(404, 'not_found', messageOf(error));
    case 'conflict':
      return new ApiError(409, 'conflict', messageOf(error));
    case 'validation':
      return new ApiError(400, 'validation_failed', messageOf(error));
    case 'forbidden':
      return new ApiError(403, 'forbidden', messageOf(error));
    case 'unauthenticated':
      return new ApiError(401, 'unauthorized', 'Sign in to continue.');
    case 'rate_limited':
      return new ApiError(429, 'rate_limited', 'Too many requests. Wait a moment and try again.');
    default:
      throw error;
  }
}

/**
 * Calls an action as the person of the request (the session the host resolved) and answers its
 * value; a request with no signed-in person is 401 before the action is called. An action's own
 * refusal becomes the API's error body.
 */
export async function runAsUser<O>(
  invoker: Invoker,
  call: Call,
  action: string,
  input: unknown,
): Promise<O> {
  const { ctx } = call;
  if (ctx.session.principal.kind !== 'user') {
    throw new ApiError(401, 'unauthorized', 'Sign in to continue.');
  }
  const outcome = await invoker.invoke<unknown, O>({
    action,
    input,
    carrier: { ...ctx.carrier, transport: 'web' },
    session: ctx.session,
    requestId: ctx.requestId,
    signal: ctx.signal,
  });
  if (!outcome.ok) throw refusal(outcome.error);
  return outcome.value;
}
