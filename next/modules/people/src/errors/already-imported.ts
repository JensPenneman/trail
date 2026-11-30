import { defineError, field, shape } from '@keelwerk/core';

export const alreadyImported = defineError('people.already_imported', {
  kind: 'conflict',
  message: 'This person is already imported.',
  data: shape({ personId: field.string() }),
});
