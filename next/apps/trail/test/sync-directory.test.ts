import { describe, expect, test } from 'vitest';
import { deleteDeviceWire, erasePersonWire } from './support/deletion-message.ts';
import { at } from './support/mirror-checks.ts';
import { answered } from './support/removal-kit.ts';
import { bodyOf } from './support/sign-message.ts';
import { spyDrafts } from './support/spy-drafts.ts';
import { key } from './support/start-shadow.ts';
import {
  counted,
  deviceLine,
  directoryOf,
  personLine,
  personOf,
  syncInto,
} from './support/sync-kit.ts';
import { feature, upload, useSeededShadow } from './support/upload-kit.ts';
import { deviceIdOf, personId, uploadWire } from './support/upload-message.ts';

const { seeded } = useSeededShadow();

describe('the directory sync', () => {
  test('creates a person and a device, updates a time zone, an app and a preset, keeps a preset the export lacks, archives nothing, and leaves its row for seedStatus', async () => {
    const current = await seeded({ pendingPreset: 'balanced' });
    await current.operator.invoke('devices.importDevice', {
      deviceId: deviceIdOf(2) as never,
      personId: personId as never,
      app: 'overland' as never,
    });
    const lines = directoryOf(
      [personLine(personId, 'Europe/Brussels'), personLine(personOf(1), 'Pacific/Chatham')],
      [
        deviceLine(deviceIdOf(1), personId, 'owntracks'),
        deviceLine(deviceIdOf(2), personId, 'overland', 'battery-saver'),
        deviceLine(deviceIdOf(3), personOf(1), 'traccar', 'high-resolution'),
      ],
    );
    const answer = await syncInto(current, lines);
    expect(answer).toEqual({ code: 0, printed: [counted({ created: 2, updated: 3 })] });
    const rows = await current.rows('devices.device');
    const device = (n: number) => rows.find((row) => row.id === deviceIdOf(n));
    expect([device(1)?.app, device(1)?.pendingPreset]).toEqual(['owntracks', 'balanced']);
    expect(device(2)?.pendingPreset).toBe('battery-saver');
    expect([device(3)?.app, device(3)?.pendingPreset]).toEqual(['traccar', 'high-resolution']);
    const people = await current.rows('people.person');
    expect(people.map((row) => [row.id, row.timeZone])).toEqual([
      [personId, 'Europe/Brussels'],
      [personOf(1), 'Pacific/Chatham'],
    ]);
    expect([...rows, ...people].filter((row) => row.archivedAt !== undefined)).toEqual([]);
    expect(await current.operator.invoke('tracks.seedStatus', {})).toMatchObject({
      sync: {
        readAt: Temporal.Instant.from('2026-11-30T11:30:00.000Z'),
        created: 2,
        updated: 3,
        refused: 0,
        pendingDevices: 0,
      },
    });
    // The time zone is sealed under its person: no plain copy anywhere.
    expect(JSON.stringify(await current.dump())).not.toContain('Pacific/Chatham');
  });

  test('skips a device with a removal, a person with an erasure request and its devices, and counts a device of another person; each line is counted once', async () => {
    const current = await seeded();
    // production deleted device 7 and asked to erase person 2, neither of which the shadow knows
    await answered(current, deleteDeviceWire(1, deviceIdOf(7)));
    await answered(current, erasePersonWire(2, personOf(2)));
    const lines = directoryOf(
      [personLine(personId), personLine(personOf(1)), personLine(personOf(2))],
      [
        deviceLine(deviceIdOf(1), personOf(1)),
        deviceLine(deviceIdOf(7), personId),
        deviceLine(deviceIdOf(8), personOf(2)),
      ],
    );
    const before = await current.rows('devices.device');
    expect(await syncInto(current, lines)).toEqual({
      code: 0,
      printed: [
        counted({ created: 1, unchanged: 1, skippedRemoved: 1, skippedErased: 2, mismatched: 1 }),
      ],
    });
    expect((await current.rows('devices.device')).map((row) => row.id)).toEqual(
      before.map((row) => row.id),
    );
    expect((await current.rows('people.person')).map((row) => row.id)).toEqual([
      personId,
      personOf(1),
    ]);
  });

  test('applies an ingest that was deferred for its device once the sync brings the device, and its update drafts carry the version of the row they loaded', async () => {
    const current = await seeded();
    const drafts = spyDrafts(current, ['people.updatePerson', 'devices.updateDevice']);
    const wire = uploadWire(3, {
      payload: upload(feature('2026-11-30T11:00:00Z')),
      deviceId: deviceIdOf(5),
    });
    // the second attempt is signed anew, as production does
    const send = async (sentAt: number) => {
      const answer = (await (
        await current.post(bodyOf(key, { ...wire, sentAt: at(sentAt) }))
      ).json()) as {
        outcome: string;
        code: string;
      };
      return `${answer.outcome} ${answer.code}`;
    };
    expect(await send(-60_000)).toBe('deferred device_unknown');
    const lines = directoryOf(
      [personLine(personId, 'Asia/Tokyo')],
      [deviceLine(deviceIdOf(1), personId, 'gpslogger'), deviceLine(deviceIdOf(5), personId)],
    );
    expect((await syncInto(current, lines)).code).toBe(0);
    expect(await send(-30_000)).toBe('applied ok');
    const versions = new Map(
      [...(await current.rows('people.person')), ...(await current.rows('devices.device'))].map(
        (row) => [row.id, Number(row.version)],
      ),
    );
    expect(drafts).toHaveLength(2);
    // each row was created once and updated once by this sync: the draft names the version loaded, one before the stored one
    expect(drafts.map((draft) => draft.expectedVersion)).toEqual([1, 1]);
    expect([versions.get(personId), versions.get(deviceIdOf(1))]).toEqual([2, 2]);
  });
});
