import { expect, test } from 'vitest';
import { runRequeue } from '../ops/run-requeue.ts';
import { useShadowWeb } from './support/shadow-web.ts';
import {
  adaId,
  adasPhone,
  day,
  journeyHours,
  journeyUpload,
  nextDay,
  stayWalkStay,
} from './support/transport-kit.ts';
import { feature, upload as uploadOf } from './support/upload-kit.ts';

/*
 * The inner loop of the app as deployed: every action that runs with no route of the app in front
 * of it (a timer, a reaction, a job a chain made) runs under the app's own rules. The shadow has
 * workers and a clock that only the test moves; a pass, a refresh or a chain runs when the clock
 * reaches its time, never by a hand call.
 */
const started = useShadowWeb();
const secondsBetweenPasses = 31;

/** The shadow with Ada signed in; `settle` moves the clock on in steps of 31 seconds, so every timer that is armed fires. */
async function world() {
  const current = await started();
  let now = 0;
  const settle = async (steps: number) => {
    for (let step = 0; step < steps; step += 1) {
      now += secondsBetweenPasses;
      await current.runtime.advanceTo(current.at(now));
    }
  };
  /** Ada's own request over the routes, with her session. */
  const route = (method: string, path: string, body?: unknown) =>
    current.web(method, path, {
      ...(body === undefined ? {} : { body }),
      headers: { cookie: current.forAda.cookie },
    });
  const json = async (method: string, path: string, body?: unknown) =>
    JSON.parse((await route(method, path, body)).text) as Record<string, unknown>;
  /** A device made through the dashboard's route: its id and its token. */
  const newDevice = async (name: string) => {
    const made = (await json('POST', '/api/devices', { name, source: 'overland' })) as {
      device: { id: string };
      credentials: { accessToken: string };
    };
    return { id: made.device.id, token: made.credentials.accessToken };
  };
  /** What a phone does: an upload to the app's own route with its token. */
  const upload = (token: string, payload: string) =>
    current.shadow.send('/api/overland', {
      method: 'POST',
      body: payload,
      headers: { authorization: `Bearer ${token}` },
    });
  return { ...current, settle, route, json, newDevice, upload };
}

test('an upload over the real route: the pass runs from its timer and the timeline shows it, the days refresh runs from its timer and the day statistics show', async () => {
  const w = await world();
  const phone = await w.newDevice('phone');
  const sent = await w.upload(phone.token, journeyUpload(stayWalkStay));
  expect(sent.status).toBe(200);
  // nothing is worked out by the upload itself
  expect(await w.segments(phone.id)).toEqual([]);
  expect(await w.counts()).toMatchObject({ dirtyRanges: 1, segmentDays: 0 });
  await w.settle(1);
  expect((await w.segments(phone.id)).map((segment) => segment.kind)).toEqual([
    'stop',
    'move',
    'stop',
  ]);
  const stats = await w.json(
    'GET',
    `/api/stats/days?deviceIds=${phone.id}&from=2026-12-01&to=2026-12-02`,
  );
  expect(stats.days).toEqual([expect.objectContaining({ date: '2026-12-01', points: 540 })]);
  expect(await w.shadow.rows('processing.dirtyRange', false)).toEqual([]);
  expect(await w.shadow.rows('tracks.dayMark', false)).toEqual([]);
});

test('a person removes a device that has hours enough to chain: after the jobs ran no row of the device is left', async () => {
  const w = await world();
  // thirty hours: more than a page (24) of hour rows, of processed hours, in tracks and in processing
  const legs = [{ minutes: 1800, to: [0, 0] as const, everySeconds: 300 }];
  await w.feed(adaId, adasPhone, legs);
  await w.queue(adasPhone, nextDay);
  await w.operator('tracks.requeueDays', {});
  await w.settle(4);
  const kept = { processing: await w.counts() };
  expect(kept.processing.segmentDays).toBeGreaterThan(0);
  expect((await w.shadow.rows('processing.processedHour', false)).length).toBeGreaterThan(24);
  expect((await w.shadow.rows('tracks.trackHour', false)).length).toBeGreaterThan(24);
  expect((await w.shadow.rows('tracks.dayStat', false)).length).toBeGreaterThan(0);
  const removal = await w.route('DELETE', `/api/devices/${adasPhone}`);
  expect(removal.status).toBe(204);
  await w.settle(1);
  for (const ref of [
    'processing.processedHour',
    'processing.segmentDay',
    'processing.dirtyRange',
    'processing.modeOverride',
    'processing.processingState',
    'tracks.trackHour',
    'tracks.dayMark',
    'tracks.dayStat',
    'devices.device',
  ] as const) {
    const left = (await w.shadow.rows(ref, false)).filter(
      (row) => row.deviceId === adasPhone || row.id === adasPhone,
    );
    expect(left, ref).toEqual([]);
  }
});

test('the requeue program on imported history: it ends only when rows are processed and the days are figured', async () => {
  const w = await world();
  const legs = [{ minutes: 1800, to: [0, 0] as const, everySeconds: 300 }];
  // history that was imported and never worked out: no dirty range, no processed row
  await w.operator('tracks.importHours', {
    personId: adaId,
    deviceId: adasPhone,
    hours: JSON.stringify(journeyHours(day, legs)),
  });
  expect(await w.counts()).toMatchObject({ dirtyRanges: 0, segmentDays: 0 });
  // the queue is empty and nothing is processed: the status says what the queue alone does not
  expect(await w.operator('processing.status', {})).toMatchObject({ staleDevices: 1 });
  const out: string[] = [];
  const err: string[] = [];
  // the deadline of the wait: a program that does not end within 100 pauses (500 seconds of the
  // clock the test moves) has failed
  let pauses = 0;
  const code = await runRequeue(
    ['--wait'],
    { out: (text) => out.push(text), err: (text) => err.push(text) },
    {
      env: {},
      open: () => Promise.resolve({ invoke: w.operator, stop: () => Promise.resolve() }) as never,
      // the pause is the clock of the test: the timers and the jobs run while it passes
      pause: async (ms) => {
        pauses += 1;
        if (pauses > 100) throw new Error('the wait of the requeue did not end');
        await w.runtime.advanceTo(w.runtime.clock.now().add({ milliseconds: ms }));
      },
    },
  );
  expect(err).toEqual([]);
  expect(code).toBe(0);
  expect(JSON.parse(out[0] ?? '{}')).toMatchObject({
    dirtyRanges: 0,
    dayMarks: 0,
    staleDevices: 0,
  });
  // what the program called done is done
  expect((await w.shadow.rows('processing.processedHour', false)).length).toBeGreaterThan(24);
  expect(await w.counts()).toMatchObject({ dirtyRanges: 0, segmentDays: 2 });
  const stats = await w.json(
    'GET',
    `/api/stats/days?deviceIds=${adasPhone}&from=2026-12-01&to=2026-12-03`,
  );
  expect((stats.days as { date: string }[]).map((entry) => entry.date)).toEqual([
    '2026-12-01',
    '2026-12-02',
  ]);
  expect((await w.segments()).length).toBeGreaterThan(0);
});

test('a change of the time zone, over the route, brings the days of every device again by a chain and the refresh timer', async () => {
  const w = await world();
  const phone = await w.newDevice('phone');
  await w.upload(phone.token, journeyUpload(stayWalkStay, '2026-11-30T20:00:00Z'));
  await w.settle(1);
  const dates = async () =>
    (
      (await w.json('GET', `/api/stats/days?deviceIds=${phone.id}&from=2026-11-29&to=2026-12-03`))
        .days as { date: string }[]
    ).map((entry) => entry.date);
  expect(await dates()).toEqual(['2026-11-30']);
  expect((await w.route('PATCH', '/api/me', { timezone: 'Asia/Tokyo' })).status).toBe(200);
  await w.settle(2);
  expect(await dates()).toEqual(['2026-12-01']);
});

test('an upload that spans more than a month hands its days to a chain, and the days show after the refresh timer', async () => {
  const w = await world();
  const phone = await w.newDevice('phone');
  const sent = await w.upload(
    phone.token,
    uploadOf(feature('2026-10-01T12:00:00Z'), feature('2026-11-15T12:00:00Z')),
  );
  expect(sent.status).toBe(200);
  await w.settle(3);
  const stats = await w.json(
    'GET',
    `/api/stats/days?deviceIds=${phone.id}&from=2026-09-30&to=2026-11-20`,
  );
  expect((stats.days as { date: string }[]).map((entry) => entry.date)).toEqual([
    '2026-10-01',
    '2026-11-15',
  ]);
});

test('a session that a request found older than the extension interval is extended by the timer of the auth module', async () => {
  const w = await world();
  const lastSeen = async () => (await w.shadow.rows('auth.session'))[0]?.lastSeenAt;
  expect(await lastSeen()).toEqual(w.at(0));
  await w.runtime.advanceTo(w.at(600));
  expect((await w.route('GET', '/api/me')).status).toBe(200);
  await w.runtime.advanceTo(w.at(602));
  expect(await lastSeen()).toEqual(w.at(600));
});
