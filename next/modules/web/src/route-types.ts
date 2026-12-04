import type { HttpContext } from '@keelwerk/core';

/** What a route is given: the request, its context and the JSON body of it (undefined without one). */
interface ApiCall {
  readonly request: Request;
  readonly ctx: HttpContext;
  readonly body: unknown;
}
export type Route = (call: ApiCall) => Response | Promise<Response>;
/** Routes by `METHOD /api/path`; every unit that lands adds its lines. */
export type Routes = ReadonlyMap<string, Route>;
