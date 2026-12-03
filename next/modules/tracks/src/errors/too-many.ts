import { defineError } from '@keelwerk/core';

export const tooMany = defineError('tracks.too_many', {
  kind: 'validation',
  message: 'The export holds more people or devices than one sync takes.',
});
