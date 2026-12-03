import { defineError } from '@keelwerk/core';

export const recheckPending = defineError('tracks.recheck_pending', {
  kind: 'conflict',
  message: 'Devices the last sync created still wait for their second look.',
});
