import { describe, expect, test } from 'vitest';
import { feature, smallUpload as small, upload, useSeededShadow } from './support/upload-kit.ts';
import { outboxIdOf, uploadBody, uploadWire } from './support/upload-message.ts';

const { seeded } = useSeededShadow();

describe('what is kept', () => {
  test('every row of the data path has a version 4 id and the delivery row the outbox id', async () => {
    const current = await seeded();
    await current.post(uploadBody(uploadWire(1, { payload: small })));
    const version4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    for (const ref of ['tracks.trackHour', 'tracks.reject', 'tracks.logEntry'] as const) {
      const rows = await current.rows(ref);
      expect(rows.length, ref).toBeGreaterThan(0);
      for (const row of rows) expect(String(row.id), ref).toMatch(version4);
    }
    expect((await current.rows('tracks.mirrorDelivery')).map((row) => row.id)).toEqual([
      outboxIdOf(1),
    ]);
  });

  test('an upload touching 1,200 hours of which 1,100 are stored finds every stored row and updates it, without a conflict', async () => {
    const current = await seeded();
    const hour = (index: number) => Date.UTC(2026, 9, 10, 0, 0, 0) + index * 3_600_000;
    const at1100 = Array.from({ length: 1100 }, (_, index) =>
      feature(new Date(hour(index)).toISOString()),
    );
    const first = uploadWire(1, { payload: upload(...at1100) });
    expect(await (await current.post(uploadBody(first))).json()).toMatchObject({
      outcome: 'applied',
    });
    const every = Array.from({ length: 1200 }, (_, index) =>
      feature(new Date(hour(index) + 5000).toISOString()),
    );
    const second = uploadWire(2, { payload: upload(...every) });
    expect(await (await current.post(uploadBody(second))).json()).toMatchObject({
      outcome: 'applied',
      code: 'ok',
    });
    const rows = await current.rows('tracks.trackHour');
    expect(rows).toHaveLength(1200);
    expect(rows.filter((row) => Number(row.version) > 1)).toHaveLength(1100);
  });
});
