import { describe, expect, test, vi } from 'vitest';
import { gpxFormatter } from '../../../modules/web/src/export/gpx-formatter.ts';
import { useShadowWeb } from './support/shadow-web.ts';
import { goodPassword } from './support/start-deployed.ts';
import {
  adaId,
  adasPhone,
  bobsPhone,
  day,
  journeyHours,
  nextDay,
  stayWalkStay,
} from './support/transport-kit.ts';

const started = useShadowWeb();

/** A device of Ada's made for the tests: a bike with a visit and a trip, named like a spreadsheet formula. */
const bike = '01900000-0000-7000-8000-0000000000c1';
const bikeName = '=cmd<x>';
/** A person of the tests with no device (made up). */
const emptyId = '01900000-0000-7000-8000-000000000003';
const emptyEmail = 'empty@example.test';

const range = `from=${day}&to=${nextDay}`;
const exportPath = (format: string, extra = '') => `/api/export?${range}&format=${format}${extra}`;

/** Ada's phone with its journey, the day statistics built by the requeue and the clock moved on. */
async function fed() {
  const current = await started();
  let now = 0;
  /** Moves the clock on in steps of 31 seconds, so that every timer that is armed fires. */
  const settle = async (steps: number) => {
    for (let step = 0; step < steps; step += 1) {
      now += 31;
      await current.runtime.advanceTo(current.at(now));
    }
  };
  await current.feed(adaId, adasPhone, stayWalkStay);
  await current.operator('tracks.requeueDays', {});
  await settle(8);
  return { ...current, settle, s: current };
}

type Fed = Awaited<ReturnType<typeof fed>>;

/** The bike: the same journey, with one visit and one trip in its first hour, its days built. */
async function withBike(w: Fed) {
  const hours = journeyHours(day, stayWalkStay).map((hour, index) =>
    index === 0
      ? {
          ...hour,
          content: JSON.stringify({
            ...JSON.parse(hour.content),
            visits: [
              {
                recordedAt: '2026-12-01T00:30:00.000Z',
                arrivedAt: '2026-12-01T00:20:00.000Z',
                departedAt: '2026-12-01T00:50:00.000Z',
                lat: 20.0001,
                lon: 10.0001,
                horizontalAccuracy: 35,
                extra: null,
              },
            ],
            trips: [
              {
                startedAt: '2026-12-01T00:55:00.000Z',
                endedAt: '2026-12-01T01:05:00.000Z',
                mode: 'bicycle',
                distanceM: 1200,
                durationS: 600,
                steps: null,
                stoppedAutomatically: false,
              },
            ],
          }),
        }
      : hour,
  );
  await w.operator('devices.importDevice', {
    personId: adaId,
    deviceId: bike,
    app: 'overland',
    name: bikeName,
  });
  await w.operator('tracks.importHours', {
    personId: adaId,
    deviceId: bike,
    hours: JSON.stringify(hours),
  });
  await w.operator('tracks.requeueDays', {});
  await w.settle(8);
}

/** An API key of Ada made through her routes (a key-borne request is refused). */
async function keyOf(w: Pick<Fed, 'web'>, cookie: string): Promise<string> {
  const made = await w.web('POST', '/api/me/tokens', {
    headers: { cookie },
    body: { name: 'assistant', scopes: ['read'], expiresAt: '2027-06-01T00:00:00.000Z' },
  });
  expect(made.status).toBe(201);
  return (JSON.parse(made.text) as { secret: string }).secret;
}

const lines = (text: string) => text.split('\r\n').filter((line) => line.length > 0);

describe('GET /api/export', () => {
  test('streams GeoJSON with Overland names, named after the local days the range covers', async () => {
    const { s, forAda } = await fed();
    const response = await s.web('GET', exportPath('geojson', `&deviceIds=${adasPhone}`), {
      headers: { cookie: forAda.cookie },
    });
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('application/geo+json; charset=utf-8');
    // Ada's time zone is Brussels: the range's last instant is on the next local day.
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="trail-2026-12-01_2026-12-02.geojson"',
    );
    const collection = JSON.parse(response.text) as {
      type: string;
      features: { properties: Record<string, unknown> }[];
    };
    expect(collection.type).toBe('FeatureCollection');
    // The journey: 50 min of stay, 10 of walk, 30 of stay, a position every ten seconds.
    expect(collection.features).toHaveLength(540);
    expect(collection.features[0]?.properties).toMatchObject({
      kind: 'location',
      timestamp: '2026-12-01T00:00:10.000Z',
    });
  });

  test('puts visits and trips into the GeoJSON in Overland names, with a trip having no point', async () => {
    const fedWorld = await fed();
    const { s, forAda } = fedWorld;
    await withBike(fedWorld);
    const response = await s.web('GET', exportPath('geojson', `&deviceIds=${bike}`), {
      headers: { cookie: forAda.cookie },
    });
    expect(response.status).toBe(200);
    const { features } = JSON.parse(response.text) as {
      features: { geometry: unknown; properties: Record<string, unknown> }[];
    };
    expect(features.filter((feature) => feature.properties.kind === 'location')).toHaveLength(540);
    const visit = features.find((feature) => feature.properties.kind === 'visit');
    // Overland names with an underscore are read by name, as the object literal would need a quoted key.
    const column = (name: string) => visit?.properties[name];
    expect(visit).toMatchObject({ geometry: { type: 'Point', coordinates: [10.0001, 20.0001] } });
    expect(visit?.properties).toMatchObject({
      action: 'visit',
      timestamp: '2026-12-01T00:30:00.000Z',
    });
    expect(column('device_name')).toBe(bikeName);
    expect(column('arrival_date')).toBe('2026-12-01T00:20:00.000Z');
    expect(column('departure_date')).toBe('2026-12-01T00:50:00.000Z');
    expect(column('horizontal_accuracy')).toBe(35);
    expect(features.find((feature) => feature.properties.kind === 'trip')).toMatchObject({
      geometry: null,
      properties: {
        type: 'trip',
        mode: 'bicycle',
        start: '2026-12-01T00:55:00.000Z',
        end: '2026-12-01T01:05:00.000Z',
        distance: 1200,
        duration: 600,
      },
    });
  });

  test('streams GPX 1.1 with the visits first and a segment per continuous stretch, names escaped', async () => {
    const fedWorld = await fed();
    const { s, forAda } = fedWorld;
    await withBike(fedWorld);
    const response = await s.web('GET', exportPath('gpx', `&deviceIds=${bike}`), {
      headers: { cookie: forAda.cookie },
    });
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('application/gpx+xml; charset=utf-8');
    const gpx = response.text;
    expect(gpx.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1"')).toBe(true);
    expect(gpx.match(/<trk>/g)).toHaveLength(1);
    expect(gpx.match(/<trkseg>/g)).toHaveLength(1);
    expect(gpx.match(/<trkpt /g)).toHaveLength(540);
    expect(gpx.indexOf('<wpt ')).toBeGreaterThanOrEqual(0);
    expect(gpx.indexOf('<wpt ')).toBeLessThan(gpx.indexOf('<trk>'));
    expect(gpx).toContain(
      '<wpt lat="20.0001" lon="10.0001"><time>2026-12-01T00:20:00.000Z</time>' +
        '<name>Visit · =cmd&lt;x&gt;</name>' +
        '<desc>arrived 2026-12-01T00:20:00.000Z, left 2026-12-01T00:50:00.000Z</desc><type>visit</type></wpt>',
    );
    expect(gpx).toContain('<trk><name>=cmd&lt;x&gt;</name>');
    expect(gpx.trimEnd().endsWith('</gpx>')).toBe(true);
  });

  test('streams CSV with a header row and defuses a name that starts like a formula', async () => {
    const fedWorld = await fed();
    const { s, forAda } = fedWorld;
    await withBike(fedWorld);
    const response = await s.web('GET', exportPath('csv', `&deviceIds=${bike}`), {
      headers: { cookie: forAda.cookie },
    });
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
    const rows = lines(response.text);
    expect(rows).toHaveLength(541);
    expect(rows[0]).toBe(
      'device_id,device_name,device_key,recorded_at,received_at,lat,lon,altitude,speed,course,horizontal_accuracy,vertical_accuracy,speed_accuracy,course_accuracy,motion,battery_level,battery_state,wifi',
    );
    expect(rows[1]?.startsWith(`${bike},'=cmd<x>,`)).toBe(true);
    // The stored points hold no received time: that cell is empty, never the recorded time.
    const cells = (rows[1] ?? '').split(',');
    expect(cells).toHaveLength(18);
    expect(cells[3]).not.toBe('');
    expect(cells[4]).toBe('');
  });

  test('answers another person’s and an unknown device with 404, and streams nothing', async () => {
    const { s, forAda } = await fed();
    for (const deviceId of [bobsPhone, '01900000-0000-7000-8000-0000000000ff']) {
      const response = await s.web('GET', exportPath('csv', `&deviceIds=${deviceId}`), {
        headers: { cookie: forAda.cookie },
      });
      expect(response.status).toBe(404);
      expect(response.headers['content-disposition']).toBeUndefined();
      expect(JSON.parse(response.text)).toMatchObject({ error: { code: 'not_found' } });
    }
  });

  test('answers a person without devices with the header row only', async () => {
    const { s } = await fed();
    await s.operator('people.importPerson', {
      personId: emptyId,
      email: emptyEmail,
      timeZone: 'Europe/Brussels',
    });
    await s.operator('auth.signUp', { identifier: emptyEmail, password: goodPassword });
    const login = await s.web('POST', '/api/auth/password/login', {
      body: { email: emptyEmail, password: goodPassword },
    });
    const cookie = login.cookies[0]?.split(';')[0] ?? '';
    const response = await s.web('GET', exportPath('csv'), { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(lines(response.text)).toHaveLength(1);
  });

  test('refuses no session, a key and a cross-site cookie, and keeps DELETE /api/me at 503', async () => {
    const { s, forAda } = await fed();
    const none = await s.web('GET', exportPath('csv'));
    expect(none.status).toBe(401);
    const secret = await keyOf(s, forAda.cookie);
    const byKey = await s.web('GET', exportPath('csv'), {
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(byKey.status).toBe(401);
    const crossSite = await s.web('GET', exportPath('csv'), {
      headers: { cookie: forAda.cookie, 'sec-fetch-site': 'cross-site' },
    });
    expect(crossSite.status).toBe(403);
    const erase = await s.web('DELETE', '/api/me', { headers: { cookie: forAda.cookie } });
    expect(erase.status).toBe(503);
  });

  test('reads a 100-year range as the days that have points, and returns those points only', async () => {
    const { s, forAda } = await fed();
    const response = await s.web(
      'GET',
      `/api/export?from=1926-12-01T00:00:00Z&to=${nextDay}&format=geojson&deviceIds=${adasPhone}`,
      { headers: { cookie: forAda.cookie } },
    );
    expect(response.status).toBe(200);
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="trail-1926-12-01_2026-12-02.geojson"',
    );
    expect(JSON.parse(response.text).features).toHaveLength(540);
  });

  test('writes nothing to the console while it exports', async () => {
    const { s, forAda } = await fed();
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'info'), vi.spyOn(console, 'warn')];
    const errors = vi.spyOn(console, 'error');
    try {
      const response = await s.web('GET', exportPath('gpx', `&deviceIds=${adasPhone}`), {
        headers: { cookie: forAda.cookie },
      });
      expect(response.status).toBe(200);
      for (const spy of [...logs, errors]) expect(spy).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe('GPX escapes the stored texts it writes', () => {
  test('escapes markup in a visit time and its description', () => {
    const formatter = gpxFormatter(new Date('2026-12-09T00:00:00Z'));
    const device = { id: 'dev', name: 'Phone', deviceKey: 'key' };
    const markup = '<b>&</b>';
    const visit = {
      recordedAt: markup,
      arrivedAt: markup,
      departedAt: null,
      lat: 1,
      lon: 2,
      accuracy: null,
    };
    const text = formatter.visits(device, [visit]);
    expect(text).not.toContain('<b>');
    expect(text).toContain('<time>&lt;b&gt;&amp;&lt;/b&gt;</time>');
    expect(text).toContain('<desc>arrived &lt;b&gt;&amp;&lt;/b&gt;</desc>');
  });
});
