const batteryStates = ['unknown', 'charging', 'full', 'unplugged'] as const;
export type BatteryState = (typeof batteryStates)[number];

/** The battery state the app names, or null for a name that is none of the four. */
export const batteryStateOf = (value: unknown): BatteryState | null =>
  batteryStates.find((state) => state === value) ?? null;
