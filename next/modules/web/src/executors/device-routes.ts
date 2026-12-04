import type { Clock } from '@keelwerk/core';
import { ApiError } from '../api-error.ts';
import { deviceCredentials } from '../device-credentials.ts';
import { deviceRequests } from '../device-requests.ts';
import { type DeviceRecord, deviceSummary } from '../device-summary.ts';
import { plainIds } from '../plain-ids.ts';
import type { WebSettings } from '../read-settings.ts';
import type { Route, Routes } from '../route-types.ts';
import { parseBody } from '../routes/parse-body.ts';
import { signedOut } from '../routes/signed-out.ts';
import { defaultDeviceKey } from './default-device-key.ts';
import { newDeviceToken } from './new-device-token.ts';

type Call = Parameters<Route>[0];
interface Counted {
  readonly devices: readonly { readonly deviceId: string; readonly counts: readonly number[] }[];
}

/** The device of a path (`/api/devices/<id>/...`): its id as the framework takes it, or the 404 of an id that is no device's. */
const idOf = (call: Call): string => {
  const id = plainIds.uuid(call.ctx.path.split('/')[2] ?? '');
  if (id === undefined) throw new ApiError(404, 'not_found', 'No such device.');
  return id;
};

/**
 * `/api/devices*`: the signed-in person's devices, their credentials and their upload log. Every
 * route reaches the person's rows through the actions of `devices` and `tracks`, which find the person
 * from the session and answer another person's device as an unknown one. The token of a device is made
 * here and only its SHA-256 goes into an action; it is shown once, in the answer that makes or rotates
 * it. Deleting and rotating are refused to a principal that is no session by the rules of the actions.
 */
export function deviceRoutes(deps: {
  readonly settings: WebSettings;
  readonly clock: Clock;
}): Routes {
  const { settings, clock } = deps;
  /** An action as the signed-in person; a request with no signed-in person is 401 before the action is called. */
  const run = async <O>(call: Call, action: string, input: unknown): Promise<O> => {
    if (call.ctx.session.principal.kind !== 'user') throw signedOut;
    return (await call.invoke(action, input)) as O;
  };

  /** The summaries of records: their counts of today (since local midnight in the person's zone) and of the last 24 hours. */
  const summaries = async (
    call: Call,
    records: readonly DeviceRecord[],
    timeZone: string | undefined,
  ) => {
    if (records.length === 0 || timeZone === undefined) return [];
    const now = clock.now();
    const since = [
      now.toZonedDateTimeISO(timeZone).startOfDay().toInstant(),
      now.subtract({ hours: 24 }),
    ];
    const counted = await run<Counted>(call, 'tracks.countsSince', {
      deviceIds: records.map((record) => record.id),
      since,
    });
    const byDevice = new Map(counted.devices.map((entry) => [entry.deviceId, entry.counts]));
    return records.map((record) => {
      const [today = 0, last24h = 0] = byDevice.get(record.id) ?? [];
      return deviceSummary(record, { today, last24h });
    });
  };

  const oneSummary = async (call: Call, deviceId: string) => {
    const { timeZone, device } = await run<{ timeZone: string; device: DeviceRecord }>(
      call,
      'devices.getDevice',
      { deviceId },
    );
    const [summary] = await summaries(call, [device], timeZone);
    if (summary === undefined) throw new ApiError(404, 'not_found', 'No such device.');
    return summary;
  };

  const list: Route = async (call) => {
    const { timeZone, devices } = await run<{ timeZone?: string; devices: DeviceRecord[] }>(
      call,
      'devices.listDevices',
      {},
    );
    return Response.json({ devices: await summaries(call, devices, timeZone) });
  };

  const create: Route = async (call) => {
    const request = parseBody(deviceRequests.create, call.body);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const deviceKey = request.deviceKey ?? defaultDeviceKey(request.name);
      const token = newDeviceToken();
      let deviceId: string;
      try {
        ({ deviceId } = await run<{ deviceId: string }>(call, 'devices.createDevice', {
          name: request.name,
          app: request.source,
          deviceKey,
          tokenHash: token.hash,
          tokenHint: token.hint,
        }));
      } catch (error) {
        // A generated key that is taken is made again; a key the person chose is theirs to change.
        if (!(error instanceof ApiError) || error.status !== 409) throw error;
        if (request.deviceKey !== undefined) {
          throw new ApiError(409, 'conflict', 'You already have a device with this Device ID.', {
            fields: { deviceKey: ['Already used by another of your devices'] },
          });
        }
        continue;
      }
      const device = await oneSummary(call, deviceId);
      return Response.json(
        {
          device,
          credentials: deviceCredentials({
            app: request.source,
            ingestUrls: settings.ingestUrls,
            accessToken: token.token,
            deviceKey,
            deviceName: device.name,
          }),
        },
        { status: 201 },
      );
    }
    throw new ApiError(500, 'internal', 'Something went wrong on the server.');
  };

  const get: Route = async (call) => Response.json({ device: await oneSummary(call, idOf(call)) });

  const patch: Route = async (call) => {
    const deviceId = idOf(call);
    const changes = parseBody(deviceRequests.update, call.body);
    await run(call, 'devices.changeDevice', {
      deviceId,
      ...(changes.name === undefined ? {} : { name: changes.name }),
      ...(changes.alertsEnabled === undefined ? {} : { alertsEnabled: changes.alertsEnabled }),
      ...(changes.pendingSettings === undefined || changes.pendingSettings === null
        ? {}
        : { pendingPreset: changes.pendingSettings }),
      ...(changes.pendingSettings === null ? { cancelPreset: true } : {}),
    });
    return Response.json({ device: await oneSummary(call, deviceId) });
  };

  const remove: Route = async (call) => {
    await run(call, 'devices.deleteDevice', { deviceId: idOf(call) });
    return new Response(null, { status: 204 });
  };

  const rotate: Route = async (call) => {
    const deviceId = idOf(call);
    const request = parseBody(deviceRequests.rotate, call.body ?? {});
    const token = newDeviceToken();
    await run(call, 'devices.rotateDeviceToken', {
      deviceId,
      tokenHash: token.hash,
      tokenHint: token.hint,
      ...(request.source === undefined ? {} : { app: request.source }),
    });
    const device = await oneSummary(call, deviceId);
    return Response.json({
      device,
      credentials: deviceCredentials({
        app: device.source,
        ingestUrls: settings.ingestUrls,
        accessToken: token.token,
        deviceKey: device.deviceKey,
        deviceName: device.name,
      }),
    });
  };

  const ingestLog: Route = async (call) => {
    const deviceId = idOf(call);
    const { limit } = parseBody(
      deviceRequests.ingestLog,
      Object.fromEntries(new URL(call.request.url).searchParams),
    );
    const { entries } = await run<{ entries: readonly Record<string, unknown>[] }>(
      call,
      'tracks.ingestLog',
      { deviceId, limit },
    );
    const { device } = await run<{ device: DeviceRecord }>(call, 'devices.getDevice', { deviceId });
    return Response.json({
      entries: entries.map((entry) => ({
        ...entry,
        source: entry.source ?? device.app,
        durationMs: entry.durationMs ?? 0,
        userAgent: entry.userAgent ?? null,
      })),
    });
  };

  return new Map<string, Route>([
    ['GET /api/devices', list],
    ['POST /api/devices', create],
    ['GET /api/devices/:id', get],
    ['PATCH /api/devices/:id', patch],
    ['DELETE /api/devices/:id', remove],
    ['POST /api/devices/:id/token', rotate],
    ['GET /api/devices/:id/ingest-log', ingestLog],
  ]);
}
