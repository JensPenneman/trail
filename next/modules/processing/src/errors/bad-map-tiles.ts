import { defineError, field, shape } from '@keelwerk/core';

export const badMapTiles = defineError('processing.bad_map_tiles', {
  kind: 'validation',
  message: 'The map tiles are not a list of at most 500 tiles of the form the import writes.',
  data: shape({ reason: field.string() }),
});
