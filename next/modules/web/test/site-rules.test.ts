import { join } from 'node:path';
import { apiErrorSchema } from '@trail/contracts/errors';
import { describe, expect, test } from 'vitest';
import { publicUrl, startApi, variablesOf } from './support/start-api.ts';
import { site, started, stop } from './support/start-site.ts';

describe('the paths of units that have not landed', () => {
  test('/docs, /mcp and /map answer 503 unavailable, never the page, whatever the method', async () => {
    const send = await started();
    try {
      for (const [path, method] of [
        ['/docs', 'GET'],
        ['/docs/x', 'GET'],
        ['/mcp', 'GET'],
        ['/mcp', 'POST'],
        ['/map/style.json', 'GET'],
      ] as const) {
        const answer = await send(path, { method, ...(method === 'POST' ? { body: '{}' } : {}) });
        expect([path, answer.status]).toEqual([path, 503]);
        expect(apiErrorSchema.parse(await answer.json()).error.code).toBe('unavailable');
      }
    } finally {
      await stop();
    }
  });
});

describe('the headers', () => {
  const policyOf = async (extra: [string, string][] = [], url = publicUrl) => {
    const send = await started(extra, url);
    const page = await send('/');
    const api = await send('/api/health/live');
    await stop();
    return { page, api };
  };

  test('an https page has the policy with nothing inline, the map origins, HSTS and the rest of the set', async () => {
    const { page, api } = await policyOf();
    const policy = page.headers.get('content-security-policy') ?? '';
    expect(policy.split('; ')).toEqual([
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data: blob: https://tiles.openfreemap.org",
      "connect-src 'self' https://tiles.openfreemap.org",
      "worker-src 'self' blob:",
      "child-src 'self' blob:",
      "font-src 'self'",
      "manifest-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      'upgrade-insecure-requests',
    ]);
    expect(policy).not.toContain('unsafe-inline');
    expect(page.headers.get('strict-transport-security')).toBe(
      'max-age=63072000; includeSubDomains',
    );
    expect(page.headers.get('x-frame-options')).toBe('DENY');
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    expect(page.headers.get('referrer-policy')).toBe('same-origin');
    expect(page.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(page.headers.get('permissions-policy')).toContain('geolocation=()');
    expect(page.headers.get('permissions-policy')).toContain('publickey-credentials-get=(self)');
    // The API's answers carry the same set, and keep their own cache rule.
    expect(api.headers.get('content-security-policy')).toBe(policy);
    expect(api.headers.get('cache-control')).toBe('no-store');
  });

  test('an http address has neither HSTS nor upgrade-insecure-requests', async () => {
    const { page } = await policyOf([], 'http://localhost:8080');
    expect(page.headers.get('strict-transport-security')).toBeNull();
    expect(page.headers.get('content-security-policy')).not.toContain('upgrade-insecure-requests');
  });

  test('the map origins are the settings alone: the listed ones, the two styles and the imagery', async () => {
    const { page } = await policyOf([
      ['MAP_CONNECT_SRC', 'https://tiles.example.test, wss://live.example.test'],
      ['MAP_STYLE_LIGHT', 'https://light.example.test/style.json'],
      ['MAP_STYLE_DARK', 'https://dark.example.test/style.json'],
      ['MAP_STYLE_SATELLITE', 'https://imagery.example.test/{z}/{x}/{y}.jpg'],
      ['MAP_STYLE_SATELLITE_ATTRIBUTION', 'Imagery credit'],
    ]);
    const connect = (page.headers.get('content-security-policy') ?? '')
      .split('; ')
      .find((directive) => directive.startsWith('connect-src'));
    expect(connect).toBe(
      "connect-src 'self' https://tiles.example.test wss://live.example.test https://light.example.test https://dark.example.test https://imagery.example.test",
    );
  });
});

describe('the start', () => {
  test('without WEB_DIST_DIR the dashboard is not served: the API answers and / is a text 404', async () => {
    const api = await startApi();
    try {
      expect((await api.send('/api/health/live')).status).toBe(200);
      const answer = await api.send('/');
      expect([answer.status, await answer.text()]).toEqual([404, 'Not found.']);
      expect((await api.send('/docs')).status).toBe(503);
    } finally {
      await api.runtime.stop();
    }
  });

  test('a directory without index.html stops the start', async () => {
    const variables = variablesOf(
      ['PUBLIC_URL', publicUrl],
      ['WEB_DIST_DIR', join(site.outer, 'elsewhere')],
    );
    await expect(startApi({ variables })).rejects.toThrow(/index\.html/);
  });
});
