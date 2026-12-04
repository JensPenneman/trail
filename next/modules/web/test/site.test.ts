import { describe, expect, test } from 'vitest';
import { page, secret, site, started, stop } from './support/start-site.ts';

describe('the page and the client routes', () => {
  test('/, a client route and the pages without a file name give index.html, revalidated', async () => {
    const send = await started();
    try {
      for (const path of [
        '/',
        '/settings/x',
        '/settings/',
        '/s',
        '/login',
        '/link/abc',
        '/invite/abc',
        '/history',
      ]) {
        const answer = await send(path);
        expect([path, answer.status], path).toEqual([path, 200]);
        expect(answer.headers.get('cache-control')).toBe('no-cache');
        expect(answer.headers.get('content-type')).toBe('text/html; charset=utf-8');
        expect(await answer.text()).toBe(page);
      }
      const head = await send('/settings/x', { method: 'HEAD' });
      expect([head.status, await head.text()]).toEqual([200, '']);
    } finally {
      await stop();
    }
  });

  test('a validator answers 304; hashed assets are immutable and other files revalidate', async () => {
    const send = await started();
    try {
      const asset = await send('/assets/index-abc123.js');
      expect(asset.status).toBe(200);
      expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect(asset.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
      expect(await asset.text()).toBe('console.log(1);');
      const etag = asset.headers.get('etag') ?? '';
      expect(
        (await send('/assets/index-abc123.js', { headers: { 'if-none-match': etag } })).status,
      ).toBe(304);
      expect(
        (await send('/assets/index-abc123.js', { headers: { 'if-none-match': 'W/"x"' } })).status,
      ).toBe(200);
      for (const [path, type] of [
        ['/manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
        ['/favicon.svg', 'image/svg+xml'],
        ['/icon-192.png', 'image/png'],
        ['/robots.txt', 'text/plain; charset=utf-8'],
        ['/index.html', 'text/html; charset=utf-8'],
      ] as const) {
        const answer = await send(path);
        expect([
          path,
          answer.status,
          answer.headers.get('cache-control'),
          answer.headers.get('content-type'),
        ]).toEqual([path, 200, 'no-cache', type]);
      }
    } finally {
      await stop();
    }
  });

  test('a missing file, a missing asset and the map assets are a text 404', async () => {
    const send = await started();
    try {
      for (const path of [
        '/x.png',
        '/assets/nope.js',
        '/assets/nope',
        '/assets',
        '/map-assets/font.pbf',
        '/map-assets',
        '/a/b/c.js',
      ]) {
        const answer = await send(path);
        expect([path, answer.status, answer.headers.get('content-type')], path).toEqual([
          path,
          404,
          'text/plain; charset=utf-8',
        ]);
        expect(await answer.text()).toBe('Not found.');
      }
    } finally {
      await stop();
    }
  });

  test('a method other than GET and HEAD is a text 404', async () => {
    const send = await started();
    try {
      const answer = await send('/', { method: 'POST', body: '{}' });
      expect([answer.status, await answer.text()]).toEqual([404, 'Not found.']);
    } finally {
      await stop();
    }
  });

  test('the explicit routes of the interim sign-in stand before the files', async () => {
    const send = await started();
    try {
      const answer = await send('/sign-in.html');
      expect(answer.status).toBe(200);
      expect(await answer.text()).not.toBe(page);
      expect(answer.headers.get('content-security-policy')).toContain("default-src 'none'");
    } finally {
      await stop();
    }
  });
});

describe('paths that must never reach a file outside the build', () => {
  const hostile = [
    '/../package.json',
    '/../secret.txt',
    '/%2e%2e/secret.txt',
    '/%2e%2e/%2e%2e/etc/passwd.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/assets/..%2f..%2fDockerfile',
    '/assets/%2e%2e%2fsecret.txt',
    '/..%2fsecret.txt',
    '/%2e%2e%2f%2e%2e%2fsecret.txt',
    '/%5c..%5csecret.txt',
    '/assets/..%5csecret.txt',
    '/%00',
    '/a%00.js',
    '/index.html%00.png',
    '/%2e%2e%00.txt',
    '/.env',
    '/%2eenv',
    '/assets/.hidden.js',
    '/assets/%2ehidden.js',
    '/.git/config',
    '/leak.txt',
    '/assets/leak.js',
    '/linked/secret.txt',
    '/%E0%A4%A.txt',
    '/%',
    '/elsewhere/secret.txt',
  ];

  test('each answers a text 404 and no answer holds what lies outside the build', async () => {
    const send = await started();
    try {
      for (const path of hostile) {
        const answer = await send(path);
        const text = await answer.text();
        expect(
          [path, answer.status, text.includes(secret), text.includes('KEY=value')],
          path,
        ).toEqual([path, 404, false, false]);
      }
    } finally {
      await stop();
    }
  });

  test('a link to a directory outside the build is a client route, never the files behind it', async () => {
    const send = await started();
    try {
      const answer = await send('/linked');
      expect([answer.status, await answer.text()]).toEqual([200, page]);
    } finally {
      await stop();
    }
  });

  test('a path that the address parser makes into a plain one names no file either', async () => {
    const send = await started();
    try {
      // The parser resolves `..` before the host sees the path: this is a client route, the page.
      const answer = await send('/%2e%2e/%2e%2e/etc/passwd');
      expect([answer.status, await answer.text()]).toEqual([200, page]);
    } finally {
      await stop();
    }
  });

  test('a link that leaves the build and a dotfile are not in the list the host serves from', async () => {
    const send = await started();
    try {
      for (const path of ['/leak.txt', '/.env', '/assets/leak.js', '/linked/secret.txt']) {
        expect((await send(path)).status, path).toBe(404);
      }
    } finally {
      await stop();
    }
  });
});

describe('/sw.js', () => {
  test('is 200, revalidated, and its shell list names files that the host answers', async () => {
    const send = await started();
    try {
      const answer = await send('/sw.js');
      expect(answer.status).toBe(200);
      expect(answer.headers.get('cache-control')).toBe('no-cache');
      expect(answer.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
      const worker = await answer.text();
      expect(site.shell.map((file) => file.url).sort()).toEqual([
        '/assets/index-abc123.css',
        '/assets/index-abc123.js',
        '/favicon.svg',
        '/icon-192.png',
        '/index.html',
        '/manifest.webmanifest',
      ]);
      for (const { url } of site.shell) {
        expect(worker).toContain(JSON.stringify(url));
        expect((await send(url)).status, url).toBe(200);
      }
    } finally {
      await stop();
    }
  });
});
