import type { DeviceRecord } from '../device-summary.ts';
import { deviceSummary } from '../device-summary.ts';
import { batteryOf } from './battery-of.ts';
import { type StatusThresholds, statusOf } from './device-status.ts';
import { mcpLimits } from './limits.ts';
import { localTime } from './local-time.ts';
import { safeText } from './safe-text.ts';

/** A device as `list_devices` shows it (its status by the clock, its last position and trip from the cache). */
export function listedDevice(
  device: DeviceRecord,
  zone: string,
  now: Temporal.Instant,
  thresholds: StatusThresholds,
) {
  const summary = deviceSummary(device, { today: 0, last24h: 0 });
  const lastSeen =
    device.lastSeenAt === undefined ? null : Temporal.Instant.from(device.lastSeenAt);
  const trip = summary.liveTrip;
  return {
    id: device.id,
    name: safeText(device.name, mcpLimits.textCodePoints),
    app: summary.source,
    status: statusOf(lastSeen, now, thresholds),
    lastSeenAt: lastSeen === null ? null : localTime(lastSeen, zone),
    lastPositionAt:
      summary.lastLocation === null
        ? null
        : localTime(Temporal.Instant.from(summary.lastLocation.recordedAt), zone),
    battery: batteryOf(summary.battery, zone),
    liveTrip:
      trip === null
        ? null
        : {
            mode: safeText(trip.mode, mcpLimits.textCodePoints),
            startedAt: localTime(Temporal.Instant.from(trip.startedAt), zone),
            distanceM: Math.round(trip.distanceM),
          },
  };
}
