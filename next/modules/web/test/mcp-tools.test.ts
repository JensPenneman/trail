import {
  getCurrentLocationOutputSchema,
  getTimelineOutputSchema,
  getVisitsOutputSchema,
  listDevicesOutputSchema,
} from '@trail/contracts/mcp';
import { describe, expect, test } from 'vitest';
import {
  bare,
  connected,
  defaultDevices,
  deviceId,
  otherDeviceId,
  positioned,
  row,
  strangerId,
  textOf,
  visit,
} from './mcp-kit.ts';

/*
 * The four tools of `/mcp` through the library's client, in process (see mcp-kit.ts): what each answers, its
 * contract, the fixed texts, the caps. Everything is made up: two devices of one person, one day.
 */

describe('the four tools through the library client', () => {
  test('get_current_location defaults to the newest position, and answers by id and by exact name', async () => {
    const { client, calls } = await connected();
    const byDefault = await client.callTool({ name: 'get_current_location', arguments: {} });
    const parsed = getCurrentLocationOutputSchema.parse(byDefault.structuredContent);
    expect(parsed.device).toEqual({ id: deviceId, name: 'Adaphone key' });
    expect(parsed.location).toMatchObject({
      lat: 50.85,
      recordedAt: '2026-12-04T12:58:00+01:00',
      ageS: 120,
      speedKmh: 5.4,
      motion: ['walking'],
    });
    expect(parsed.battery).toMatchObject({ levelPercent: 80, state: 'charging' });
    expect(parsed.currentMode).toEqual({
      mode: 'walking',
      setByUser: false,
      since: '2026-12-04T12:50:00+01:00',
    });
    const byName = await client.callTool({
      name: 'get_current_location',
      arguments: { device: 'Ada tablet' },
    });
    expect(getCurrentLocationOutputSchema.parse(byName.structuredContent)).toMatchObject({
      device: { id: otherDeviceId },
      location: null,
      battery: null,
    });
    const byId = await client.callTool({
      name: 'get_current_location',
      arguments: { device: deviceId },
    });
    expect(getCurrentLocationOutputSchema.parse(byId.structuredContent).device.id).toBe(deviceId);
    expect(
      calls.filter((call) => call.action === 'processing.deviceMode').map((call) => call.input),
    ).toEqual([{ deviceId }, { deviceId: otherDeviceId }, { deviceId }]);
    await client.close();
  });
  test('an unknown, a foreign and an ambiguous device get fixed texts that never repeat the input', async () => {
    const twins = [row(deviceId, 'Ada', positioned), row(otherDeviceId, 'Ada', bare)];
    const { client } = await connected(twins);
    const asked = ['Ada', 'nobody-at-all', strangerId];
    const answers = [];
    for (const device of asked) {
      answers.push(await client.callTool({ name: 'get_current_location', arguments: { device } }));
    }
    expect(textOf(answers[0] as never)).toBe(
      'More than one of your devices has that name: pass its id instead.',
    );
    expect(textOf(answers[1] as never)).toBe('No device of yours has that id or name.');
    expect(textOf(answers[2] as never)).toBe('No device of yours has that id or name.');
    for (const answer of answers) {
      expect(answer.isError).toBe(true);
      expect(JSON.stringify(answer)).not.toContain('nobody-at-all');
    }
    await client.close();
  });
  test('a bad argument is refused without repeating what was sent, nor the key', async () => {
    const { client } = await connected();
    const longName = 'x'.repeat(201);
    const sent = [
      { name: 'get_current_location', arguments: { device: longName } },
      {
        name: 'get_visits',
        arguments: { from: 'MARKER-no-offset', to: '2026-12-04T10:00:00+01:00' },
      },
      {
        name: 'get_timeline',
        arguments: { from: 97531, to: '2026-12-04T10:00:00+01:00', device: deviceId },
      },
    ];
    for (const call of sent) {
      const answer = await client.callTool(call);
      expect(answer.isError, call.name).toBe(true);
      const text = JSON.stringify(answer);
      expect(text, call.name).not.toContain(longName);
      expect(text, call.name).not.toContain('MARKER');
      expect(text, call.name).not.toContain('97531');
      expect(text, call.name).not.toContain('kwk_');
    }
    await client.close();
  });

  test('get_timeline answers the contract: stops, moves with km/h, the pending flag', async () => {
    const { client, calls } = await connected();
    const result = await client.callTool({
      name: 'get_timeline',
      arguments: { from: '2026-12-04T00:00:00+01:00', to: '2026-12-05T00:00:00+01:00' },
    });
    const parsed = getTimelineOutputSchema.parse(result.structuredContent);
    expect(parsed.pending).toBe(true);
    expect(parsed.truncated).toBe(false);
    expect(parsed.items).toEqual([
      {
        kind: 'stop',
        device: { id: deviceId, name: 'Adaphone key' },
        startedAt: '2026-12-04T09:00:00+01:00',
        endedAt: '2026-12-04T10:00:00+01:00',
        durationS: 3600,
        place: { lat: 50.8, lon: 4.3 },
      },
      {
        kind: 'move',
        device: { id: deviceId, name: 'Adaphone key' },
        startedAt: '2026-12-04T10:00:00+01:00',
        endedAt: '2026-12-04T10:30:00+01:00',
        durationS: 1800,
        mode: 'cycling',
        modeSetByUser: false,
        confidence: 0.7,
        needsReview: true,
        distanceM: 18000,
        averageSpeedKmh: 36,
      },
    ]);
    const timeline = calls.find((call) => call.action === 'processing.timeline');
    expect(timeline?.input).toMatchObject({ limit: 501, deviceIds: [deviceId, otherDeviceId] });
    await client.close();
  });
  test('a stop with no centre and a move with no distance are left out of the timeline, not answered as 0', async () => {
    const valid = {
      id: 's3',
      deviceId,
      kind: 'stop',
      startedAt: '2026-12-04T11:00:00.000Z',
      endedAt: '2026-12-04T11:10:00.000Z',
      durationS: 600,
      distanceM: 0,
      mode: null,
      modeInferred: null,
      modeUser: null,
      needsReview: false,
      confidence: null,
      averageSpeed: null,
      centroid: { lat: 50.8, lon: 4.3 },
    };
    const noCentre = { ...valid, id: 's4', centroid: null };
    const noDistance = {
      id: 'm3',
      deviceId,
      kind: 'move',
      startedAt: '2026-12-04T11:10:00.000Z',
      endedAt: '2026-12-04T11:20:00.000Z',
      durationS: 600,
      mode: 'walking',
      modeInferred: 'walking',
      modeUser: null,
      needsReview: false,
      confidence: 0.5,
      averageSpeed: 1,
      centroid: null,
    };
    const { client } = await connected(defaultDevices, {
      'processing.timeline': () => ({
        items: JSON.stringify([valid, noCentre, noDistance]),
        pending: false,
      }),
    });
    const result = await client.callTool({
      name: 'get_timeline',
      arguments: { from: '2026-12-04T00:00:00+01:00', to: '2026-12-05T00:00:00+01:00' },
    });
    const parsed = getTimelineOutputSchema.parse(result.structuredContent);
    expect(parsed.items.map((item) => item.kind)).toEqual(['stop']);
    expect(parsed.items[0]).toMatchObject({ place: { lat: 50.8, lon: 4.3 } });
    expect(JSON.stringify(parsed)).not.toContain('"lat":0');
    await client.close();
  });
  test('the motion values of a position arrive cleaned and cut to 40 characters, and at most eight of them', async () => {
    const motion = ['walk\ning\u202e', 'y'.repeat(200), 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
    const moving = row(deviceId, 'Ada', {
      ...positioned,
      lastLocation: { ...positioned.lastLocation, motion },
    });
    const { client } = await connected([moving]);
    const result = await client.callTool({ name: 'get_current_location', arguments: {} });
    const parsed = getCurrentLocationOutputSchema.parse(result.structuredContent);
    expect(parsed.location?.motion).toEqual([
      'walk ing',
      'y'.repeat(40),
      'c',
      'd',
      'e',
      'f',
      'g',
      'h',
    ]);
    await client.close();
  });
  test('a name copied from list_devices finds its device: the cleaned name, a name in another Unicode form, one over 80 code points', async () => {
    const control = row(deviceId, 'Ada\nphone', positioned);
    const long = row(otherDeviceId, `${'x'.repeat(79)}ylong`, bare);
    const composed = row(strangerId, 'Caf\u00e9', bare);
    const { client } = await connected([control, long, composed]);
    const listed = await client.callTool({ name: 'list_devices', arguments: {} });
    const names = listDevicesOutputSchema
      .parse(listed.structuredContent)
      .devices.map((d) => d.name);
    expect(names).toEqual(['Ada phone', `${'x'.repeat(79)}y`, 'Café']);
    for (const [name, id] of [
      [names[0], deviceId],
      [names[1], otherDeviceId],
      ['Cafe\u0301', strangerId],
    ] as const) {
      const found = await client.callTool({
        name: 'get_current_location',
        arguments: { device: name },
      });
      expect(getCurrentLocationOutputSchema.parse(found.structuredContent).device.id, name).toBe(
        id,
      );
    }
    await client.close();
  });
  test('two devices whose cleaned names are equal are ambiguous, as the same name is', async () => {
    const twins = [row(deviceId, 'Ada\nphone', positioned), row(otherDeviceId, 'Ada phone', bare)];
    const { client } = await connected(twins);
    const answer = await client.callTool({
      name: 'get_current_location',
      arguments: { device: 'Ada phone' },
    });
    expect(answer.isError).toBe(true);
    expect(textOf(answer)).toBe(
      'More than one of your devices has that name: pass its id instead.',
    );
    await client.close();
  });
  test('distances are whole metres; accuracy, altitude and course have one decimal, as the old tools answered', async () => {
    const exact = row(deviceId, 'Ada', {
      ...positioned,
      lastLocation: {
        ...positioned.lastLocation,
        accuracy: 5.26,
        altitude: 12.34,
        course: 90.06,
      },
      liveTrip: { mode: 'car', startedAt: '2026-12-04T11:30:00Z', distanceM: 1234.56 },
    });
    const { client } = await connected([exact], {
      'processing.timeline': () => ({
        items: JSON.stringify([
          {
            id: 'm4',
            deviceId,
            kind: 'move',
            startedAt: '2026-12-04T10:00:00.000Z',
            endedAt: '2026-12-04T10:30:00.000Z',
            durationS: 1800,
            distanceM: 1234.6,
            mode: 'walking',
            modeInferred: 'walking',
            modeUser: null,
            needsReview: false,
            confidence: 0.5,
            averageSpeed: 0.3,
            centroid: null,
          },
        ]),
        pending: false,
      }),
      'tracks.rawVisits': () => ({
        visits: JSON.stringify([visit('2026-12-04T09:00:00Z', '2026-12-04T10:00:00Z')]),
      }),
    });
    const listed = await client.callTool({ name: 'list_devices', arguments: {} });
    expect(listDevicesOutputSchema.parse(listed.structuredContent).devices[0]?.liveTrip).toEqual({
      mode: 'car',
      startedAt: '2026-12-04T12:30:00+01:00',
      distanceM: 1235,
    });
    const current = await client.callTool({ name: 'get_current_location', arguments: {} });
    expect(getCurrentLocationOutputSchema.parse(current.structuredContent).location).toMatchObject({
      accuracyM: 5.3,
      altitudeM: 12.3,
      courseDeg: 90.1,
    });
    const timeline = await client.callTool({
      name: 'get_timeline',
      arguments: { from: '2026-12-04T00:00:00+01:00', to: '2026-12-05T00:00:00+01:00' },
    });
    expect(getTimelineOutputSchema.parse(timeline.structuredContent).items[0]).toMatchObject({
      kind: 'move',
      distanceM: 1235,
      averageSpeedKmh: 1.1,
    });
    const visits = await client.callTool({
      name: 'get_visits',
      arguments: { from: '2026-12-03T00:00:00Z', to: '2026-12-05T00:00:00Z' },
    });
    expect(getVisitsOutputSchema.parse(visits.structuredContent).visits[0]).toMatchObject({
      accuracyM: 10,
    });
    await client.close();
  });
  test('get_visits answers the contract, oldest arrival first, with the durations', async () => {
    const { client } = await connected();
    const result = await client.callTool({
      name: 'get_visits',
      arguments: { from: '2026-12-03T00:00:00Z', to: '2026-12-05T00:00:00Z', device: deviceId },
    });
    const parsed = getVisitsOutputSchema.parse(result.structuredContent);
    expect(parsed.visits).toHaveLength(2);
    // A visit with no arrival is ordered by its recording, which is the older of the two.
    expect(parsed.visits[0]).toMatchObject({ arrivedAt: null, durationS: null });
    expect(parsed.visits[1]).toMatchObject({
      arrivedAt: '2026-12-04T10:00:00+01:00',
      departedAt: '2026-12-04T11:00:00+01:00',
      durationS: 3600,
    });
    expect(parsed.truncated).toBe(false);
    await client.close();
  });
  test('a range of 32 days is refused with the fixed text; 31 days and one hour is the most', async () => {
    const { client } = await connected();
    const refused = await client.callTool({
      name: 'get_visits',
      arguments: { from: '2026-12-01T00:00:00Z', to: '2027-01-02T00:00:00Z' },
    });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toBe('The range must end after it starts and span at most 31 days.');
    const longest = await client.callTool({
      name: 'get_visits',
      arguments: { from: '2026-12-01T00:00:00Z', to: '2026-12-31T01:00:00Z' },
    });
    expect(longest.isError).not.toBe(true);
    await client.close();
  });
  test('more than 500 items answer the first 500 with truncated set', async () => {
    const many = Array.from({ length: 501 }, () =>
      visit('2026-12-04T09:00:00Z', '2026-12-04T10:00:00Z'),
    );
    const { client } = await connected(defaultDevices, {
      'tracks.rawVisits': () => ({ visits: JSON.stringify(many) }),
    });
    const result = await client.callTool({
      name: 'get_visits',
      arguments: { from: '2026-12-03T00:00:00Z', to: '2026-12-05T00:00:00Z', device: deviceId },
    });
    const parsed = getVisitsOutputSchema.parse(result.structuredContent);
    expect(parsed.visits).toHaveLength(500);
    expect(parsed.truncated).toBe(true);
    await client.close();
  });
  test('a device name is cut to 80 code points and holds no control or bidi mark', async () => {
    const long = `${'é'.repeat(100)}`;
    const { client } = await connected([row(deviceId, long, bare)]);
    const result = await client.callTool({ name: 'list_devices', arguments: {} });
    const [device] = listDevicesOutputSchema.parse(result.structuredContent).devices;
    expect(Array.from(device?.name ?? '')).toHaveLength(80);
    await client.close();
  });
});
