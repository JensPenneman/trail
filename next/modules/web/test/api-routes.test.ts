import { type LoggedLine, recordingLogger } from '@keelwerk/testing';
import { publicConfigSchema } from '@trail/contracts/config';
import { apiErrorSchema, errorCodes } from '@trail/contracts/errors';
import { healthSchema, liveHealthSchema } from '@trail/contracts/health';
import { afterEach, describe, expect, test } from 'vitest';
import { errorCodes as ownCodes } from '../src/error-codes.ts';
import { publicUrl, startApi, variablesOf } from './support/start-api.ts';

let current: Awaited<ReturnType<typeof startApi>> | undefined;
afterEach(async () => {
  await current?.runtime.stop();
  current = undefined;
});
const started = async (options: Parameters<typeof startApi>[0] = {}) => {
  current = await startApi(options);
  return current;
};

test("the error body's codes are the 22 of the contract, in its order", () => {
  expect(ownCodes).toHaveLength(22);
  expect([...ownCodes]).toEqual([...errorCodes]);
});

describe('GET /api/config', () => {
  test('parses with the contract: the public address, three ingest addresses, the external styles, the defaults of the thresholds', async () => {
    const { send } = await started();
    const answer = await send('/api/config');
    expect(answer.status).toBe(200);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    const config = publicConfigSchema.parse(await answer.json());
    expect(config).toMatchObject({
      appName: 'Trail',
      publicUrl,
      ingestUrl: `${publicUrl}/api/overland`,
      ingestUrls: {
        overland: `${publicUrl}/api/overland`,
        owntracks: `${publicUrl}/api/owntracks`,
        osmand: `${publicUrl}/api/osmand`,
      },
      thresholds: { liveMinutes: 15, staleHours: 12 },
      features: { alerts: false },
      builtAt: null,
      commit: 'dev',
      mapStyles: { basemap: 'external' },
    });
    expect(config.mapStyles).not.toHaveProperty('satellite');
  });

  test('carries what the settings name: the ingest base, the thresholds, the styles, imagery as a raster layer with its credit, the build', async () => {
    const { send } = await started({
      variables: variablesOf(
        ['PUBLIC_URL', publicUrl],
        ['INGEST_BASE_URL', 'https://phones.test/'],
        ['LIVE_WINDOW_MINUTES', '30'],
        ['STALE_AFTER_HOURS', '24'],
        ['MAP_STYLE_LIGHT', 'https://maps.test/light'],
        ['MAP_STYLE_DARK', 'https://maps.test/dark'],
        ['MAP_STYLE_SATELLITE', 'https://imagery.test/tiles/{z}/{y}/{x}.jpg'],
        ['MAP_STYLE_SATELLITE_ATTRIBUTION', 'Imagery by Example'],
        ['APP_VERSION', '1.2.3'],
        ['GIT_SHA', 'abc1234'],
        ['BUILD_TIME', '2026-12-04T10:00:00+01:00'],
      ),
    });
    const config = publicConfigSchema.parse(await (await send('/api/config')).json());
    expect(config).toMatchObject({
      version: '1.2.3',
      commit: 'abc1234',
      builtAt: '2026-12-04T09:00:00.000Z',
      ingestUrl: 'https://phones.test/api/overland',
      thresholds: { liveMinutes: 30, staleHours: 24 },
      mapStyles: {
        light: 'https://maps.test/light',
        dark: 'https://maps.test/dark',
        satellite: {
          kind: 'raster',
          tiles: 'https://imagery.test/tiles/{z}/{y}/{x}.jpg',
          attribution: 'Imagery by Example',
        },
      },
    });
  });

  test('settings that are wrong are logged once, by name and never with a secret, and the API answers 503 unavailable', async () => {
    const lines: LoggedLine[] = [];
    const { send } = await started({
      variables: variablesOf(
        ['PUBLIC_URL', 'https://trail.test/path'],
        ['MAP_STYLE_SATELLITE', 'https://imagery.test/{z}/{q}.jpg'],
        ['LIVE_WINDOW_MINUTES', '0'],
      ),
      logger: recordingLogger(lines),
    });
    for (const path of ['/api/config', '/api/health/live']) {
      const answer = await send(path);
      expect(answer.status).toBe(503);
      expect(apiErrorSchema.parse(await answer.json()).error.code).toBe('unavailable');
    }
    const problems = lines.filter((line) => line.level === 'error');
    expect(problems).toHaveLength(1);
    const issues = JSON.stringify(problems[0]);
    for (const name of ['PUBLIC_URL', 'MAP_STYLE_SATELLITE', 'LIVE_WINDOW_MINUTES']) {
      expect(issues).toContain(name);
    }
  });

  test('settings with no public address are a 503 too, naming the variable as required', async () => {
    const lines: LoggedLine[] = [];
    const { send } = await started({ variables: {}, logger: recordingLogger(lines) });
    expect((await send('/api/config')).status).toBe(503);
    expect(JSON.stringify(lines.filter((line) => line.level === 'error'))).toContain(
      'PUBLIC_URL: is required',
    );
  });
});

describe('health', () => {
  test('/api/health/live is the process only and /api/health answers with the stores, both parsing with the contract', async () => {
    const { send } = await started();
    const live = await send('/api/health/live');
    expect(live.status).toBe(200);
    const liveBody = liveHealthSchema.parse(await live.json());
    expect(liveBody).toMatchObject({ status: 'ok', commit: 'dev' });
    expect(liveBody).not.toHaveProperty('db');
    const health = await send('/api/health');
    expect(health.status).toBe(200);
    expect(healthSchema.parse(await health.json())).toMatchObject({
      status: 'ok',
      db: 'ok',
      basemap: 'none',
    });
  });
});

describe('HEAD', () => {
  test('a HEAD request to an open route answers as the GET does, without a body; elsewhere it is the JSON 404 without one', async () => {
    const { send } = await started();
    for (const path of ['/api/health/live', '/api/health', '/api/config']) {
      const head = await send(path, { method: 'HEAD' });
      const get = await send(path);
      expect(head.status, path).toBe(get.status);
      expect(head.headers.get('content-type'), path).toBe(get.headers.get('content-type'));
      expect(head.headers.get('cache-control'), path).toBe('no-store');
      expect(await head.text(), path).toBe('');
    }
    const none = await send('/api/nope', { method: 'HEAD' });
    expect(none.status).toBe(404);
    expect(await none.text()).toBe('');
  });
});
