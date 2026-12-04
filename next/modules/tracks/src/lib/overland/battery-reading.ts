import { batteryLevelOf } from './battery-level-of.ts';
import { type BatteryState, batteryStateOf } from './battery-state-of.ts';

/** What a record says of the battery, and when. */
export interface BatteryReading {
  readonly recordedAt: Date;
  readonly level: number | null;
  readonly state: BatteryState | null;
}

/** The battery reading of a record's properties, or null when they carry none. */
export function batteryReading(
  properties: Record<string, unknown>,
  recordedAt: Date,
): BatteryReading | null {
  const level = batteryLevelOf(properties.battery_level);
  const state = batteryStateOf(properties.battery_state);
  return level === null && state === null ? null : { recordedAt, level, state };
}
