import { defineError, field, shape } from '@keelwerk/core';

export const mirrorUnauthentic = defineError('tracks.mirror_unauthentic', {
  kind: 'unauthenticated',
  // never pinned to a command id: the route's id comes from the message's MAC, which a forged message chooses
  retryable: true,
  message: 'The mirror message is not authentic.',
  data: shape({ reason: field.enum(['unknown_key', 'bad_mac', 'stale']) }),
});
