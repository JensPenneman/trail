import { describe, expect, test } from 'vitest';
import {
  counted,
  deviceLine,
  directoryOf,
  personLine,
  personOf,
  syncInto,
} from './support/sync-kit.ts';
import { useSeededShadow } from './support/upload-kit.ts';
import { deviceIdOf, personId } from './support/upload-message.ts';

const { started, seeded } = useSeededShadow();
const manyDevices = (count: number) =>
  Array.from({ length: count }, (_, n) =>
    deviceLine(`01900000-0000-7000-8000-${(n + 4096).toString(16).padStart(12, '0')}`, personId),
  );

describe('the directory sync refuses', () => {
  test('before the seed, an export older than the seed or than the last sync, and prints one code line, writing nothing', async () => {
    const unseeded = await started();
    const lines = directoryOf([personLine(personId)], []);
    expect(await syncInto(unseeded, lines)).toEqual({
      code: 1,
      printed: [{ code: 'tracks.not_seeded' }],
    });
    const current = await seeded();
    const stale = async (snapshotAt: string) => {
      const unchanged = await current.watch();
      const answer = await syncInto(current, directoryOf([personLine(personId)], [], snapshotAt));
      await unchanged();
      return answer;
    };
    // the seed was taken at 11:00:00
    expect(await stale('2026-11-30T10:59:59.999Z')).toEqual({
      code: 1,
      printed: [{ code: 'tracks.stale_export' }],
    });
    expect((await syncInto(current, directoryOf([personLine(personId)], []))).code).toBe(0);
    // an older export run late is refused, an export of the same time is read again
    expect(await stale('2026-11-30T11:29:59.999Z')).toEqual({
      code: 1,
      printed: [{ code: 'tracks.stale_export' }],
    });
    expect((await syncInto(current, directoryOf([personLine(personId)], []))).code).toBe(0);
  });

  test.each([
    ['a stream without its end', (all: string[]) => all.slice(0, -1), 'no_end'],
    [
      'an end whose counts differ',
      (all: string[]) => [...all.slice(0, -1), '{"line":"end","counts":{"person":1,"device":2}}'],
      'count_differs',
    ],
    [
      'the state line of the whole export',
      (all: string[]) => [
        '{"line":"state","snapshotAt":"2026-11-30T11:30:00.000Z","enabled":true,"changedAt":"2026-11-30T09:00:00.000Z","heartbeatAt":null,"failedWrites":0}',
        ...all.slice(1),
      ],
      'bad_form',
    ],
    [
      'a line of a kind the directory has not',
      (all: string[]) => [
        all[0] ?? '',
        '{"line":"outbox","outboxId":"x","kind":"ingest"}',
        ...all.slice(1),
      ],
      'unknown_kind',
    ],
    [
      'a person after a device',
      (all: string[]) => [...all.slice(0, 2), all[3] ?? '', all[2] ?? '', ...all.slice(4)],
      'out_of_order',
    ],
  ])('%s, before it starts a runtime or writes anything', async (_name, edit, code) => {
    const current = await seeded();
    const lines = edit(
      directoryOf(
        [personLine(personId), personLine(personOf(1))],
        [deviceLine(deviceIdOf(1), personId)],
      ),
    );
    const unchanged = await current.watch();
    expect(await syncInto(current, lines)).toEqual({ code: 1, printed: [{ code }] });
    await unchanged();
  });

  test('more than 1,000 devices, in the program and in the command, and takes 1,000 whole', async () => {
    const current = await seeded();
    const lines = directoryOf([personLine(personId)], manyDevices(1001));
    expect(await syncInto(current, lines)).toEqual({ code: 1, printed: [{ code: 'too_many' }] });
    await expect(
      current.operator.invoke('tracks.syncDirectory', {
        snapshotAt: Temporal.Instant.from('2026-11-30T11:30:00.000Z'),
        persons: [],
        devices: manyDevices(1001).map(({ deviceId, personId, app }) => ({
          deviceId,
          personId,
          app,
        })),
      } as never),
    ).rejects.toMatchObject({ code: 'tracks.too_many' });
    const whole = await syncInto(current, directoryOf([personLine(personId)], manyDevices(1000)));
    expect(whole).toMatchObject({ code: 0, printed: [{ created: 1000, unchanged: 1 }] });
    expect(await current.rows('devices.device')).toHaveLength(1001);
  });

  test('is read again with no change but its row: the second run finds everything unchanged', async () => {
    const current = await seeded();
    const lines = directoryOf(
      [personLine(personId, 'Asia/Tokyo'), personLine(personOf(1))],
      [deviceLine(deviceIdOf(1), personId, 'owntracks'), deviceLine(deviceIdOf(2), personOf(1))],
    );
    expect((await syncInto(current, lines)).printed).toEqual([counted({ created: 2, updated: 2 })]);
    const tables = [
      'people.person',
      'devices.device',
      'tracks.trackHour',
      'tracks.mirrorDelivery',
    ] as const;
    const held = async () =>
      JSON.stringify(await Promise.all(tables.map((table) => current.rows(table))));
    const before = await held();
    const again = await syncInto(current, lines);
    expect(again.printed).toEqual([counted({ unchanged: 4 })]);
    expect(await held()).toBe(before);
  });
});
