import { findPlaintext } from '@keelwerk/testing';
import { describe, expect, test } from 'vitest';
import { canaryExport } from './support/coordinate-canaries.ts';

const { canaries, lines } = canaryExport();
const first = canaries[0] ?? '';
const [whole = '', decimals = ''] = first.split('.');
const hex = (text: string) => `\\x${Buffer.from(text).toString('hex')}`;
const base64 = (text: string) => Buffer.from(`padding ${text} padding`).toString('base64');

describe('the coordinate canaries of the made-up export', () => {
  test('there are sixteen distinct ones, all outside what a clock shows, and no original is left', () => {
    expect(new Set(canaries).size).toBe(16);
    for (const canary of canaries) expect(Number.parseInt(canary, 10)).toBeGreaterThanOrEqual(61);
    const text = lines.join('\n');
    const named = [...text.matchAll(/"(lat|lon)":(-?[\d.]+)/g)];
    expect(named.length).toBeGreaterThan(10);
    for (const [, name, value] of named) {
      expect(Number(value)).toBeGreaterThanOrEqual(name === 'lat' ? 61 : 101);
    }
  });

  test('the pairs and the copies in extra members are replaced too', () => {
    const pairs = [...lines.join('\n').matchAll(/"coordinates":\[(-?[\d.]+),(-?[\d.]+)\]/g)];
    expect(pairs.length).toBeGreaterThan(1);
    for (const [, lon, lat] of pairs) {
      expect(Number(lon)).toBeGreaterThanOrEqual(101);
      expect(Number(lat)).toBeGreaterThanOrEqual(61);
    }
  });

  test('every canary is caught as text, with zeros, as a JSON value, in an array text, as hex bytes and as base64', () => {
    for (const canary of canaries) {
      for (const text of [
        `r\t${canary}1\tx`,
        `r\t${canary}00000\tx`,
        `{"lon": ${canary}1}`,
        `{"coordinates":[${canary}1,${canary}2]}`,
        `r\t{${canary}1,${canary}2}\tx`,
        hex(`{"lon":${canary}1}`),
        base64(`{"lon":${canary}1}`),
      ]) {
        expect(findPlaintext(text, canaries), text).toContain(canary);
      }
    }
  });

  test('a text of times, time stamps and ordinary numbers gives no hit', () => {
    const text = [
      '2026-12-09 21:38:20.251234+01\t5420.25\t60.5\t190.5\t2:20.25',
      '2026-12-09T21:38:59.905Z\t1190.5\t12.345678\t0.4172',
      `${whole}\t${decimals.slice(0, 3)}`,
    ].join('\n');
    expect(findPlaintext(text, canaries)).toEqual([]);
  });
});
