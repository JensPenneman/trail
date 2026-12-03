import { defineError } from '@keelwerk/core';

export const staleExport = defineError('tracks.stale_export', {
  kind: 'conflict',
  message: 'The export is older than the seed or than the last export the sync read.',
});
