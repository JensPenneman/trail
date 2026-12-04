import type { HttpContext } from '@keelwerk/core';
import type { ApiError } from './api-error.ts';

/**
 * What a route is given: the request, its context, the JSON body of it (undefined without one) and
 * `invoke`, which calls an action as the caller of the request (their session, their client address)
 * over the transport `web`. A refusal of the action is an {@link ApiError}: the code of the action's
 * error in `refusals` decides its answer, any other becomes the answer of its kind.
 */
interface ApiCall {
  readonly request: Request;
  readonly ctx: HttpContext;
  readonly body: unknown;
  readonly invoke: (action: string, input: unknown, refusals?: Refusals) => Promise<unknown>;
  /** The same as `invoke` for the bearer of `token` (one that came in the query): it is judged by the resolvers of bearer tokens, as in the header. */
  readonly invokeBearing: (token: string) => ApiCall['invoke'];
  /** The cookies an action's hint sets (or clears) for this browser request, from the value the action answered: none when the hint does not apply. */
  readonly cookies: (action: string, value: unknown) => readonly string[];
}
export type Refusals = Readonly<Record<string, ApiError>>;
export type Route = (call: ApiCall) => Response | Promise<Response>;
/** Routes by `METHOD /api/path`; every unit that lands adds its lines. */
export type Routes = ReadonlyMap<string, Route>;
