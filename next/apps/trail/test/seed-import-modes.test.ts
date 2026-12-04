import { describe, expect, test, vi } from 'vitest';
import {
  changing,
  edited,
  exportParsed,
  firstOf,
  inserting,
  type Line,
} from './support/export-edits.ts';
import { exportLines, importInto } from './support/import-export.ts';
import { useShadow } from './support/use-shadow.ts';

const started = useShadow();

describe('--check-only', () => {
  test('a good stream: exit 0, no runtime started, every table unchanged, counts equal the import', async () => {
    const shadow = await started();
    const invoked = vi.spyOn(shadow.operator, 'invoke');
    const unchanged = await shadow.watch();
    const checked = await importInto(shadow, ['--check-only'], exportLines);
    expect(checked.code).toBe(0);
    expect(invoked).not.toHaveBeenCalled();
    await unchanged();
    const imported = await importInto(shadow, [], exportLines);
    const { checkOnly, refused, nonShortestNumbers, ...counted } = checked.printed[0] ?? {};
    const { imported: done, ...same } = imported.printed[0] ?? {};
    expect([checkOnly, done]).toEqual([true, true]);
    expect(counted).toEqual(same);
    expect(counted).toMatchObject({ calls: 12, hourRows: 7, counts: { position: 9 } });
    expect([refused, nonShortestNumbers]).toEqual([{}, 0]);
  });

  test.each([
    ['a line out of order', edited((all) => inserting(5, all[1] as Line)(all)), 'out_of_order'],
    [
      'a count off by one',
      edited(changing('end', (end) => ({ counts: { ...(end.counts as Line), log: 4 } }))),
      'count_differs',
    ],
    [
      'a malformed instant',
      edited(changing('position', { recordedAt: '2025-03-01T08:15:02Z' })),
      'bad_form',
    ],
    ['a stream without its end', exportLines.slice(0, -1), 'no_end'],
  ])(
    '%s: exit non-zero, nothing printed but the code and the place',
    async (_name, lines, code) => {
      const answer = await importInto(undefined, ['--check-only'], lines);
      expect(answer.code).toBe(1);
      expect(answer.printed[0]).toMatchObject({ code });
      expect(
        Object.keys(answer.printed[0] ?? {}).every((name) =>
          ['code', 'kind', 'line'].includes(name),
        ),
      ).toBe(true);
    },
  );
});

describe('what production leaves empty and the tenant has no empty for', () => {
  test('a reject without a record is stored as the text null; a device without a preset is imported without one', async () => {
    const shadow = await started();
    const lines = edited(changing('reject', { record: null }));
    expect((await importInto(shadow, [], lines)).code).toBe(0);
    const first = firstOf(exportParsed(), 'reject');
    const rejects = await shadow.rows('tracks.reject');
    expect(rejects.find((row) => row.deviceId === first.deviceId)?.record).toBe('null');
    const devices = await shadow.rows('devices.device');
    expect(devices.map((row) => row.pendingPreset)).toEqual(['balanced', undefined, undefined]);
  });
});
