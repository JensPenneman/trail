import { hourText } from '@trail-next/module-tracks/hour-text';
import { afterEach, describe, expect, test } from 'vitest';
import { make } from './support/device-kit.ts';
import { withPhone } from './support/overland-case.ts';
import { feature, phone } from './support/phone-kit.ts';
import { ada, startDevices } from './support/start-devices.ts';

let current: Awaited<ReturnType<typeof startDevices>> | undefined;
afterEach(async () => {
  await current?.runtime.stop();
  current = undefined;
});
const started = async () => {
  current = await startDevices();
  return current;
};

const range = 'from=2026-12-04T00:00:00.000Z&to=2026-12-05T00:00:00.000Z';
const bearer = { authorization: 'Bearer a-made-up-token-that-is-no-session' };

describe('the export and the insights answer a browser session alone', () => {
  test('a session token sent as a bearer token is refused by the export as by the insights', async () => {
    const api = await started();
    const exported = await api.send('GET', `/api/export?${range}&format=csv`, {
      as: ada,
      headers: bearer,
    });
    expect(exported.status).toBe(401);
    const insight = await api.send('GET', `/api/v1/insights/overview?${range}`, {
      as: ada,
      headers: bearer,
    });
    expect(insight.status).toBe(401);
  });

  test('the same export with the browser session alone is answered', async () => {
    const api = await started();
    const exported = await api.send('GET', `/api/export?${range}&format=csv`, { as: ada });
    expect(exported.status).toBe(200);
  });
});

describe('the device list of an export or of the insights is capped at fifty when none is named', () => {
  test('a person with more than fifty devices is refused by the export, as a named list of that length is', async () => {
    const api = await started();
    for (let index = 0; index < 51; index += 1) await make(api, ada, { name: `Phone ${index}` });
    const unnamed = await api.send('GET', `/api/export?${range}&format=csv`, { as: ada });
    expect(unnamed.status).toBe(400);
    expect(await unnamed.json()).toMatchObject({ error: { code: 'validation_failed' } });
    const insight = await api.send('GET', `/api/v1/insights/overview?${range}`, { as: ada });
    expect(insight.status).toBe(400);
  });

  test('fifty devices, none named, are answered by the export', async () => {
    const api = await started();
    for (let index = 0; index < 50; index += 1) await make(api, ada, { name: `Phone ${index}` });
    const exported = await api.send('GET', `/api/export?${range}&format=csv`, { as: ada });
    expect(exported.status).toBe(200);
  });
});

describe('the export writes numbers only', () => {
  test('a position whose coordinate is text with markup is not written into the GPX', async () => {
    const { api, id, token } = await withPhone();
    const uploaded = await phone(api, token, {
      body: { locations: [feature('2026-12-04T10:00:00Z', {}, [4.35, 50.85])] },
    });
    expect(uploaded.status).toBe(200);
    let left = 1;
    while (left > 0) {
      const answer = (await api.operator.invoke('tracks.refreshDays', {
        deviceId: id as never,
      })) as { marksLeft: number };
      left = answer.marksLeft;
    }
    // The upload gave the day its statistics; the points of another hour are written as text.
    const content = hourText({
      positions: [
        { recordedAt: '2026-12-04T11:00:00.000Z', lat: 50.85, lon: 4.35 },
        { recordedAt: '2026-12-04T11:01:00.000Z', lat: '"><injected/>', lon: 4.35 },
      ],
      visits: [],
      trips: [],
      events: [],
    });
    await api.operator.invoke('tracks.importHours', {
      personId: ada as never,
      deviceId: id as never,
      hours: JSON.stringify([{ hour: '2026-12-04T11', content, positions: 2 }]),
    });
    const exported = await api.send('GET', `/api/export?${range}&format=gpx`, { as: ada });
    expect(exported.status).toBe(200);
    const text = await exported.text();
    expect(text).toContain('<trkpt lat="50.85" lon="4.35">');
    expect(text).not.toContain('injected');
  });
});
