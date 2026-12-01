import { defineError } from '@keelwerk/core';

export const alreadySeeded = defineError('tracks.already_seeded', {
  kind: 'conflict',
  message: 'The shadow already holds the seed of production.',
});
