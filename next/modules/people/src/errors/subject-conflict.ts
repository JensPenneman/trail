import { defineError } from '@keelwerk/core';

/** The person already has a sign-in subject, or the subject belongs to another person: nothing is set. */
export const subjectConflict = defineError('people.subject_conflict', {
  kind: 'conflict',
  message: 'The person has a sign-in already, or the sign-in belongs to another person.',
});
