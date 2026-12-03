import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { digestOf } from '../src/lib/digest-of.ts';
import { doubleText } from '../src/lib/double-text.ts';
import { float4Of } from '../src/lib/float4-of.ts';
import type { Stored } from '../src/lib/hour-content.ts';
import { jsonbText } from '../src/lib/jsonb-text.ts';
import { type Kind, recordText } from '../src/lib/record-text.ts';

type Entry = { record: Stored };
const vectors = (
  JSON.parse(readFileSync(new URL('canonical-vectors.json', import.meta.url), 'utf8')) as {
    kinds: Record<Kind, { records: Entry[] }>;
  }
).kinds;
const kinds = Object.keys(vectors) as Kind[];
const recordsOf = (kind: Kind) => vectors[kind].records.map(({ record }) => record);

describe('the pieces of the canonical form (the vectors file proves them against PostgreSQL)', () => {
  test('a double is the 16 hex digits of its bits, and -0 is 0', () => {
    expect(doubleText(1)).toBe('3ff0000000000000');
    expect(doubleText(-0)).toBe('0000000000000000');
    expect(doubleText(-1.5)).toBe('bff8000000000000');
  });

  test('a real is Math.fround, except for a number exactly halfway between two float4 values, which the decimal text decides', () => {
    for (const value of [0.1, 12.34, -123.456, 1e-30, 3.4e38, 0, 16777216]) {
      expect(float4Of(value)).toBe(Math.fround(value));
    }
    // 16777217 is halfway between 16777216 and 16777218 and its text is exact: the tie goes to the even one.
    expect(float4Of(16777217)).toBe(16777216);
    // Each of these is exactly halfway; its shortest text lies below (the smaller) or above (the larger).
    expect(float4Of(0.10000002011656761)).toBe(0.10000001639127731);
    expect(float4Of(0.1000000350177288)).toBe(0.10000003129243851);
    expect(float4Of(0.10000002756714821)).toBe(0.10000003129243851);
    expect(float4Of(-0.10000002011656761)).toBe(-0.10000001639127731);
    expect(Math.fround(0.10000002011656761)).not.toBe(0.10000001639127731);
  });

  test('jsonb text puts keys by their length in UTF-8 bytes and then those bytes, writes numbers in plain decimal, and separates by ", " and ": "', () => {
    const keys = Object.fromEntries([
      ['bb', 1],
      ['a', []],
      ['ccc', {}],
      ['é', null],
      ['aa', 'x"\\\n'],
    ]);
    expect(jsonbText(keys)).toBe('{"a": [], "aa": "x\\"\\\\\\n", "bb": 1, "é": null, "ccc": {}}');
    expect(jsonbText([1e21, 1.5e-7, -2.5e25, 123456789012345680000, -0, 0.1])).toBe(
      '[1000000000000000000000, 0.00000015, -25000000000000000000000000, 123456789012345680000, 0, 0.1]',
    );
    expect(jsonbText(5e-324)).toBe(`0.${'0'.repeat(323)}5`);
  });

  test("a record text holds null for a member that is missing, null or a JSON null, and the texts in the note's order", () => {
    const [full = {}] = recordsOf('events');
    const text = recordText('events', {
      recordedAt: '2025-03-01T08:15:02.000Z',
      action: 'a',
      extra: null,
    });
    expect(text).toBe('["1740816902000", "a", null, null, null]');
    expect(recordText('events', { ...full, extra: null })).toBe(
      recordText('events', { ...full, extra: undefined }),
    );
  });
});

describe('the digest of a kind', () => {
  test.each(kinds)(
    "%s: changing any single member of any record changes this kind's digest",
    (kind) => {
      const records = recordsOf(kind);
      const base = digestOf(kind, records);
      const changed = (value: unknown, member: string) => {
        if (value === null || value === undefined) return 7;
        if (typeof value === 'number') return value + (Math.abs(value) < 1e15 ? 1 : value * 2);
        if (typeof value === 'boolean') return !value;
        if (typeof value === 'string')
          return member.endsWith('At') ? '2030-01-01T00:00:00.000Z' : `${value}x`;
        return Array.isArray(value) ? [...value, 'x'] : { ...value, qq: 1 };
      };
      for (const [index, record] of records.entries()) {
        for (const member of Object.keys(record)) {
          const other = records.map((one, at) =>
            at === index ? { ...one, [member]: changed(one[member], member) } : one,
          );
          expect(digestOf(kind, other), `${kind} ${index} ${member}`).not.toEqual(base);
        }
      }
    },
  );

  test.each(kinds)('%s: is the same for the records in any order, and {0, ""} for none', (kind) => {
    const records = recordsOf(kind);
    expect(digestOf(kind, [...records].reverse())).toEqual(digestOf(kind, records));
    expect(digestOf(kind, [...records.slice(2), ...records.slice(0, 2)])).toEqual(
      digestOf(kind, records),
    );
    expect(digestOf(kind, [])).toEqual({ n: 0, sha: '' });
    expect(digestOf(kind, records).n).toBe(records.length);
  });
});
