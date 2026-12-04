import type { startDevices } from './start-devices.ts';

type Api = Awaited<ReturnType<typeof startDevices>>;

/** PGlite as its owner sees it: every table, whatever the role's rights. */
const ownerOf = (api: Api) =>
  api.runtime.adapter as unknown as {
    asOwner<T>(
      fn: (database: {
        query(text: string): Promise<{ rows: readonly Record<string, string>[] }>;
      }) => Promise<T>,
    ): Promise<T>;
  };

/** The rows a statement answers, as the database's owner. */
const query = (api: Api, text: string) =>
  ownerOf(api).asOwner(async (database) => (await database.query(text)).rows);

const snakeKey = (key: string) =>
  [...key].map((char) => (char === char.toLowerCase() ? char : `_${char.toLowerCase()}`)).join('');

/** The program name the phone's app gives itself. */
export const phoneAgent = 'Overland/2025.9 CFNetwork Darwin';

/** The app's spelling of keys: `batteryLevel` is sent as `battery_level` (one level deep). */
export const wire = (fields: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(fields).map(([key, value]) => [snakeKey(key), value]));

/** A GeoJSON feature of an Overland upload, at a made-up place unless told. */
export const feature = (
  timestamp: string,
  properties: Record<string, unknown> = {},
  coordinates: number[] = [10.5, 20.5],
) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates },
  properties: { timestamp, ...wire(properties) },
});

/** One request to the phone's endpoint, as the app makes it: a bearer token, a JSON body, from `from`. */
export const phone = (
  api: Api,
  token: string | undefined,
  options: {
    method?: string;
    body?: string | Uint8Array | object;
    query?: string;
    headers?: Record<string, string>;
    from?: string;
  } = {},
) => {
  const { body } = options;
  const text =
    body === undefined || typeof body === 'string' || body instanceof Uint8Array
      ? body
      : JSON.stringify(body);
  return api.runtime.fetch(
    new Request(`http://api.test/api/overland${options.query ?? ''}`, {
      method: options.method ?? 'POST',
      headers: {
        'x-tenant': api.runtime.tenants.acme.id,
        'content-type': 'application/json',
        'user-agent': phoneAgent,
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        ...options.headers,
      },
      ...(text === undefined || options.method === 'GET' ? {} : { body: text }),
    }),
    options.from === undefined ? undefined : { remoteAddress: options.from },
  );
};

/** The events of the entities of tracks, oldest first: their stream type, name and data as text. */
export const trackEvents = async (api: Api) => {
  const [table] = await query(
    api,
    "select format('%I.%I', schemaname, tablename) as name from pg_tables where tablename = 'kw_events'",
  );
  return query(
    api,
    `select stream_type, name, data::text as data from ${table?.name} where stream_type like 'tracks.%' order by 1, 2`,
  );
};
