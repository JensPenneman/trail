import type { Clock } from '@keelwerk/core';
import { sha256 } from '@keelwerk/core/crypto';
import { addressLimit } from '../address-limit.ts';
import { addressOf } from '../address-of.ts';
import { ApiError } from '../api-error.ts';
import type { Route, Routes } from '../route-types.ts';

type ApiCallInvoke = Parameters<Route>[0]['invoke'];

import { deviceTokenOf } from './overland-token.ts';

/** Failed tokens one client address may show in ten minutes, and uploads one device may make in a minute. */
const mostFailedTokens = 30;
const mostUploadsPerDevice = 300;
/** What an upload may weigh: the host's limit of 5 MiB. */
const mostBodyBytes = 5 * 1024 * 1024;

/** What the phone shows when the body is not Overland's JSON (most often the app is in OwnTracks mode). */
const payloadShapeError =
  'Expected Overland JSON with a "locations" array. In Overland set Logging Mode to “All Data”.';

const appNames: Readonly<Record<string, string>> = {
  overland: 'Overland',
  owntracks: 'OwnTracks',
  traccar: 'Traccar Client',
  osmand: 'OsmAnd',
  gpslogger: 'GPSLogger',
};

const wait = (seconds: number) =>
  new ApiError(429, 'rate_limited', 'Too many requests — try again in a minute', {
    headers: { 'retry-after': String(seconds) },
  });

interface Device {
  /** Calls an action as the device's token does: a token of the query is judged by the resolver, not as an anonymous visitor of the address. */
  readonly invoke: ApiCallInvoke;
  readonly tokenHash: string;
  readonly deviceId: string;
  readonly name: string;
  readonly app: string;
}

/** Overland's error body is `{ "error": "<text>" }`: the app shows the text, the other apps only the status. */
const ingestError = (error: ApiError): Response =>
  Response.json(
    { error: error.message },
    {
      status: error.status,
      headers: {
        ...error.headers,
        ...(error.status === 401 ? { 'www-authenticate': 'Bearer realm="trail"' } : {}),
      },
    },
  );

/** Answers an {@link ApiError} of the route in Overland's error body; anything else is the chain's to answer. */
const asIngest =
  (route: Route): Route =>
  async (call) => {
    try {
      return await route(call);
    } catch (error) {
      if (error instanceof ApiError) return ingestError(error);
      throw error;
    }
  };

/**
 * `/api/overland`, which the phone's app calls with its device token: `GET` is the account probe,
 * `POST` an upload; every other method is 405. The order is the app's own: the token (401), the
 * limits (429), the app of the device (403), the body (415, 413, 400). The token is hashed here and
 * only its SHA-256 goes to an action. A failed token counts against its client address; a valid
 * token is looked up before any limit on failures is asked, so that no number of failures of
 * others (all visitors may share one address) refuses it. The answer of an upload is given by the
 * action once the rows are written.
 */
export function overlandRoutes(deps: { readonly clock: Clock }): Routes {
  const failures = addressLimit({
    limit: mostFailedTokens,
    windowMs: 600_000,
    clock: deps.clock,
  });
  const uploads = addressLimit({
    limit: mostUploadsPerDevice,
    windowMs: 60_000,
    clock: deps.clock,
  });

  const deviceOf = async (call: Parameters<Route>[0]): Promise<Device> => {
    const found = deviceTokenOf(call.request);
    // A token in the header was judged by the resolver of device tokens, which says in the principal
    // whether a device has it: a token that has none costs no invocation. One in the query is looked up.
    const known = !found?.header || call.ctx.session.principal.claims.device !== undefined;
    if (found !== undefined && known) {
      const tokenHash = sha256(found.token);
      const invoke = found.header ? call.invoke : call.invokeBearing(found.token);
      const device = (await invoke('devices.deviceOfToken', { tokenHash })) as {
        deviceId?: string;
        name?: string;
        app?: string;
      };
      if (device.deviceId !== undefined && device.app !== undefined) {
        const { deviceId, app, name = '' } = device;
        if (app !== 'overland') {
          throw new ApiError(
            403,
            'forbidden',
            `This device is set up for ${appNames[app] ?? app} in Trail. To use another app, set the device up again on its page in Trail.`,
          );
        }
        return { invoke, tokenHash, deviceId, name, app };
      }
    }
    const seconds = failures.take(addressOf(call.ctx));
    throw seconds === undefined
      ? new ApiError(401, 'unauthorized', 'Invalid access token')
      : wait(seconds);
  };

  const probe: Route = async (call) => Response.json({ name: (await deviceOf(call)).name });

  const upload: Route = async (call) => {
    const started = performance.now();
    const device = await deviceOf(call);
    const seconds = uploads.take(device.deviceId);
    if (seconds !== undefined) throw wait(seconds);
    const { request } = call;
    const encoding = request.headers.get('content-encoding');
    if (encoding !== null && encoding.trim().toLowerCase() !== 'identity') {
      throw new ApiError(415, 'bad_request', 'Unsupported request body encoding.');
    }
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > mostBodyBytes) {
      throw new ApiError(413, 'payload_too_large', 'Payload too large');
    }
    const { answer } = (await device.invoke(
      'tracks.upload',
      {
        tokenHash: device.tokenHash,
        payload: new TextDecoder().decode(bytes),
        durationMs: Math.round(performance.now() - started),
      },
      {
        'tracks.upload_refused:payload_unreadable': new ApiError(
          400,
          'bad_request',
          payloadShapeError,
        ),
        'tracks.upload_refused:device_unknown': new ApiError(
          401,
          'unauthorized',
          'Invalid access token',
        ),
      },
    )) as { answer: string };
    // Overland drops its queued batch only for exactly this text.
    return new Response(answer, { headers: { 'content-type': 'application/json; charset=utf-8' } });
  };

  const refused: Route = () => {
    throw new ApiError(405, 'method_not_allowed', 'Method not allowed', {
      headers: { allow: 'GET, POST' },
    });
  };

  return new Map<string, Route>([
    ['GET /api/overland', asIngest(probe)],
    ['POST /api/overland', asIngest(upload)],
    ...['PUT', 'PATCH', 'DELETE', 'OPTIONS'].map((method): [string, Route] => [
      `${method} /api/overland`,
      asIngest(refused),
    ]),
  ]);
}
