import type { WebSettings } from '../read-settings.ts';
import { mapOrigins } from './map-origins.ts';
import { permissionsPolicy } from './permissions-policy.ts';

const twoYears = 63_072_000;

/**
 * The headers of every answer of the web module, the content security policy among them: nothing
 * inline, the own origin and the map's outside origins. HSTS and `upgrade-insecure-requests` only
 * when the public address is https, so plain http on a local address keeps working.
 */
export function securityHeaders(settings: WebSettings): Readonly<Record<string, string>> {
  const https = settings.publicUrl.startsWith('https://');
  const outside = mapOrigins(settings);
  const directives = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    `img-src ${["'self'", 'data:', 'blob:', ...outside].join(' ')}`,
    `connect-src ${["'self'", ...outside].join(' ')}`,
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "font-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ['upgrade-insecure-requests'] : []),
  ];
  return {
    'content-security-policy': directives.join('; '),
    'permissions-policy': permissionsPolicy,
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'origin-agent-cluster': '?1',
    'referrer-policy': 'same-origin',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'x-dns-prefetch-control': 'off',
    'x-download-options': 'noopen',
    'x-permitted-cross-domain-policies': 'none',
    'x-xss-protection': '0',
    ...(https ? { 'strict-transport-security': `max-age=${twoYears}; includeSubDomains` } : {}),
  };
}
