import { defineError, field, shape } from '@keelwerk/core';

export const alreadyImported = defineError('devices.already_imported', {
  kind: 'conflict',
  message: 'This device is already imported.',
  data: shape({ deviceId: field.string() }),
});
