import { z } from 'zod';

/** What the upload keeps current on the device: the newest position, the battery and the trip in progress. */
const cacheSchema = z.object({
  lastLocation: z
    .object({
      lat: z.number(),
      lon: z.number(),
      recordedAt: z.string(),
      accuracy: z.number().nullable(),
      speed: z.number().nullable(),
      altitude: z.number().nullable(),
      course: z.number().nullable(),
      motion: z.array(z.string()),
    })
    .nullable()
    .default(null),
  battery: z
    .object({
      level: z.number().min(0).max(1).nullable(),
      state: z.enum(['unknown', 'charging', 'full', 'unplugged']).nullable(),
      recordedAt: z.string(),
    })
    .nullable()
    .default(null),
  liveTrip: z
    .object({ mode: z.string(), startedAt: z.string(), distanceM: z.number() })
    .nullable()
    .default(null),
});

/** The cache of a record; a text that is no cache (an upload's bug, an old shape) shows nothing. */
function cacheOf(text: string | undefined) {
  const nothing = { lastLocation: null, battery: null, liveTrip: null };
  if (text === undefined) return nothing;
  try {
    const parsed = cacheSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : nothing;
  } catch {
    return nothing;
  }
}

const apps = ['overland', 'owntracks', 'traccar', 'osmand', 'gpslogger'] as const;

/** One device as `devices.listDevices` and `devices.getDevice` answer (the token's hash is never in it). */
export interface DeviceRecord {
  readonly id: string;
  readonly name: string;
  readonly app: string;
  readonly deviceKey: string;
  readonly tokenHint: string;
  readonly alertsEnabled: boolean;
  readonly createdAt: string;
  readonly lastSeenAt?: string | undefined;
  readonly cache?: string | undefined;
  readonly pointsTotal: number;
  readonly pendingPreset?: string | undefined;
  readonly settingsAppliedAt?: string | undefined;
}

/** The summary the dashboard reads (`deviceSummarySchema` of the contract) of a record and its three counts. */
export function deviceSummary(record: DeviceRecord, counts: { today: number; last24h: number }) {
  const cache = cacheOf(record.cache);
  return {
    id: record.id,
    name: record.name,
    source: apps.find((app) => app === record.app) ?? 'overland',
    deviceKey: record.deviceKey,
    tokenHint: record.tokenHint,
    alertsEnabled: record.alertsEnabled,
    createdAt: record.createdAt,
    lastSeenAt: record.lastSeenAt ?? null,
    lastLocation: cache.lastLocation,
    battery: cache.battery,
    liveTrip: cache.liveTrip,
    counts: { ...counts, total: record.pointsTotal },
    pendingSettings: record.pendingPreset ?? null,
    settingsAppliedAt: record.settingsAppliedAt ?? null,
  };
}
