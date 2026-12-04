import type { Route, Routes } from './route-types.ts';

/**
 * Finds the route of `METHOD /api/path`: the exact key first, then the keys that hold `:name`
 * segments (a segment of the path, never empty, never `/`). `HEAD` finds the `GET` route.
 */
export function matchRoute(routes: Routes, method: string, path: string): Route | undefined {
  const verb = method === 'HEAD' ? 'GET' : method;
  const exact = routes.get(`${verb} ${path}`);
  if (exact !== undefined) return exact;
  const segments = path.split('/');
  for (const [key, route] of routes) {
    if (!key.includes('/:') || !key.startsWith(`${verb} `)) continue;
    const pattern = key.slice(verb.length + 1).split('/');
    if (
      pattern.length === segments.length &&
      pattern.every((part, at) =>
        part.startsWith(':') ? segments[at] !== '' : part === segments[at],
      )
    ) {
      return route;
    }
  }
  return undefined;
}
