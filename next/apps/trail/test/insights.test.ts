import {
  insightsModeSchema,
  insightsOverviewSchema,
  insightsRoadsSchema,
  insightsTimeSchema,
} from '@trail/contracts/insights';
import { describe, expect, test } from 'vitest';
import { useDeployed } from './support/start-deployed.ts';
import {
  adaId,
  adasPhone,
  bobId,
  bobsPhone,
  stayWalk,
  stayWalkStay,
  transportWorld,
} from './support/transport-kit.ts';

const started = useDeployed();
const onDay = '2026-12-01';
const range = `from=${onDay}&to=${onDay}&devices=${adasPhone}`;
const unknownPhone = '01900000-0000-7000-8000-0000000000ff';

const fed = async () => {
  const s = await started();
  const world = await transportWorld(s);
  await world.feed(adaId, adasPhone, stayWalkStay);
  return { s, ...world };
};
const json = (text: string): unknown => JSON.parse(text) as unknown;

describe('GET /api/v1/insights/overview', () => {
  test('says while points wait, then answers the day as the contract has it', async () => {
    const { get, drain } = await fed();
    const waiting = insightsOverviewSchema.parse(
      json((await get(`/api/v1/insights/overview?${range}`)).text),
    );
    expect(waiting.pending).toBe(true);
    await drain();
    const answer = await get(`/api/v1/insights/overview?${range}`);
    expect(answer.status).toBe(200);
    const body = insightsOverviewSchema.parse(json(answer.text));
    expect(body).toMatchObject({
      timezone: 'Europe/Brussels',
      pending: false,
      period: { from: onDay, to: onDay, days: 1, bucket: 'day', buckets: [onDay] },
      previous: { totals: { moves: 0 } },
      totals: { moves: 1, stops: 2, activeDays: 1 },
    });
    expect(body.totals.distanceM).toBeCloseTo(840, 0);
    expect(body.modes.map((mode) => mode.mode)).toEqual(['walking']);
    expect(body.series.map((entry) => entry.mode)).toEqual(['walking']);
  });

  test('takes the first day with data when the start is left out', async () => {
    const { get, drain } = await fed();
    await drain();
    const body = insightsOverviewSchema.parse(
      json((await get(`/api/v1/insights/overview?to=${onDay}&devices=${adasPhone}`)).text),
    );
    expect(body.period).toMatchObject({ from: onDay, to: onDay, days: 1 });
  });
});

describe('GET /api/v1/insights/modes/:mode', () => {
  test('answers one mode: its totals, its hours and weekdays, its top moves', async () => {
    const { get, drain } = await fed();
    await drain();
    const body = insightsModeSchema.parse(
      json((await get(`/api/v1/insights/modes/walking?${range}`)).text),
    );
    expect(body).toMatchObject({
      mode: 'walking',
      totals: { moves: 1, longest: { deviceId: adasPhone } },
      series: [{ bucket: onDay }],
      rail: null,
      ferry: null,
      stationStops: null,
    });
    expect(body.byHour).toHaveLength(24);
    expect(body.byWeekday).toHaveLength(7);
    expect(body.topMoves.longest).toHaveLength(1);
    expect(body.roads.mappedM).toBe(0);
    const cycling = insightsModeSchema.parse(
      json((await get(`/api/v1/insights/modes/cycling?${range}`)).text),
    );
    expect(cycling.totals).toMatchObject({ moves: 0, longest: null, typicalSpeedKmh: null });
    expect((await get(`/api/v1/insights/modes/hovercraft?${range}`)).status).toBe(400);
  });
});

describe('GET /api/v1/insights/time and /roads', () => {
  test('fills the week grid with the time on the move, and lists the modes present whatever is asked', async () => {
    const { get, drain, segments } = await fed();
    await drain();
    const [move] = (await segments()).filter((item) => item.kind === 'move');
    const time = insightsTimeSchema.parse(json((await get(`/api/v1/insights/time?${range}`)).text));
    expect(time.cells).toHaveLength(168);
    const onMove = time.cells.filter((cell) => cell.durationS > 0);
    const sum = onMove.reduce((total, cell) => total + cell.durationS, 0);
    expect(Math.abs(sum - Number(move?.durationS))).toBeLessThanOrEqual(2);
    expect(onMove.every((cell) => cell.weekday === 2)).toBe(true);
    const filtered = insightsTimeSchema.parse(
      json((await get(`/api/v1/insights/time?${range}&mode=train`)).text),
    );
    expect(filtered).toMatchObject({ mode: 'train', modes: ['walking'], pending: false });
    expect(filtered.cells.every((cell) => cell.durationS === 0)).toBe(true);
    const roads = insightsRoadsSchema.parse(
      json((await get(`/api/v1/insights/roads?${range}`)).text),
    );
    expect(roads.distanceM).toBeCloseTo(840, 0);
    expect(roads).toMatchObject({ mappedM: 0, kinds: [], families: [], modes: ['walking'] });
  });
});

describe('the period and the device rules', () => {
  test('refuses a period that runs backwards or spans over three years, and an id that is none', async () => {
    const { get } = await fed();
    const overview = (query: string) => get(`/api/v1/insights/overview?${query}`);
    expect((await overview(`from=2026-12-02&to=${onDay}`)).status).toBe(400);
    expect((await overview(`from=2023-12-01&to=2026-12-01`)).status).toBe(400);
    expect((await overview(`from=2023-12-01&to=2026-11-30`)).status).toBe(200);
    expect((await overview(`to=${onDay}&devices=not-a-device`)).status).toBe(400);
  });

  test("another person's device and an unknown one are the same 404, and an own device still answers", async () => {
    const { get, drain, feed, forBob } = await fed();
    await feed(bobId, bobsPhone, stayWalk);
    await drain();
    const foreign = await get(
      `/api/v1/insights/overview?from=${onDay}&to=${onDay}&devices=${bobsPhone}`,
    );
    const unknown = await get(
      `/api/v1/insights/overview?from=${onDay}&to=${onDay}&devices=${unknownPhone}`,
    );
    expect(foreign.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(foreign.text).toBe(unknown.text);
    const mixed = await get(`/api/v1/insights/time?${range},${bobsPhone}`);
    expect(mixed.status).toBe(404);
    const his = insightsOverviewSchema.parse(
      json((await get(`/api/v1/insights/overview?${onDay}&devices=${bobsPhone}`, forBob)).text),
    );
    expect(his.totals.moves).toBe(1);
  });

  test('refuses no session and a token with 401, and a cookie from another site with 403', async () => {
    const { s, forAda, get } = await fed();
    const path = `/api/v1/insights/roads?${range}`;
    expect((await s.web('GET', path)).status).toBe(401);
    expect(
      (await s.web('GET', path, { headers: { authorization: 'Bearer made-up-token' } })).status,
    ).toBe(401);
    expect(
      (
        await s.web('GET', path, {
          headers: { cookie: forAda.cookie, 'sec-fetch-site': 'cross-site' },
        })
      ).status,
    ).toBe(403);
    expect((await get(path)).status).toBe(200);
  });
});

describe('days that summer time shortens or lengthens', () => {
  test('keeps the time on the move whole on the 23-hour and the 25-hour day', async () => {
    const { get, drain, feed } = await fed();
    await feed(adaId, adasPhone, stayWalk, '2026-03-29T00:00:00Z');
    await feed(adaId, adasPhone, stayWalk, '2026-10-25T00:00:00Z');
    await drain();
    for (const [date, next] of [
      ['2026-03-29', '2026-03-30'],
      ['2026-10-25', '2026-10-26'],
    ] as const) {
      const timeline = (
        await get(
          `/api/v1/segments?devices=${adasPhone}&from=${date}T00:00:00Z&to=${next}T00:00:00Z`,
        )
      ).text;
      const moves = (
        json(timeline) as { items: { kind: string; durationS: number }[] }
      ).items.filter((item) => item.kind === 'move');
      const body = insightsOverviewSchema.parse(
        json(
          (await get(`/api/v1/insights/overview?from=${date}&to=${date}&devices=${adasPhone}`))
            .text,
        ),
      );
      expect(body.period).toMatchObject({ days: 1, from: date, to: date });
      expect(Math.abs(body.totals.durationS - Number(moves[0]?.durationS))).toBeLessThanOrEqual(2);
    }
  });
});
