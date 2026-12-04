import { gzipSync } from 'node:zlib';
import { apiErrorSchema } from '@trail/contracts/errors';
import { afterEach, describe, expect, test } from 'vitest';
import { publicUrl, startApi, variablesOf } from './support/start-api.ts';

let current: Awaited<ReturnType<typeof startApi>> | undefined;
afterEach(async () => {
  await current?.runtime.stop();
  current = undefined;
});
const started = async (options: Parameters<typeof startApi>[0] = {}) => {
  current = await startApi(options);
  return current;
};

const json = { 'content-type': 'application/json' };
const errorOf = async (answer: Response) => apiErrorSchema.parse(await answer.json()).error;

describe('unknown paths and the error body', () => {
  test('an unknown /api path is a JSON 404 that the contract parses, never cached', async () => {
    const { send } = await started();
    const answer = await send('/api/nope');
    expect(answer.status).toBe(404);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    expect((await errorOf(answer)).code).toBe('not_found');
    expect((await errorOf(await send('/api'))).code).toBe('not_found');
  });

  test('a path outside /api that no page answers is a text 404', async () => {
    const { send } = await started();
    const answer = await send('/nowhere');
    expect(answer.status).toBe(404);
    expect(answer.headers.get('content-type')).toMatch(/^text\/plain/);
  });
});

describe('the origin rules of a request that changes something', () => {
  test('a POST without an allowed Origin is 403 origin_not_allowed, whatever it carries', async () => {
    const { send } = await started({
      variables: variablesOf(
        ['PUBLIC_URL', publicUrl],
        ['ADDITIONAL_ORIGINS', 'https://other.test'],
      ),
    });
    for (const origin of [undefined, 'https://evil.test', 'null', `${publicUrl}/path`]) {
      const answer = await send('/api/nope', {
        method: 'POST',
        headers: { ...json, ...(origin === undefined ? {} : { origin }) },
        body: '{}',
      });
      expect(answer.status, String(origin)).toBe(403);
      expect((await errorOf(answer)).code).toBe('origin_not_allowed');
    }
    // The public address and every additional origin pass the rule and meet the 404 of the path.
    for (const origin of [publicUrl, 'https://other.test']) {
      const answer = await send('/api/nope', {
        method: 'POST',
        headers: { ...json, origin },
        body: '{}',
      });
      expect(answer.status, origin).toBe(404);
    }
  });

  test('a request that another site made is 403 even from an allowed origin; the same origin passes', async () => {
    const { send } = await started();
    for (const site of ['cross-site', 'same-site']) {
      const answer = await send('/api/nope', {
        method: 'POST',
        headers: { ...json, origin: publicUrl, 'sec-fetch-site': site },
        body: '{}',
      });
      expect(answer.status, site).toBe(403);
      expect((await errorOf(answer)).code).toBe('origin_not_allowed');
    }
    const same = await send('/api/nope', {
      method: 'POST',
      headers: { ...json, origin: publicUrl, 'sec-fetch-site': 'same-origin' },
      body: '{}',
    });
    expect(same.status).toBe(404);
  });

  test('a safe request needs no Origin', async () => {
    const { send } = await started();
    expect((await send('/api/nope')).status).toBe(404);
  });
});

describe('what a signed-in browser may do from another site', () => {
  test('a cookie request that another site made is 403, whatever its method; its own pages and a request without a cookie pass', async () => {
    const { send } = await started();
    const cookie = { cookie: '__Host-keelwerk_session=made-up' };
    for (const site of ['cross-site', 'same-site']) {
      for (const method of ['GET', 'DELETE']) {
        const answer = await send('/api/nope', {
          method,
          headers: { ...cookie, 'sec-fetch-site': site },
        });
        expect(answer.status, `${method} ${site}`).toBe(403);
        // A cookie request that changes something meets the host's own rule first, in its own form.
        if (method === 'GET') expect((await errorOf(answer)).code).toBe('origin_not_allowed');
      }
    }
    for (const site of ['same-origin', 'none', undefined]) {
      const answer = await send('/api/nope', {
        headers: { ...cookie, ...(site === undefined ? {} : { 'sec-fetch-site': site }) },
      });
      expect(answer.status, String(site)).toBe(404);
    }
    // Without a cookie nothing is ambient: a request from anywhere meets the path.
    expect((await send('/api/nope', { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(
      404,
    );
  });
});

describe('bodies', () => {
  const post = (body: string | Uint8Array, headers: Record<string, string> = json) =>
    ({ method: 'POST', headers: { origin: publicUrl, ...headers }, body }) satisfies RequestInit;

  test('only JSON is taken: a form is 415 bad_request, a body that is not JSON is 400 bad_request', async () => {
    const { send } = await started();
    const form = await send(
      '/api/nope',
      post('name=Phone', { 'content-type': 'application/x-www-form-urlencoded' }),
    );
    expect(form.status).toBe(415);
    expect((await errorOf(form)).code).toBe('bad_request');
    for (const body of ['{not json', '"text"', '12']) {
      const bad = await send('/api/nope', post(body));
      expect(bad.status, body).toBe(400);
      expect((await errorOf(bad)).code).toBe('bad_request');
    }
    expect((await send('/api/nope', post('[1]'))).status).toBe(404);
  });

  test('a body over 100 KB is 413 payload_too_large, one of 100 KB passes, and a compressed one is 415', async () => {
    const { send } = await started();
    const body = (kb: number) => JSON.stringify({ padding: 'y'.repeat(kb * 1024 - 14) });
    expect(body(100).length).toBe(100 * 1024);
    const big = await send('/api/nope', post(body(101)));
    expect(big.status).toBe(413);
    expect((await errorOf(big)).code).toBe('payload_too_large');
    expect((await send('/api/nope', post(body(100)))).status).toBe(404);
    const packed = await send(
      '/api/nope',
      post(gzipSync('{}'), { ...json, 'content-encoding': 'gzip' }),
    );
    expect(packed.status).toBe(415);
    expect((await errorOf(packed)).code).toBe('bad_request');
  });
});

describe('paths of units that have not landed', () => {
  test('answer 503 unavailable with a readable message, behind the same rules', async () => {
    const { send } = await started();
    const answer = await send('/api/export');
    expect(answer.status).toBe(503);
    const error = await errorOf(answer);
    expect(error.code).toBe('unavailable');
    expect(error.message).toMatch(/not available/);
    const refused = await send('/api/v1/shares', { method: 'POST', headers: json, body: '{}' });
    expect(refused.status).toBe(403);
  });

  test('answer 503 too when the path holds an id, for every method of the later rows, and not for a path that is none of them', async () => {
    const { send } = await started();
    const id = '0f0e6c1a-7b5d-4a43-9f0c-2d1e8a3b4c5d';
    const unsafe = { headers: { ...json, origin: publicUrl }, body: '{}' };
    const later: [string, string][] = [
      ['GET', `/api/v1/devices/${id}`],
      ['PATCH', `/api/v1/devices/${id}`],
      ['GET', `/api/v1/devices/${id}/location`],
      ['GET', '/api/v1/insights/modes/walk'],
      ['PATCH', `/api/v1/shares/${id}`],
      ['DELETE', `/api/v1/shares/${id}`],
      ['POST', `/api/v1/shares/${id}/confirm`],
      ['POST', `/api/v1/shares/incoming/${id}/hide`],
      ['POST', `/api/v1/shares/incoming/${id}/unhide`],
      ['DELETE', `/api/v1/share-links/${id}`],
      ['DELETE', `/api/admin/invites/${id}`],
    ];
    for (const [method, path] of later) {
      const answer = await send(path, method === 'GET' ? {} : { method, ...unsafe });
      expect(answer.status, `${method} ${path}`).toBe(503);
      expect((await errorOf(answer)).code).toBe('unavailable');
    }
    const none: [string, string][] = [
      ['GET', `/api/v1/devices/${id}/nope`],
      ['PUT', `/api/v1/devices/${id}`],
      ['GET', `/api/v1/shares/${id}/confirm`],
    ];
    for (const [method, path] of none) {
      const answer = await send(path, method === 'GET' ? {} : { method, ...unsafe });
      expect(answer.status, `${method} ${path}`).toBe(404);
    }
  });
});
