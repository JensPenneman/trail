import type { DeviceRecord } from '../device-summary.ts';
import { mcpLimits } from './limits.ts';
import { safeText } from './safe-text.ts';

/** A device as an answer names it: its id and its name as data. */
export const deviceRefOf = (device: DeviceRecord) => ({
  id: device.id,
  name: safeText(device.name, mcpLimits.textCodePoints),
});
