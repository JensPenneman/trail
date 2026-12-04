import type { HttpHandler } from '@keelwerk/core';
import { ApiError } from '../api-error.ts';
import { errorResponse } from '../error-response.ts';
import type { StaticFile } from './static-file.ts';
import { staticPath } from './static-path.ts';

/** Paths of units that have not landed (the reference, the agents' endpoint, the map's own tiles): 503, never the page. */
const later = new Set(['docs', 'mcp', 'map']);

const immutable = 'public, max-age=31536000, immutable';

const notFound = () =>
  new Response('Not found.', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' },
  });

/**
 * The dashboard's files: a file of the list by its path, `/assets` for a year, every other file and
 * the page revalidated; a path with no file extension that names no file is a page of the client
 * (the page itself); any other missing path is a 404 text. Only files of `files` are ever answered;
 * the path never reaches the file system. GET and HEAD only.
 */
export const siteHandler =
  (files: ReadonlyMap<string, StaticFile>): HttpHandler =>
  (request, ctx) => {
    const segments = staticPath(ctx.path);
    const [first = ''] = segments ?? [];
    if (later.has(first)) {
      return Promise.resolve(
        errorResponse(
          new ApiError(503, 'unavailable', 'This is not available in this version of Trail yet.'),
        ),
      );
    }
    const read = request.method === 'GET' || request.method === 'HEAD';
    if (segments === undefined || !read || first === 'map-assets')
      return Promise.resolve(notFound());
    const name = segments.join('/');
    const last = segments.at(-1) ?? '';
    const found = files.get(name);
    if (found === undefined && (first === 'assets' || last.includes('.'))) {
      return Promise.resolve(notFound());
    }
    const file = found ?? files.get('index.html');
    if (file === undefined) return Promise.resolve(notFound());
    const headers = {
      'content-type': file.type,
      'cache-control': first === 'assets' ? immutable : 'no-cache',
      etag: file.etag,
    };
    const unchanged = request.headers.get('if-none-match') === file.etag;
    return Promise.resolve(
      unchanged
        ? new Response(null, { status: 304, headers })
        : new Response(request.method === 'HEAD' ? null : file.body, { headers }),
    );
  };
