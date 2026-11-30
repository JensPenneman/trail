import { field, shape } from '@keelwerk/core';

/** What a backend must hold for the mirror's receiver: the 32-byte key (base64, sealed) and the id production sends with it. */
export const config = shape({
  mirrorKey: field.secret(),
  mirrorKeyId: field.string({ minLength: 1, maxLength: 64 }),
});
