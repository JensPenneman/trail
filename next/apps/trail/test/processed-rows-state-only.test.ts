import { expect, test } from 'vitest';
import { useShadowWeb } from './support/shadow-web.ts';
import {
  adaId,
  adasPhone,
  day,
  journeyUpload,
  stayWalk,
  stayWalkStay,
} from './support/transport-kit.ts';

const started = useShadowWeb();

test('a pass that creates, changes and removes processed hours and segment days writes neither their content, their hour nor their day into an event', async () => {
  const w = await started();
  // a phone of Ada's: its journey is uploaded, worked out, then the same day again without its last stay
  const made = JSON.parse(
    (
      await w.web('POST', '/api/devices', {
        body: { name: 'phone', source: 'overland' },
        headers: { cookie: w.forAda.cookie },
      })
    ).text,
  ) as { device: { id: string }; credentials: { accessToken: string } };
  const upload = async (legs: typeof stayWalkStay) => {
    const sent = await w.shadow.send('/api/overland', {
      method: 'POST',
      body: journeyUpload(legs),
      headers: { authorization: `Bearer ${made.credentials.accessToken}` },
    });
    expect(sent.status).toBe(200);
    await w.operator('processing.pass', { deviceId: made.device.id as never });
  };
  await upload(stayWalkStay);
  await upload(stayWalk);
  // the device goes: its rows are overwritten and archived by the removal's own chain
  const removal = await w.web('DELETE', `/api/devices/${made.device.id}`, {
    headers: { cookie: w.forAda.cookie },
  });
  expect(removal.status).toBe(204);
  for (let step = 0; step < 4; step += 1)
    await w.runtime.advanceTo(w.runtime.clock.now().add({ milliseconds: 31_000 }));
  for (const ref of ['processing.processedHour', 'processing.segmentDay'] as const) {
    const left = (await w.shadow.rows(ref, false)).filter((row) => row.deviceId === made.device.id);
    expect(left, ref).toEqual([]);
  }
  const events = await w.shadow.query(
    "select stream_type, name, data::text as data, before::text as before from trail.kw_events where stream_type in ('processing.processedHour', 'processing.segmentDay')",
  );
  // the events are there: each row was created, changed and archived
  expect(events.map((event) => `${event.stream_type} ${event.name}`)).toEqual(
    expect.arrayContaining([
      'processing.processedHour created',
      'processing.processedHour changed',
      'processing.processedHour archived',
      'processing.segmentDay created',
      'processing.segmentDay changed',
      'processing.segmentDay archived',
    ]),
  );
  for (const event of events) {
    expect(`${event.data} ${event.before}`).not.toMatch(/"(content|hour|day)"/);
  }
});

test('the rows of processed hours and segment days still hold their values, opened, while the device has them', async () => {
  const w = await started();
  await w.feed(adaId, adasPhone, stayWalkStay);
  await w.drain();
  const hours = JSON.stringify(await w.shadow.rows('processing.processedHour'));
  const days = JSON.stringify(await w.shadow.rows('processing.segmentDay'));
  expect(hours).toContain(`${day.slice(0, 10)}T00`);
  expect(days).toContain(day.slice(0, 10));
});
