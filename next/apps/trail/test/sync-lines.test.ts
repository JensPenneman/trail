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

const { seeded } = useSeededShadow();

/** Good lines beside one of each kind the import's commands refuse: a time zone nobody knows, an app outside the list, a person on neither side, a device twice. */
const mixed = (zone: string, app: string) =>
  directoryOf(
    [personLine(personId), personLine(personOf(1), zone), personLine(personOf(2))],
    [
      deviceLine(deviceIdOf(1), personId),
      deviceLine(deviceIdOf(2), personOf(1)),
      deviceLine(deviceIdOf(3), personOf(9)),
      deviceLine(deviceIdOf(4), personOf(2)),
      deviceLine(deviceIdOf(4), personOf(2)),
      deviceLine(deviceIdOf(5), personId, app),
      deviceLine(deviceIdOf(6), personOf(2)),
    ],
  );
const refusals = [
  { code: 'core.validation', lines: 2 },
  { code: 'devices.unknown_person', lines: 2 },
  { code: 'devices.already_imported', lines: 1 },
];

describe('the directory sync, line by line', () => {
  test('applies the good lines beside the refused ones, counts each refusal under its code, exits 2, and a corrected export of the same time then applies the rest', async () => {
    const current = await seeded();
    const first = await syncInto(current, mixed('Mars/Base', 'carrier-pigeon'));
    expect(first).toEqual({
      code: 2,
      printed: [counted({ created: 3, unchanged: 2, refused: 5, refusals })],
    });
    const ids = async (entity: 'people.person' | 'devices.device') =>
      (await current.rows(entity)).map((row) => row.id).sort();
    expect(await ids('people.person')).toEqual([personId, personOf(2)].sort());
    expect(await ids('devices.device')).toEqual(
      [deviceIdOf(1), deviceIdOf(4), deviceIdOf(6)].sort(),
    );
    expect(await current.operator.invoke('tracks.seedStatus', {})).toMatchObject({
      sync: { created: 3, unchanged: 2, refused: 5, pendingDevices: 0 },
    });
    // the same export again: the refused lines are refused again and the rest is unchanged; an earlier sync's refusals hold nothing back
    expect(await syncInto(current, mixed('Mars/Base', 'carrier-pigeon'))).toEqual({
      code: 2,
      printed: [counted({ unchanged: 6, refused: 4, refusals: [refusals[0], refusals[1]] })],
    });
    // production fixed its lines: they are taken in, the rest is as before
    const fixed = await syncInto(current, mixed('Asia/Tokyo', 'owntracks'));
    expect(fixed.code).toBe(2);
    expect(fixed.printed[0]).toMatchObject({ created: 3, unchanged: 6, refused: 1 });
    expect(await ids('people.person')).toEqual([personId, personOf(1), personOf(2)].sort());
  });

  test('refuses a device whose person line was refused, whether or not the shadow holds the person', async () => {
    const current = await seeded();
    await current.operator.invoke('people.importPerson', {
      personId: personOf(1) as never,
      timeZone: 'UTC',
    });
    const lines = directoryOf(
      [personLine(personOf(1), 'Mars/Base'), personLine(personOf(2), 'Mars/Base')],
      [deviceLine(deviceIdOf(2), personOf(1)), deviceLine(deviceIdOf(3), personOf(2))],
    );
    expect((await syncInto(current, lines)).printed).toEqual([
      counted({
        refused: 4,
        refusals: [
          { code: 'core.validation', lines: 2 },
          { code: 'devices.unknown_person', lines: 2 },
        ],
      }),
    ]);
  });

  test('refuses the second line of a new person, and takes a device of a person the shadow holds without a line of that person', async () => {
    const current = await seeded();
    const lines = directoryOf(
      [personLine(personOf(1)), personLine(personOf(1))],
      [deviceLine(deviceIdOf(2), personId)],
    );
    expect(await syncInto(current, lines)).toEqual({
      code: 2,
      printed: [
        counted({
          created: 2,
          refused: 1,
          refusals: [{ code: 'people.already_imported', lines: 1 }],
        }),
      ],
    });
  });

  test('removes and archives nothing the export lacks: a person and a device the shadow holds stay live', async () => {
    const current = await seeded();
    await current.operator.invoke('people.importPerson', {
      personId: personOf(1) as never,
      timeZone: 'UTC',
    });
    await current.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(2) as never,
      personId: personOf(1) as never,
      app: 'overland' as never,
    });
    const before = JSON.stringify([
      await current.rows('people.person'),
      await current.rows('devices.device'),
    ]);
    const lines = directoryOf([personLine(personId)], [deviceLine(deviceIdOf(1), personId)]);
    expect(await syncInto(current, lines)).toEqual({
      code: 0,
      printed: [counted({ unchanged: 2 })],
    });
    expect(
      JSON.stringify([await current.rows('people.person'), await current.rows('devices.device')]),
    ).toBe(before);
  });

  test('sets the preset of the export over a different one the shadow holds only when the app changed too', async () => {
    const current = await seeded({ pendingPreset: 'balanced' });
    const device = async () => {
      const row = (await current.rows('devices.device')).find((one) => one.id === deviceIdOf(1));
      return [row?.app, row?.pendingPreset];
    };
    const sync = (app: string) =>
      syncInto(
        current,
        directoryOf(
          [personLine(personId)],
          [deviceLine(deviceIdOf(1), personId, app, 'battery-saver')],
        ),
      );
    expect((await sync('overland')).printed).toEqual([counted({ unchanged: 2 })]);
    expect(await device()).toEqual(['overland', 'balanced']);
    expect((await sync('owntracks')).printed).toEqual([counted({ updated: 1, unchanged: 1 })]);
    expect(await device()).toEqual(['owntracks', 'battery-saver']);
  });
});
