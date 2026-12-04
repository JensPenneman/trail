import { defineError } from '@keelwerk/core';

export const presetForOverlandOnly = defineError('devices.preset_for_overland_only', {
  kind: 'conflict',
  message: 'Settings presets are for Overland only.',
});
