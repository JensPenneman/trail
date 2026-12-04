import { describe, expect, test } from 'vitest';
import { staticPath } from '../src/static/static-path.ts';

describe('staticPath', () => {
  test.each([
    ['/', []],
    ['', []],
    ['/settings/x', ['settings', 'x']],
    ['/settings/', ['settings']],
    ['//assets///a.js', ['assets', 'a.js']],
    ['/assets/a%20b.js', ['assets', 'a b.js']],
    ['/caf%C3%A9.png', ['café.png']],
    ['/a%2eb', ['a.b']],
  ])('%j gives %j', (path, segments) => {
    expect(staticPath(path)).toEqual(segments);
  });

  test.each([
    '/..',
    '/../package.json',
    '/a/../b',
    '/./a',
    '/%2e%2e/%2e%2e/etc/passwd',
    '/%2E%2E/x',
    '/assets/..%2f..%2fDockerfile',
    '/assets/%2e%2e%2f%2e%2e%2fDockerfile',
    '/a%2fb',
    '/a%2Fb',
    '/..%5cx',
    '/a%5Cb',
    '/a\\b',
    '/%00',
    '/a%00.js',
    '/a\0b',
    '/.env',
    '/%2eenv',
    '/assets/.hidden.js',
    '/.well-known/x',
    '/%',
    '/%E0%A4%A',
    '/%ff',
  ])('%j names no file', (path) => {
    expect(staticPath(path)).toBeUndefined();
  });

  test('a long path is answered as plainly as a short one', () => {
    expect(staticPath(`/${'a/'.repeat(100_000)}`)).toHaveLength(100_000);
    expect(staticPath(`/${'%2e'.repeat(100_000)}`)).toBeUndefined();
  });
});
