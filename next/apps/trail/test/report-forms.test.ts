import { deviceTag } from '@trail-next/module-tracks/device-tag';
import { describe, expect, test } from 'vitest';
import { isLineKind, lineForms, lineOk } from '../ops/report-forms.ts';
import { examples, type Line } from './support/report-kit.ts';

const named = Object.entries(examples).map(([name, example]) => ({
  name,
  kind: name.split('+')[0] ?? '',
  example,
}));
const nullable = (kind: keyof typeof lineForms, member: string) =>
  lineForms[kind].some(([name, type]) => name === member && type.endsWith('?'));

describe("the report stream's closed list of lines", () => {
  test('has an example of every kind in the vectors file, and the file has none of another kind', () => {
    expect(new Set(named.map(({ kind }) => kind))).toEqual(new Set(Object.keys(lineForms)));
    for (const { kind, example } of named) expect(example.line).toBe(kind);
  });

  test('accepts every example, and each form of its nullable members', () => {
    for (const { kind, example } of named) {
      expect(isLineKind(kind) && lineOk(kind, example), kind).toBe(true);
    }
    const nulls = named.flatMap(({ kind, example }) =>
      Object.entries(example).filter(
        ([member, value]) => value === null && nullable(kind as never, member),
      ),
    );
    expect(nulls.length).toBeGreaterThan(5);
  });

  test.each(named)(
    '$name: refuses a member missing, an extra one, a wrong type, and null where the member may not be null',
    ({ kind, example }) => {
      const check = (changed: Line) => lineOk(kind as never, changed);
      for (const member of Object.keys(example).filter((name) => name !== 'line')) {
        const { [member]: _removed, ...without } = example;
        expect(check(without), `${member} missing`).toBe(false);
        expect(check({ ...example, [member]: { wrong: true } }), `${member} wrong`).toBe(false);
        if (!nullable(kind as never, member)) {
          expect(check({ ...example, [member]: null }), `${member} null`).toBe(false);
        }
      }
      expect(check({ ...example, extra: 1 })).toBe(false);
    },
  );

  test('refuses a cell that holds records and no digest, or a digest and no records', () => {
    const digest = 'f50871d14c198e22c629a383ccd1e1cf0dfe355d4bece706a0407abbd3de7973';
    for (const [kind, member] of [
      ['p.day', 'positions'],
      ['p.day', 'positionsKept'],
      ['s.day', 'events'],
    ] as const) {
      const example = examples[kind] ?? {};
      expect(lineOk(kind, { ...example, [member]: { n: 3, sha: digest } })).toBe(true);
      expect(lineOk(kind, { ...example, [member]: { n: 0, sha: '' } })).toBe(true);
      expect(lineOk(kind, { ...example, [member]: { n: 0, sha: digest } }), 'no records').toBe(
        false,
      );
      expect(lineOk(kind, { ...example, [member]: { n: 1, sha: '' } }), 'no digest').toBe(false);
    }
  });

  test("has an id only on production's side: the uuid members are the two device ids, and every tag is of its id", () => {
    const ids = Object.entries(lineForms).flatMap(([kind, members]) =>
      members
        .filter(([, type]) => type.replace('?', '') === 'uuid')
        .map(([name]) => `${kind}.${name}`),
    );
    expect(ids).toEqual(['p.device.deviceId', 'p.day.deviceId']);
    const device = examples['p.device'] ?? {};
    expect(device.tag).toBe(deviceTag(String(device.deviceId)));
    expect(examples['p.day']?.tag).toBe(deviceTag(String(device.deviceId)));
  });

  test('refuses what is not a line of the list', () => {
    expect(isLineKind('p.nonsense')).toBe(false);
    expect(isLineKind('state')).toBe(false);
    expect(isLineKind(undefined)).toBe(false);
  });
});
