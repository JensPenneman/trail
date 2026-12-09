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

/* The answers of the four tools, field by field: what a stored value becomes (the cleaning, the bounds, the rounding, the omissions). */

describe('the answers of the tools hold what is stored, cleaned and bounded', () => {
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
});
