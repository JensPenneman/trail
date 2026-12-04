import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';
import { interimScript } from '../src/interim/interim-script.ts';

const nextFor = (query: string): unknown =>
  runInNewContext(`${interimScript}\nnextOf();`, {
    ...Object.fromEntries([
      ['URL', URL],
      ['URLSearchParams', URLSearchParams],
    ]),
    document: { getElementById: () => null },
    location: { origin: 'https://trail.test', search: query },
  });

test('after sign-in only an address on the own site is followed; a tab or backslash form of another site is not', () => {
  expect(nextFor('?next=/map%3Fday%3D1%23x')).toBe('/map?day=1#x');
  expect(nextFor('')).toBe('/');
  expect(nextFor('?next=/%09/evil.test')).toBe('/');
  expect(nextFor('?next=/%5Cevil.test')).toBe('/');
  expect(nextFor('?next=//evil.test')).toBe('/');
  expect(nextFor('?next=https://evil.test/')).toBe('/');
});
