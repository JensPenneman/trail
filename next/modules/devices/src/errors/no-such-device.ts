import { defineError } from '@keelwerk/core';

/** An unknown id, another person's device and a person without devices all answer alike: no probing. */
export const noSuchDevice = defineError('devices.no_such_device', {
  kind: 'not_found',
  message: 'No such device.',
});
