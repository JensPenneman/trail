import { defineError, field, shape } from '@keelwerk/core';

export const unknownPerson = defineError('devices.unknown_person', {
  kind: 'conflict',
  message: 'The person of this device is not imported.',
  data: shape({ personId: field.string() }),
});
