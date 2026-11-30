import { defineError, field, shape } from '@keelwerk/core';

export const mirrorUnauthentic = defineError('tracks.mirror_unauthentic', {
  kind: 'unauthenticated',
  message: 'The mirror message is not authentic.',
  data: shape({ reason: field.enum(['unknown_key', 'bad_mac', 'stale']) }),
});
