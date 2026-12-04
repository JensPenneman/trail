import { describe, expect, test } from 'vitest';
import { feature, ingest, upload, useSeededShadow } from './support/upload-kit.ts';

const { seeded } = useSeededShadow();

describe('what is kept', () => {
  test('every row of the data path has a version 4 id', async () => {
    const current = await seeded();
    await ingest(
      current,
      upload(feature('2026-11-30T11:00:00Z'), { properties: { timestamp: 'broken' } }),
    );
    const version4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    for (const ref of ['tracks.trackHour', 'tracks.reject', 'tracks.logEntry'] as const) {
      const rows = await current.rows(ref);
      expect(rows.length, ref).toBeGreaterThan(0);
      for (const row of rows) expect(String(row.id), ref).toMatch(version4);
    }
  });

  test('an upload touching 1,200 hours of which 1,100 are stored finds every stored row and updates it, without a conflict', async () => {
    const current = await seeded({}, { workers: true });
    const hour = (index: number) => Date.UTC(2026, 9, 10, 0, 0, 0) + index * 3_600_000;
    const at1100 = Array.from({ length: 1100 }, (_, index) =>
      feature(new Date(hour(index)).toISOString()),
    );
    await ingest(current, upload(...at1100));
    const every = Array.from({ length: 1200 }, (_, index) =>
      feature(new Date(hour(index) + 5000).toISOString()),
    );
    await ingest(current, upload(...every));
    // the span is long: the days of its hours are found by a chain of jobs, a page of hours each
    await current.runtime.drainJobs();
    const rows = await current.rows('tracks.trackHour');
    expect(rows).toHaveLength(1200);
    expect(rows.filter((row) => Number(row.version) > 1)).toHaveLength(1100);
  });
});
