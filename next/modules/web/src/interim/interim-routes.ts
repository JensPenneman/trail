import type { HttpHandler } from '@keelwerk/core';
import { interimScript } from './interim-script.ts';
import { setPasswordPage } from './set-password-page.ts';
import { signInPage } from './sign-in-page.ts';

const pageHeaders = {
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy':
    "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
const scriptHeaders = { 'content-type': 'text/javascript; charset=utf-8' };

const fixed =
  (body: string, headers: Record<string, string>): HttpHandler =>
  (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return Promise.resolve(
        new Response('Method not allowed.', {
          status: 405,
          headers: { allow: 'GET, HEAD', 'content-type': 'text/plain' },
        }),
      );
    }
    return Promise.resolve(
      new Response(request.method === 'HEAD' ? null : body, {
        headers: {
          ...headers,
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
        },
      }),
    );
  };

/**
 * The pages of the interim sign-in (they stand until passkeys return): plain files with an
 * extension, because the dashboard's service worker answers every other navigation from its cached
 * shell. They are mounted before the static files.
 */
export const interimRoutes: ReadonlyMap<string, HttpHandler> = new Map([
  ['/sign-in.html', fixed(signInPage, pageHeaders)],
  ['/set-password.html', fixed(setPasswordPage, pageHeaders)],
  ['/interim-sign-in.js', fixed(interimScript, scriptHeaders)],
]);
