import { defineError, field, shape } from '@keelwerk/core';

export const uploadRefused = defineError('tracks.upload_refused', {
  kind: 'validation',
  message: 'The upload is refused.',
  data: shape({ reason: field.enum(['device_unknown', 'device_mismatch', 'payload_unreadable']) }),
});
