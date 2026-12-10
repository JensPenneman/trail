import { expect, test } from 'vitest';
import { useShadowWeb } from './support/shadow-web.ts';
import { journeyUpload, stayWalkStay } from './support/transport-kit.ts';

const started = useShadowWeb();
const thirtyMinutes = 30 * 60_000;

test('a range delete marks its range dirty, and after a pass and a second pass no processed hour and no segment day starts a point or segment in the range', async () => {
  const w = await started();
  const made = JSON.parse(
    (
      await w.web('POST', '/api/devices', {
        body: { name: 'phone', source: 'overland' },
        headers: { cookie: w.forAda.cookie },
      })
    ).text,
  ) as { device: { id: string }; credentials: { accessToken: string } };
  const deviceId = made.device.id;
  const sent = await w.shadow.send('/api/overland', {
    method: 'POST',
    body: journeyUpload(stayWalkStay),
    headers: { authorization: `Bearer ${made.credentials.accessToken}` },
  });
  expect(sent.status).toBe(200);
  // the range is the whole of hour 01, so the delete empties that hour row and archives it
  const from = Temporal.Instant.from('2026-12-01T01:00:00Z');
  const to = Temporal.Instant.from('2026-12-01T02:00:00Z');
  const inRange = (at: number) => at >= from.epochMilliseconds && at < to.epochMilliseconds;
  /** The processed points, and the starts and ends of the segments of the device, in epoch milliseconds (read opened). */
  const processedOf = async () => {
    const hours = (await w.shadow.rows('processing.processedHour', false)).filter(
      (row) => row.deviceId === deviceId,
    );
    const days = (await w.shadow.rows('processing.segmentDay', false)).filter(
      (row) => row.deviceId === deviceId,
    );
    return {
      points: hours.flatMap((row) =>
        (JSON.parse(String(row.content)) as unknown[][]).map((point) => Number(point[0]) * 1000),
      ),
      starts: days.flatMap((row) =>
        (JSON.parse(String(row.content)) as { startT: number }[]).map(
          (segment) => segment.startT * 1000,
        ),
      ),
      ends: days.flatMap((row) =>
        (JSON.parse(String(row.content)) as { endT: number }[]).map(
          (segment) => segment.endT * 1000,
        ),
      ),
    };
  };

  await w.operator('processing.pass', { deviceId: deviceId as never });
  // the check is meaningful only if the range holds processed data before the delete
  const before = await processedOf();
  expect(before.points.filter(inRange).length).toBeGreaterThan(0);
  expect(before.starts.filter(inRange).length).toBeGreaterThan(0);
  expect(before.ends.filter(inRange).length).toBeGreaterThan(0);

  const answer = await w.web('POST', '/api/locations/delete', {
    body: { deviceId, from: from.toString(), to: to.toString() },
    headers: { cookie: w.forAda.cookie },
  });
  expect(answer.status).toBe(200);
  expect(JSON.parse(answer.text).deleted).toBeGreaterThan(0);
  const dirty = (await w.shadow.rows('processing.dirtyRange', false)).filter(
    (row) => row.deviceId === deviceId && row.kind === 'live',
  );
  expect(
    dirty.map((row) => [Date.parse(String(row.rangeFrom)), Date.parse(String(row.rangeTo))]),
  ).toContainEqual([from.epochMilliseconds - thirtyMinutes, to.epochMilliseconds + thirtyMinutes]);

  for (const label of ['after the pass', 'after a second pass']) {
    await w.operator('processing.pass', { deviceId: deviceId as never });
    const after = await processedOf();
    expect(after.points.filter(inRange), label).toEqual([]);
    expect(after.starts.filter(inRange), label).toEqual([]);
    expect(after.ends.filter(inRange), label).toEqual([]);
  }
});
