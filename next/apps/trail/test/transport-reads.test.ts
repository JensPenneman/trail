import { levelTracksResponseSchema, timelineResponseSchema } from '@trail/contracts/transport';
import { describe, expect, test } from 'vitest';
import { useDeployed } from './support/start-deployed.ts';
import {
  adaId as ada,
  adasPhone,
  bobId,
  bobsPhone,
  day,
  nextDay,
  stayWalkStay,
  transportWorld,
} from './support/transport-kit.ts';

const started = useDeployed();
const fed = async () => {
  const s = await started();
  const world = await transportWorld(s);
  await world.feed(ada, adasPhone, stayWalkStay);
  return { s, ...world };
};
const range = `from=${day}&to=${nextDay}`;

describe('GET /api/v1/segments', () => {
  test('lists the stops and moves oldest first as the contract has them, and says while points wait', async () => {
    const { get, drain } = await fed();
    const waiting = await get(`/api/v1/segments?devices=${adasPhone}&${range}`);
    expect(timelineResponseSchema.parse(JSON.parse(waiting.text))).toMatchObject({
      items: [],
      pending: true,
    });
    await drain();
    const answer = await get(`/api/v1/segments?${range}`);
    expect(answer.status).toBe(200);
    const body = timelineResponseSchema.parse(JSON.parse(answer.text));
    expect(body.pending).toBe(false);
    expect(body.nextCursor).toBeNull();
    expect(body.items.map((item) => [item.kind, item.deviceId, item.mode])).toEqual([
      ['stop', adasPhone, null],
      ['move', adasPhone, 'walking'],
      ['stop', adasPhone, null],
    ]);
    expect(body.items[1]).toMatchObject({ distanceM: 840, modeUser: null, needsReview: false });
    // A range after the journey holds nothing; one that cuts the move holds it.
    const later = await get(`/api/v1/segments?from=${nextDay}&to=2026-12-03T00:00:00Z`);
    expect(JSON.parse(later.text)).toMatchObject({ items: [] });
    const cut = await get(
      `/api/v1/segments?devices=${adasPhone}&from=2026-12-01T00:55:00Z&to=2026-12-01T00:56:00Z`,
    );
    expect(JSON.parse(cut.text).items).toHaveLength(1);
  });

  test('pages with a cursor, and refuses a cursor it did not make and a range that is too long', async () => {
    const { get, drain } = await fed();
    await drain();
    const first = JSON.parse((await get(`/api/v1/segments?${range}&limit=2`)).text);
    expect(first.items).toHaveLength(2);
    expect(typeof first.nextCursor).toBe('string');
    const second = JSON.parse(
      (await get(`/api/v1/segments?${range}&limit=2&cursor=${first.nextCursor}`)).text,
    );
    expect(second.items.map((item: { kind: string }) => item.kind)).toEqual(['stop']);
    expect(second.nextCursor).toBeNull();
    for (const path of [
      `/api/v1/segments?${range}&cursor=not-a-cursor`,
      `/api/v1/segments?from=${day}&to=2027-12-01T00:00:00Z`,
      `/api/v1/segments?from=${nextDay}&to=${day}`,
      `/api/v1/segments?${range}&limit=1001`,
    ])
      expect((await get(path)).status).toBe(400);
  });
});

describe('GET /api/v1/tracks', () => {
  test('answers at every level: raw before the pass, then the averaged points and the inferred stops and moves', async () => {
    const { get, drain } = await fed();
    const tracks = async (level: string, more = '') =>
      levelTracksResponseSchema.parse(
        JSON.parse((await get(`/api/v1/tracks?${range}&level=${level}${more}`)).text),
      );
    // Not worked out yet: the points are served as they were recorded, in pieces split at gaps.
    const before = await tracks('inferred');
    expect(before.availableLevel).toBe('raw');
    expect(before.segments.map((segment) => [segment.kind, segment.level])).toEqual([
      ['track', 'raw'],
    ]);
    expect((await tracks('raw')).segments[0]?.points.length).toBe(540);
    await drain();
    const inferred = await tracks('inferred');
    expect(inferred.availableLevel).toBe('inferred');
    expect(
      inferred.segments.map((segment) => [segment.kind, segment.level, segment.deviceId]),
    ).toEqual([
      ['stop', 'inferred', adasPhone],
      ['move', 'inferred', adasPhone],
      ['stop', 'inferred', adasPhone],
    ]);
    expect(inferred.segments[1]).toMatchObject({ mode: 'walking', distanceM: 840 });
    // The map matching is not kept, so the mapped level is as far as the averaged one.
    const mapped = await tracks('mapped');
    expect(mapped.availableLevel).toBe('averaged');
    expect(mapped.segments.every((segment) => segment.kind === 'track')).toBe(true);
    expect((await tracks('averaged')).availableLevel).toBe('averaged');
  });

  test('carries the values asked for after the time, simplifies to maxPoints, and refuses what it cannot give', async () => {
    const { get, drain } = await fed();
    await drain();
    const answer = await get(
      `/api/v1/tracks?${range}&level=averaged&values=speed,altitude,accuracy`,
    );
    const body = levelTracksResponseSchema.parse(JSON.parse(answer.text));
    expect(body.values).toEqual(['speed', 'altitude', 'accuracy']);
    const point = body.segments[0]?.points[0];
    expect(point).toHaveLength(6);
    expect(point?.slice(3)).toEqual([0, 21, 8]);
    const thin = levelTracksResponseSchema.parse(
      JSON.parse((await get(`/api/v1/tracks?${range}&level=raw&maxPoints=100`)).text),
    );
    expect(thin.simplified).toBe(true);
    expect(thin.segments[0]?.points.length).toBeLessThanOrEqual(110);
    for (const query of [
      'values=speed,speed',
      'values=colour',
      'level=best',
      'maxPoints=5',
      `from=${day}&to=2027-12-01T00:00:00Z`,
    ])
      expect((await get(`/api/v1/tracks?${range}&${query}`)).status).toBe(400);
  });
});

describe('what one person reads of another', () => {
  test('a device that is not theirs is an unknown one on every read, and the list holds their own devices only', async () => {
    const { get, forBob, drain, feed } = await fed();
    await feed(bobId, bobsPhone, stayWalkStay);
    await drain();
    for (const path of [
      `/api/v1/segments?devices=${bobsPhone}&${range}`,
      `/api/v1/tracks?devices=${bobsPhone}&${range}`,
      `/api/v1/segments?devices=${adasPhone},${bobsPhone}&${range}`,
      `/api/v1/segments?devices=01900000-0000-7000-8000-0000000000ff&${range}`,
    ])
      expect((await get(path)).status).toBe(404);
    const own = JSON.parse((await get(`/api/v1/segments?${range}`)).text);
    expect(own.items.every((item: { deviceId: string }) => item.deviceId === adasPhone)).toBe(true);
    const his = JSON.parse((await get(`/api/v1/segments?${range}`, forBob)).text);
    expect(his.items.every((item: { deviceId: string }) => item.deviceId === bobsPhone)).toBe(true);
    expect(his.items).toHaveLength(3);
  });
});
