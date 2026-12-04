import { expect, test } from 'vitest';
import { ApiError } from '../src/api-error.ts';
import { guardCookieSite } from '../src/guard-cookie-site.ts';
import { plainIds } from '../src/plain-ids.ts';

const cross = (headers: Record<string, string> = {}) =>
  new Request('https://trail.test/api/x', {
    headers: { 'sec-fetch-site': 'cross-site', cookie: 'a=b', ...headers },
  });

test('a cross-site cookie request is refused, and the same request with a bearer token is no ambient credential and passes', () => {
  expect(() => guardCookieSite(cross(), false)).toThrow(ApiError);
  expect(() => guardCookieSite(cross(), true)).not.toThrow();
});

test('ids: a typed id of the framework renders as the plain UUID the contract has, and the plain UUID parses back to the same typed id', () => {
  const uuid = '0194c6e0-7a3b-7c1d-8e2f-3a4b5c6d7ff2';
  const typed = plainIds.parse('dev', uuid);
  expect(typed).toMatch(/^dev_[0-9a-z]{26}$/);
  expect(plainIds.render('dev', typed ?? '')).toBe(uuid);
  expect(plainIds.parse('dev', uuid.toUpperCase())).toBe(typed);
});

test('ids: anything that is no UUID, or a typed id of another prefix, is refused', () => {
  const typed = plainIds.parse('dev', '0194c6e0-7a3b-7c1d-8e2f-3a4b5c6d7ff2') ?? '';
  for (const plain of [
    '',
    'dev_x',
    '0194c6e0-7a3b-7c1d-8e2f',
    '0194c6e0-7a3b-0c1d-8e2f-3a4b5c6d7ff2',
    `${typed}`,
  ]) {
    expect(plainIds.parse('dev', plain), plain).toBeUndefined();
  }
  expect(plainIds.render('usr', typed)).toBeUndefined();
  expect(plainIds.render('dev', 'not an id')).toBeUndefined();
});
