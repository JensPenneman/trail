import { describe, expect, test } from 'vitest';
import { cacheAfterUpload } from '../src/lib/cache-after-upload.ts';

const at = (recordedAt: string) => ({ recordedAt, lat: 1, lon: 2 });
const parsed = (text: string) => JSON.parse(text) as Record<string, unknown>;

describe('the cache after an upload', () => {
  test('takes the position and the battery of a first upload, and the trip it tells of', () => {
    const trip = { mode: 'car', startedAt: '2026-12-04T10:00:00.000Z', distanceM: 5 };
    expect(
      parsed(
        cacheAfterUpload(undefined, {
          position: at('2026-12-04T11:00:00.000Z'),
          battery: { recordedAt: '2026-12-04T11:00:00.000Z' },
          liveTrip: trip,
        }),
      ),
    ).toEqual({
      lastLocation: at('2026-12-04T11:00:00.000Z'),
      battery: { recordedAt: '2026-12-04T11:00:00.000Z' },
      liveTrip: trip,
    });
  });

  test('moves the position and the battery forward only, and takes the trip of the upload even when it tells of none', () => {
    const before = cacheAfterUpload(undefined, {
      position: at('2026-12-04T11:00:00.000Z'),
      battery: { recordedAt: '2026-12-04T11:00:00.000Z' },
      liveTrip: { mode: 'car' },
    });
    const after = parsed(
      cacheAfterUpload(before, {
        position: at('2026-12-04T11:00:00.000Z'),
        battery: { recordedAt: '2026-12-04T10:00:00.000Z' },
        liveTrip: null,
      }),
    );
    expect(after.lastLocation).toEqual(at('2026-12-04T11:00:00.000Z'));
    expect(after.battery).toEqual({ recordedAt: '2026-12-04T11:00:00.000Z' });
    expect(after.liveTrip).toBeNull();
    const newer = parsed(
      cacheAfterUpload(before, {
        position: at('2026-12-04T11:00:01.000Z'),
        battery: null,
        liveTrip: null,
      }),
    );
    expect(newer.lastLocation).toEqual(at('2026-12-04T11:00:01.000Z'));
    expect(newer.battery).toEqual({ recordedAt: '2026-12-04T11:00:00.000Z' });
  });

  test('starts again from a cache text that is none', () => {
    for (const text of ['', 'not json', 'null', '[1]']) {
      expect(
        parsed(cacheAfterUpload(text, { position: null, battery: null, liveTrip: null })),
      ).toEqual({
        lastLocation: null,
        battery: null,
        liveTrip: null,
      });
    }
  });
});
