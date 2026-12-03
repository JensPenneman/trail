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
  test("a good stream with the mirror off: exit 0, the state check reported failed, no runtime started, every table unchanged, counts equal the import's", async () => {
    const shadow = await started();
    const invoked = vi.spyOn(shadow.operator, 'invoke');
    const unchanged = await shadow.watch();
    const off = edited(changing('state', { enabled: false }));
    const checked = await importInto(shadow, ['--check-only'], off);
    expect(checked.code).toBe(0);
    expect(checked.printed[0]?.state).toEqual({
      enabled: 'failed',
      failedWrites: 'passed',
      afterOn: 'passed',
      heartbeat: 'passed',
      notFuture: 'passed',
    });
    expect(invoked).not.toHaveBeenCalled();
    await unchanged();
    const imported = await importInto(shadow, [], exportLines);
    const { checkOnly, state, refused, nonShortestNumbers, ...counted } = checked.printed[0] ?? {};
    const { imported: done, ...same } = imported.printed[0] ?? {};
    expect([checkOnly, done]).toEqual([true, true]);
    expect(counted).toEqual(same);
    expect(counted).toMatchObject({ calls: 13, hourRows: 7, counts: { position: 9, outbox: 8 } });
    expect([state, refused, nonShortestNumbers]).toEqual([expect.anything(), {}, 0]);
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

describe('--mark', () => {
  test('without an import record, or with a person imported after it: refused, unseeded', async () => {
    const shadow = await started();
    expect(await importInto(shadow, ['--mark'], [])).toEqual({
      code: 1,
      printed: [{ code: 'not_recorded' }],
    });
    await importInto(shadow, [], exportLines);
    await shadow.operator.invoke('people.importPerson', {
      personId: '0197a0c4-5e1b-7d2f-8a3b-0000000000ff' as never,
      timeZone: 'UTC',
    });
    expect(await importInto(shadow, ['--mark'], [])).toEqual({
      code: 1,
      printed: [{ code: 'status_differs' }],
    });
    expect(await shadow.operator.invoke('tracks.seedStatus', {})).toMatchObject({ seeded: false });
  });

  test("after a recorded import it seeds with the record's snapshot, and a second --mark changes nothing", async () => {
    const shadow = await started();
    await importInto(shadow, [], exportLines);
    expect((await importInto(shadow, ['--mark'], [])).code).toBe(0);
    const [seed] = await shadow.rows('tracks.seedState');
    expect(seed?.snapshotAt).toEqual(Temporal.Instant.from('2025-03-01T12:00:00.000Z'));
    const unchanged = await shadow.watch();
    expect(await importInto(shadow, ['--mark'], [])).toEqual({
      code: 1,
      printed: [{ code: 'already_seeded' }],
    });
    await unchanged();
  });
});

describe('what production leaves empty and the shadow has no empty for', () => {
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
