import type { DeviceRecord } from '../device-summary.ts';
import { deviceSummary } from '../device-summary.ts';
import { mcpAnswers } from '../mcp/answers.ts';
import { batteryOf } from '../mcp/battery-of.ts';
import { currentModeOf } from '../mcp/current-mode-of.ts';
import { deviceRefOf } from '../mcp/device-ref.ts';
import { kmhOf } from '../mcp/kmh-of.ts';
import { mcpLimits } from '../mcp/limits.ts';
import { listedDevice } from '../mcp/listed-device.ts';
import { localTime } from '../mcp/local-time.ts';
import { McpFailure } from '../mcp/mcp-failure.ts';
import { oneDecimalOrNull } from '../mcp/one-decimal-or-null.ts';
import { rangeFits } from '../mcp/range-fits.ts';
import { resolveDevice } from '../mcp/resolve-device.ts';
import { safeText } from '../mcp/safe-text.ts';
import { mcpSchemas } from '../mcp/schemas.ts';
import { type Segment, timelineItemOf } from '../mcp/timeline-item.ts';
import type { ToolAnswer, ToolDeps } from '../mcp/tool-types.ts';
import { visitKeyOf } from '../mcp/visit-key-of.ts';
import { type Visit, visitOf } from '../mcp/visit-view.ts';

/**
 * The four tools of `/mcp`: the only dispatch there is. Each runs the actions with the key owner's
 * session; each answer holds the fields of its schema (copied from the contract) and nothing else.
 */
export function mcpTools(deps: ToolDeps) {
  const { invoke, clock, thresholds } = deps;

  /** The devices of the owner, oldest first, and the account's time zone (UTC when it has none). */
  const devicesOf = async () => {
    const listed = (await invoke('devices.listDevices', {})) as {
      timeZone?: string;
      devices: DeviceRecord[];
    };
    return { zone: listed.timeZone ?? 'UTC', devices: listed.devices };
  };

  /** The devices a range asks about: the one named, or all of them. */
  const devicesAsked = (devices: readonly DeviceRecord[], asked: string | undefined) =>
    asked === undefined ? devices : [resolveDevice(devices, asked)];

  /** The inputs a range call takes, checked here: the range fits and the answers keep their order. */
  const rangeOf = (from: string, to: string) => {
    const [start, end] = [Temporal.Instant.from(from), Temporal.Instant.from(to)];
    if (!rangeFits(start, end)) throw new McpFailure(mcpAnswers.badRange);
    return { start, end };
  };

  return [
    {
      name: 'list_devices',
      description:
        "The owner's devices with their status, last position, battery and trip in progress. Call it first: its ids are what the other tools take as `device`.",
      input: mcpSchemas.listDevices.input,
      output: mcpSchemas.listDevices.output,
      run: async (): Promise<ToolAnswer> => {
        const { zone, devices } = await devicesOf();
        const now = clock.now();
        const listed = devices.map((device) => listedDevice(device, zone, now, thresholds));
        return { structured: { devices: listed }, line: `${listed.length} devices.` };
      },
    },
    {
      name: 'get_current_location',
      description:
        "Where one device is now: its newest recorded position, its battery and how it travels. Without `device`, the device that reported a position most recently. Times carry the account's UTC offset.",
      input: mcpSchemas.getCurrentLocation.input,
      output: mcpSchemas.getCurrentLocation.output,
      run: async (args: unknown): Promise<ToolAnswer> => {
        const { device } = args as { device?: string };
        const { zone, devices } = await devicesOf();
        const chosen = resolveDevice(devices, device);
        const summary = deviceSummary(chosen, { today: 0, last24h: 0 });
        const state = (await invoke('processing.deviceMode', { deviceId: chosen.id })) as {
          mode: string;
        };
        const { current } = JSON.parse(state.mode) as {
          current: { mode: string; setByUser: boolean; since: string } | null;
        };
        const position = summary.lastLocation;
        const location =
          position === null
            ? null
            : {
                lat: position.lat,
                lon: position.lon,
                accuracyM: oneDecimalOrNull(position.accuracy),
                recordedAt: localTime(Temporal.Instant.from(position.recordedAt), zone),
                ageS: Math.max(
                  0,
                  Math.floor(
                    (clock.now().epochMilliseconds - Date.parse(position.recordedAt)) / 1000,
                  ),
                ),
                speedKmh: position.speed === null ? null : kmhOf(position.speed),
                altitudeM: oneDecimalOrNull(position.altitude),
                courseDeg: oneDecimalOrNull(position.course),
                motion: position.motion
                  .slice(0, mcpLimits.motionValues)
                  .map((value) => safeText(value, mcpLimits.motionCodePoints)),
              };
        return {
          structured: {
            device: deviceRefOf(chosen),
            location,
            battery: batteryOf(summary.battery, zone),
            currentMode: currentModeOf(current, zone),
          },
          line: 'The newest position of the device.',
        };
      },
    },
    {
      name: 'get_timeline',
      description:
        "The stops and moves of the owner's devices in a range of at most 31 days, oldest first; a gap in the recording leaves a gap. Leave `device` out for every device. Times carry the account's UTC offset.",
      input: mcpSchemas.getTimeline.input,
      output: mcpSchemas.getTimeline.output,
      run: async (args: unknown): Promise<ToolAnswer> => {
        const { from, to, device } = args as { from: string; to: string; device?: string };
        const { start, end } = rangeOf(from, to);
        const { zone, devices } = await devicesOf();
        const chosen = devicesAsked(devices, device);
        const byId = new Map(devices.map((one) => [one.id, one]));
        const found: { at: number; item: NonNullable<ReturnType<typeof timelineItemOf>> }[] = [];
        let pending = false;
        let cut = false;
        for (let i = 0; i < chosen.length; i += mcpLimits.timelineDevices) {
          const group = chosen.slice(i, i + mcpLimits.timelineDevices);
          const answer = (await invoke('processing.timeline', {
            deviceIds: group.map((one) => one.id),
            from: start,
            to: end,
            limit: mcpLimits.maxItems + 1,
          })) as { items: string; pending: boolean };
          pending = pending || answer.pending;
          const segments = JSON.parse(answer.items) as Segment[];
          if (segments.length > mcpLimits.maxItems) cut = true;
          for (const segment of segments) {
            const owner = byId.get(segment.deviceId);
            const item = owner === undefined ? null : timelineItemOf(segment, owner, zone);
            if (item === null) continue;
            found.push({ at: Date.parse(segment.startedAt), item });
          }
        }
        found.sort((a, b) => a.at - b.at);
        return {
          structured: {
            from: localTime(start, zone),
            to: localTime(end, zone),
            items: found.slice(0, mcpLimits.maxItems).map((one) => one.item),
            pending,
            truncated: cut || found.length > mcpLimits.maxItems,
          },
          line: `${Math.min(found.length, mcpLimits.maxItems)} stops and moves.`,
        };
      },
    },
    {
      name: 'get_visits',
      description:
        "The places the owner's phones stayed at in a range of at most 31 days, oldest first. Leave `device` out for every device. Times carry the account's UTC offset.",
      input: mcpSchemas.getVisits.input,
      output: mcpSchemas.getVisits.output,
      run: async (args: unknown): Promise<ToolAnswer> => {
        const { from, to, device } = args as { from: string; to: string; device?: string };
        const { start, end } = rangeOf(from, to);
        const { zone, devices } = await devicesOf();
        const found: { at: number; visit: ReturnType<typeof visitOf> }[] = [];
        for (const owner of devicesAsked(devices, device)) {
          const answer = (await invoke('tracks.rawVisits', {
            deviceId: owner.id,
            from: start,
            to: end,
          })) as { visits: string };
          for (const row of JSON.parse(answer.visits) as Visit[]) {
            found.push({ at: visitKeyOf(row), visit: visitOf(row, owner, zone) });
          }
        }
        found.sort((a, b) => a.at - b.at);
        return {
          structured: {
            from: localTime(start, zone),
            to: localTime(end, zone),
            visits: found.slice(0, mcpLimits.maxItems).map((one) => one.visit),
            truncated: found.length > mcpLimits.maxItems,
          },
          line: `${Math.min(found.length, mcpLimits.maxItems)} visits.`,
        };
      },
    },
  ];
}
