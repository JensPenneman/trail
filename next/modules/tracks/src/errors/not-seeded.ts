import { defineError } from '@keelwerk/core';

export const notSeeded = defineError('tracks.not_seeded', {
  kind: 'conflict',
  message: 'The shadow does not hold the seed of production yet.',
});
