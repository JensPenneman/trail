import { defineError } from '@keelwerk/core';

/** The caller is signed in, but no person row carries the sign-in's subject. */
export const noPerson = defineError('people.no_person', {
  kind: 'not_found',
  message: 'No person belongs to this sign-in.',
});
