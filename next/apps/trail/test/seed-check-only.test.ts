import { describe, expect, test } from 'vitest';
import { changing, edited, firstOf } from './support/export-edits.ts';
import { exportLines, importInto } from './support/import-export.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();

/** Values the import's actions refuse, each with the rule that names it. */
const faults = [
  [
    'a time zone nobody knows',
    changing('person', { timeZone: 'Mars/Base' }),
    'people.importPerson.timeZone',
  ],
  [
    'an app outside the list',
    changing('device', { app: 'carrier-pigeon' }),
    'devices.importDevice.app',
  ],
  [
    'a preset outside the list',
    changing('device', { pendingPreset: 'sprint' }),
    'devices.importDevice.pendingPreset',
  ],
  [
    'a text over its cap',
    changing('reject', { record: { text: 'x'.repeat(17 * 1024 * 1024) } }),
    'tracks.importRejects.rows',
  ],
] as const;

describe('--check-only applies the rules of the import', () => {
  test.each(faults)(
    '%s: counted by rule and exit 1 with no runtime, and the import refuses the same value',
    async (_name, edit, rule) => {
      const lines = edited(edit);
      const checked = await importInto(undefined, ['--check-only'], lines);
      expect(checked.code).toBe(1);
      expect(checked.printed[0]).toMatchObject({ checkOnly: true, refused: { [rule]: 1 } });
      const shadow = await started();
      const imported = await importInto(shadow, [], lines);
      expect(imported.code).toBe(1);
      expect(imported.printed[0]).toMatchObject({ code: 'core.validation' });
    },
  );

  test('counts every refusal under its rule, writes nothing, and prints nothing but numbers and fixed words beside the import counts', async () => {
    const shadow = await started();
    const unchanged = await shadow.watch();
    const lines = edited((all) => {
      for (const line of all.filter((one) => one.line === 'person')) line.timeZone = 'Mars/Base';
      firstOf(all, 'device').app = 'carrier-pigeon';
      return all;
    });
    const checked = await importInto(shadow, ['--check-only'], lines);
    expect(checked.code).toBe(1);
    expect(checked.printed).toEqual([
      expect.objectContaining({
        refused: { 'people.importPerson.timeZone': 2, 'devices.importDevice.app': 1 },
        nonShortestNumbers: 0,
      }),
    ]);
    expect(Object.keys(checked.printed[0] ?? {}).sort()).toEqual([
      'calls',
      'checkOnly',
      'counts',
      'hourRows',
      'largestHourBytes',
      'largestHourRecords',
      'nonShortestNumbers',
      'refused',
      'snapshotAt',
      'state',
    ]);
    await unchanged();
  });

  test('counts the numbers in the JSON members whose text is not the shortest form of the number, not those of plain columns, and exits 0', async () => {
    const first = exportLines.findIndex((line) => /"line"\s*:\s*"position"/.test(line));
    const odd = (columns: string, extra: string) =>
      exportLines.map((line, index) =>
        index === first
          ? line
              .replace(/"lat" ?: ?[^,]*,/, `"lat":${columns},`)
              .replace(/"extra" : .*$/, `"extra":${extra}}`)
          : line,
      );
    // whole numbers beyond 2^53 and the exponent forms of float8 text, at the foot of the JSON, count
    const counted = async (columns: string, extra: string) => {
      const checked = await importInto(undefined, ['--check-only'], odd(columns, extra));
      expect(checked.code).toBe(0);
      return checked.printed[0]?.nonShortestNumbers;
    };
    expect(odd('1', '{}')).not.toEqual(exportLines);
    expect(await counted('1', '{"a":1.0,"b":1e2,"c":[-0,0.10,0.5]}')).toBe(4);
    expect(await counted('5e-05', '{}')).toBe(0);
    expect(await counted('1.0', '2.50')).toBe(1);
    expect(await counted('5e-05', '{"a":12345678901234567890,"b":9007199254740993,"c":1e21}')).toBe(
      3,
    );
  });
});
