import { describe, expect, test } from 'vitest';
import { deviceTokenOf } from '../src/executors/overland-token.ts';

const token = `trl_${'aB3_-'.repeat(8)}xyz`;
const request = (path: string, authorization?: string) =>
  new Request(`http://api.test/api/overland${path}`, {
    ...(authorization === undefined ? {} : { headers: { authorization } }),
  });

describe('the token of an Overland request', () => {
  test('is the bearer token of the header, in any letter case of the scheme and any spacing, or else a query parameter', () => {
    const header = { token, header: true };
    expect(deviceTokenOf(request('', `Bearer ${token}`))).toEqual(header);
    expect(deviceTokenOf(request('', `  bEaReR \t ${token}  `))).toEqual(header);
    const query = { token, header: false };
    expect(deviceTokenOf(request(`?token=${token}`))).toEqual(query);
    expect(deviceTokenOf(request(`?access_token=${token}`))).toEqual(query);
    expect(deviceTokenOf(request(`?token=&access_token=${token}`))).toEqual(query);
    // The header wins over the query.
    expect(deviceTokenOf(request(`?token=trl_${'x'.repeat(43)}`, `Bearer ${token}`))).toEqual(
      header,
    );
  });

  test('is nothing when what was sent has not the shape of a token, so that it costs no lookup', () => {
    for (const authorization of [
      undefined,
      '',
      'Bearer',
      `Bearer  `,
      `Basic ${token}`,
      `Bearer ${token} extra`,
      `Bearer ${token}!`,
      `Bearer ${token.slice(1)}`,
      `Bearer ${token.toUpperCase()}`,
    ]) {
      expect(deviceTokenOf(request('', authorization)), String(authorization)).toBeUndefined();
    }
    expect(deviceTokenOf(request('?token=short'))).toBeUndefined();
    expect(deviceTokenOf(request(`?token=${token}x`))).toBeUndefined();
  });
});
