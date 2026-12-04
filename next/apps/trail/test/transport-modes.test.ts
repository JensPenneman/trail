import { segmentResponseSchema } from '@trail/contracts/transport';
import { describe, expect, test } from 'vitest';
import { useDeployed } from './support/start-deployed.ts';
import {
  adaId as ada,
  adasPhone,
  bobId as bob,
  bobsPhone,
  day,
  stayWalk,
  stayWalkStay,
  transportWorld,
} from './support/transport-kit.ts';

const started = useDeployed();
/** The segment (as the timeline serves it) of the nth place of the journey, 0 the first stop, 1 the walk. */
const nth = async (world: Awaited<ReturnType<typeof transportWorld>>, at: number) => {
  const segment = (await world.segments())[at];
  return { id: String(segment?.id), modeUser: segment?.modeUser, mode: segment?.mode };
};
const modeOf = (id: string) => `/api/v1/segments/${id}/mode`;

describe('PUT and DELETE /api/v1/segments/{id}/mode', () => {
  test('set a move, keep it through the pass and a requeue, change it, and reset it for good', async () => {
    const s = await started();
    const world = await transportWorld(s);
    const { send, drain, counts, queue } = world;
    await world.feed(ada, adasPhone, stayWalkStay);
    await drain();
    const { id } = await nth(world, 1);
    const set = await send('PUT', modeOf(id), { mode: 'cycling' });
    expect(set.status).toBe(200);
    expect(segmentResponseSchema.parse(JSON.parse(set.text)).segment).toMatchObject({
      id,
      deviceId: adasPhone,
      mode: 'cycling',
      modeUser: 'cycling',
      modeInferred: 'walking',
    });
    // The correction and the range that has the pass apply it were written together.
    expect(await counts()).toMatchObject({ modeOverrides: 1, dirtyRanges: 1 });
    await drain();
    expect(await nth(world, 1)).toMatchObject({ id, mode: 'cycling', modeUser: 'cycling' });
    // The same mode again changes nothing; another one replaces it and the old one stays as a record.
    await send('PUT', modeOf(id), { mode: 'cycling' });
    expect(await counts()).toMatchObject({ modeOverrides: 1, dirtyRanges: 0 });
    await send('PUT', modeOf(id), { mode: 'bus' });
    expect(await counts()).toMatchObject({ modeOverrides: 2, dirtyRanges: 1 });
    await drain();
    expect(await nth(world, 1)).toMatchObject({ mode: 'bus', modeUser: 'bus' });
    await queue(adasPhone, day);
    await drain();
    expect(await nth(world, 1)).toMatchObject({ mode: 'bus', modeUser: 'bus' });
    // Reset: the inferred mode shows again, the correction is revoked and stays revoked.
    const reset = await send('DELETE', modeOf(id), undefined);
    expect(reset.status).toBe(200);
    expect(segmentResponseSchema.parse(JSON.parse(reset.text)).segment).toMatchObject({
      mode: 'walking',
      modeUser: null,
    });
    expect(await counts()).toMatchObject({ modeOverrides: 2, dirtyRanges: 1 });
    await drain();
    await queue(adasPhone, day);
    await drain();
    expect(await nth(world, 1)).toMatchObject({ id, mode: 'walking', modeUser: null });
    // Nothing left to reset: nothing is queued.
    expect((await send('DELETE', modeOf(id), undefined)).status).toBe(200);
    expect(await counts()).toMatchObject({ modeOverrides: 2, dirtyRanges: 0 });
  });

  test('a correction the owner brought in shows, can be changed and revoked, and a revoked one stays revoked after a requeue', async () => {
    const s = await started();
    const world = await transportWorld(s);
    const { send, drain, counts, queue } = world;
    await world.feed(ada, adasPhone, stayWalkStay);
    const line = (changes: object) => ({
      deviceId: adasPhone,
      kind: 'segment',
      fromAt: '2026-12-01T00:50:00.000Z',
      toAt: '2026-12-01T01:00:00.000Z',
      mode: 'cycling',
      source: 'ui',
      createdAt: '2026-12-01T02:00:00.000Z',
      revokedAt: null,
      ...changes,
    });
    await s.operator('processing.importModeOverrides', {
      personId: ada,
      rows: JSON.stringify([
        line({}),
        line({
          mode: 'car',
          revokedAt: '2026-12-01T03:00:00.000Z',
          createdAt: '2026-12-01T01:30:00.000Z',
        }),
      ]),
    });
    await drain();
    const { id } = await nth(world, 1);
    expect(await nth(world, 1)).toMatchObject({ mode: 'cycling', modeUser: 'cycling' });
    // Changed: the imported one is revoked, the new one counts.
    await send('PUT', modeOf(id), { mode: 'train' });
    await drain();
    expect(await nth(world, 1)).toMatchObject({ mode: 'train', modeUser: 'train' });
    // Revoked: the inferred mode shows, and neither the imported nor the revoked one comes back.
    await send('DELETE', modeOf(id), undefined);
    await drain();
    await queue(adasPhone, day);
    await drain();
    expect(await nth(world, 1)).toMatchObject({ mode: 'walking', modeUser: null });
    expect(await counts()).toMatchObject({ modeOverrides: 3 });
  });

  test('an imported correction revoked straight away, with no change of ours in between, stays revoked after a requeue', async () => {
    const s = await started();
    const world = await transportWorld(s);
    await world.feed(ada, adasPhone, stayWalkStay);
    await s.operator('processing.importModeOverrides', {
      personId: ada,
      rows: JSON.stringify([
        {
          deviceId: adasPhone,
          kind: 'segment',
          fromAt: '2026-12-01T00:50:00.000Z',
          toAt: '2026-12-01T01:00:00.000Z',
          mode: 'cycling',
          source: 'ui',
          createdAt: '2026-12-01T02:00:00.000Z',
          revokedAt: null,
        },
      ]),
    });
    await world.drain();
    const moved = await nth(world, 1);
    expect(moved.modeUser).toBe('cycling');
    await world.send('DELETE', modeOf(moved.id), undefined);
    await world.drain();
    await world.queue(adasPhone, day);
    await world.drain();
    expect(await nth(world, 1)).toMatchObject({ mode: 'walking', modeUser: null });
  });

  test('refuse a stop, a mode that is not chosen, a foreign or unknown segment, and answer all unknown ones alike', async () => {
    const s = await started();
    const world = await transportWorld(s);
    const { send, drain, counts, feed } = world;
    await feed(ada, adasPhone, stayWalkStay);
    await feed(bob, bobsPhone, stayWalkStay);
    await drain();
    const stop = await nth(world, 0);
    const hers = String((await world.segments(bobsPhone, world.forBob))[1]?.id);
    expect((await send('PUT', modeOf(stop.id), { mode: 'bus' })).status).toBe(409);
    expect((await send('DELETE', modeOf(stop.id), undefined)).status).toBe(200);
    const { id } = await nth(world, 1);
    for (const body of [{ mode: 'unknown' }, { mode: 'hovercraft' }, {}, undefined])
      expect((await send('PUT', modeOf(id), body)).status).toBe(400);
    const unknown = await send('PUT', modeOf('0b7d9a4e-3c1f-4e5a-8a6b-2f1d3c4b5a69'), {
      mode: 'bus',
    });
    const foreign = await send('PUT', modeOf(hers), { mode: 'bus' });
    const malformed = await send('PUT', modeOf('not-an-id'), { mode: 'bus' });
    expect([unknown.status, foreign.status, malformed.status]).toEqual([404, 404, 404]);
    expect(foreign.text).toBe(unknown.text);
    expect((await send('DELETE', modeOf(hers), undefined)).status).toBe(404);
    // Nothing of Bob's changed and nothing was written.
    expect(await counts()).toMatchObject({ modeOverrides: 0, dirtyRanges: 0 });
    expect((await world.segments(bobsPhone, world.forBob))[1]).toMatchObject({ modeUser: null });
  });

  test('refuse a move that is still under way, until a stop follows it or the silence is long enough with nothing waiting', async () => {
    const s = await started();
    // Five minutes after the walk: it may still go on.
    s.time.at = Temporal.Instant.from('2026-12-01T01:05:10Z');
    const world = await transportWorld(s);
    const { send, drain, counts, queue } = world;
    await world.feed(ada, adasPhone, stayWalk);
    await drain();
    const { id } = await nth(world, 1);
    for (const method of ['PUT', 'DELETE'] as const) {
      const refused = await send(
        method,
        modeOf(id),
        method === 'PUT' ? { mode: 'bus' } : undefined,
      );
      expect(refused.status).toBe(409);
      expect(refused.text).toContain('still under way');
    }
    expect(await counts()).toMatchObject({ modeOverrides: 0, dirtyRanges: 0 });
    // Thirty-five minutes on: silent long enough, but a point after the move waits to be worked out.
    s.time.at = Temporal.Instant.from('2026-12-01T01:36:00Z');
    await queue(adasPhone, '2026-12-01T01:00:20Z', 'live');
    expect((await send('PUT', modeOf(id), { mode: 'bus' })).status).toBe(409);
    await drain();
    expect((await send('PUT', modeOf(id), { mode: 'bus' })).status).toBe(200);
  });

  test('allow a move once a stop follows it, however recent', async () => {
    const s = await started();
    s.time.at = Temporal.Instant.from('2026-12-01T01:05:10Z');
    const world = await transportWorld(s);
    await world.feed(ada, adasPhone, stayWalkStay);
    await world.drain();
    const { id } = await nth(world, 1);
    expect((await world.send('PUT', modeOf(id), { mode: 'bus' })).status).toBe(200);
    expect((await world.send('DELETE', modeOf(id), undefined)).status).toBe(200);
  });
});

describe('the branch of /api/v1 for a session', () => {
  test('keeps the rules of the cookie: no session, a token, another origin or another site are refused, and what is for agents answers 503', async () => {
    const s = await started();
    const world = await transportWorld(s);
    const { send, get, forAda, drain, counts } = world;
    await world.feed(ada, adasPhone, stayWalkStay);
    await drain();
    const { id } = await nth(world, 1);
    const none = { cookie: '' };
    // No session: 401 on every route of the branch.
    for (const path of ['/api/v1/segments', '/api/v1/tracks', `/api/v1/devices/${adasPhone}/mode`])
      expect(
        (
          await s.web(
            'GET',
            `${path}${path.includes('mode') ? '' : `?from=${day}&to=2026-12-02T00:00:00Z`}`,
          )
        ).status,
      ).toBe(401);
    expect((await send('PUT', modeOf(id), { mode: 'bus' }, none)).status).toBe(401);
    // A token is no session, even beside a session cookie.
    const bearer = { authorization: 'Bearer not-a-real-token' };
    expect(
      (
        await s.web('GET', `/api/v1/segments?from=${day}&to=2026-12-02T00:00:00Z`, {
          headers: { ...bearer, cookie: forAda.cookie },
        })
      ).status,
    ).toBe(401);
    expect((await send('PUT', modeOf(id), { mode: 'bus' }, forAda, bearer)).status).toBe(401);
    // The browser's own rules: the exact origin and the same site, for a read too.
    expect(
      (await send('PUT', modeOf(id), { mode: 'bus' }, forAda, { origin: 'https://evil.test' }))
        .status,
    ).toBe(403);
    expect(
      (await send('PUT', modeOf(id), { mode: 'bus' }, forAda, { 'sec-fetch-site': 'cross-site' }))
        .status,
    ).toBe(403);
    expect(
      (await send('DELETE', modeOf(id), undefined, forAda, { 'sec-fetch-site': 'same-site' }))
        .status,
    ).toBe(403);
    const cross = await s.web('GET', `/api/v1/segments?from=${day}&to=2026-12-02T00:00:00Z`, {
      headers: { cookie: forAda.cookie, 'sec-fetch-site': 'cross-site' },
    });
    expect(cross.status).toBe(403);
    expect(JSON.parse(cross.text).error.code).toBe('origin_not_allowed');
    expect((await get(`/api/v1/segments?from=${day}&to=2026-12-02T00:00:00Z`)).status).toBe(200);
    // Nothing was changed by any of them.
    expect(await counts()).toMatchObject({ modeOverrides: 0, dirtyRanges: 0 });
    // For agents alone, later: 503.
    const later = await s.web('POST', `/api/v1/devices/${adasPhone}/mode`, {
      body: { mode: 'bus' },
      headers: { cookie: forAda.cookie },
    });
    expect(later.status).toBe(503);
    expect((await get('/api/v1/stats/modes?from=2026-12-01&to=2026-12-02')).status).toBe(503);
  });
});
