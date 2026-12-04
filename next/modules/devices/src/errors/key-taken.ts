import { defineError } from '@keelwerk/core';

export const keyTaken = defineError('devices.key_taken', {
  kind: 'conflict',
  message: 'You already have a device with this Device ID.',
});
