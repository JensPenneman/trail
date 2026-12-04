import { renderTypeId } from '@keelwerk/core';
import { describe, expect, test } from 'vitest';
import { compareDay } from './support/compare-kit.ts';
import { feature, smallUpload, upload, useSeededShadow } from './support/upload-kit.ts';
import { deviceIdOf, personId, uploadBody, uploadWire } from './support/upload-message.ts';

const { seeded } = useSeededShadow();

const counts = (shadow: Awaited<ReturnType<typeof seeded>>, ids: bigint[]) =>
  shadow.operator.invoke('tracks.logCounts', { sourceLogIds: ids });

describe('tracks.logCounts', () => {
  test('answers the seven counts of each log id asked, in the order asked, and none for an id the shadow holds no entry for', async () => {
    const shadow = await seeded();
    await shadow.post(uploadBody(uploadWire(1, { payload: smallUpload, logId: 11 })));
    await shadow.post(
      uploadBody(uploadWire(2, { payload: upload(feature('2026-11-30T12:00:00Z')), logId: 12 })),
    );
    expect(await counts(shadow, [12n, 99n, 11n, 12n])).toEqual({
      entries: [
        {
          sourceLogId: 12,
          counts: {
            records: 1,
            locations: 1,
            duplicates: 0,
            visits: 0,
            trips: 0,
            events: 0,
            rejected: 0,
          },
        },
        { sourceLogId: 99 },
        {
          sourceLogId: 11,
          counts: {
            records: 3,
            locations: 2,
            duplicates: 0,
            visits: 0,
            trips: 0,
            events: 0,
            rejected: 1,
          },
        },
        {
          sourceLogId: 12,
          counts: {
            records: 1,
            locations: 1,
            duplicates: 0,
            visits: 0,
            trips: 0,
            events: 0,
            rejected: 0,
          },
        },
      ],
    });
  });

  test('takes 168 ids and refuses 169', async () => {
    const shadow = await seeded();
    const ids = (count: number) => Array.from({ length: count }, (_, index) => BigInt(index + 1));
    expect((await counts(shadow, ids(168))).entries).toHaveLength(168);
    await expect(counts(shadow, ids(169))).rejects.toMatchObject({ code: 'core.validation' });
  });
});

describe("the three queries are the operator's alone", () => {
  const typed = {
    deviceId: renderTypeId('dev', deviceIdOf(1)),
    day: '2026-11-30',
    since: '2026-11-30T12:00:00.000Z',
  };
  test.each([
    ['tracks.compareDay', typed],
    ['tracks.compareDevices', {}],
    ['tracks.logCounts', { sourceLogIds: ['1'] }],
  ])(
    '%s: refused to an anonymous caller of the invoke endpoint, and no route reaches it',
    async (action, input) => {
      const shadow = await seeded();
      expect([401, 403]).toContain((await shadow.invoke(action, input)).status);
      const name = action.split('.')[1] ?? '';
      for (const path of [
        `/${name}`,
        `/api/${name}`,
        `/_mirror/v1/${name}`,
        `/api/tracks/${name}`,
      ]) {
        expect((await shadow.send(path, { method: 'GET' })).status).toBe(404);
      }
    },
  );
});

describe('the answers', () => {
  test('hold no coordinate, Wi-Fi name, time of a position or device id: counts, digests, flags and tags only', async () => {
    const shadow = await seeded();
    const canaries = [
      '47.1234567',
      '8.7654321',
      'canary-wifi-name',
      '2026-11-30T10:17:23.456Z',
      '1796033843456',
    ];
    const properties = Object.fromEntries([['wifi', canaries[2]]]);
    const payload = upload(feature(canaries[3] ?? '', properties, [8.7654321, 47.1234567]));
    await shadow.post(uploadBody(uploadWire(1, { payload, logId: 5 })));
    const answers = JSON.stringify([
      await compareDay(shadow, 1, '2026-11-30'),
      await shadow.operator.invoke('tracks.compareDevices', {}),
      await counts(shadow, [5n]),
    ]);
    expect(answers).toContain('"n":1');
    for (const canary of [...canaries, deviceIdOf(1), personId, '10:17', '2026-11-30T10']) {
      expect(answers).not.toContain(canary);
    }
  });
});
