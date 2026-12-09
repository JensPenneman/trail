import type { DeviceRecord } from '../device-summary.ts';
import { deviceSummary } from '../device-summary.ts';
import { mcpAnswers } from './answers.ts';
import { McpFailure } from './mcp-failure.ts';

/** The device whose newest position is the most recent; the first of the list when no device has one. */
function newestOf(devices: readonly DeviceRecord[]): DeviceRecord {
  let best: { device: DeviceRecord; at: number } | undefined;
  for (const device of devices) {
    const location = deviceSummary(device, { today: 0, last24h: 0 }).lastLocation;
    if (location === null) continue;
    const at = Date.parse(location.recordedAt);
    if (best === undefined || at > best.at) best = { device, at };
  }
  return best?.device ?? (devices[0] as DeviceRecord);
}

/**
 * The device a call means: the one with the id or the exact name the caller gave (an id first), or
 * by default the one whose newest position is the most recent (the first one when none has one). A
 * device that is not the caller's is not in the list, so it is "no device", as an unknown one is.
 */
export function resolveDevice(devices: readonly DeviceRecord[], asked?: string): DeviceRecord {
  if (devices.length === 0) throw new McpFailure(mcpAnswers.noDevices);
  if (asked === undefined) return newestOf(devices);
  const byId = devices.find((device) => device.id === asked);
  if (byId !== undefined) return byId;
  const named = devices.filter((device) => device.name === asked);
  if (named.length > 1) throw new McpFailure(mcpAnswers.ambiguous);
  const [only] = named;
  if (only === undefined) throw new McpFailure(mcpAnswers.noDevice);
  return only;
}
