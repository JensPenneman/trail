import { defineCommand, errors, field, shape } from '@keelwerk/core';
import { peopleBase } from '../base.ts';
import { noPerson } from '../errors/no-person.ts';
import { subjectConflict } from '../errors/subject-conflict.ts';

/**
 * Sets the sign-in subject of a person who has none (the operator, after a sign-in credential is
 * made for them). A person that has one, and a subject another person holds, are refused; nothing
 * is written then.
 */
/** The longest subject the person's subject column holds. */
const subjectMaxLength = 64;

export const setAuthSubject = defineCommand(peopleBase, {
  input: shape({
    personId: field.ref.own('person'),
    subject: field.subject(),
  }),
  errors: [noPerson, subjectConflict],
  execution: 'sync',
  isolation: 'serializable',
  principal: 'operator',
  *decide(input, ctx) {
    // The column holds 64 characters at most; a longer subject is refused here, before any write.
    if (input.subject.length > subjectMaxLength) {
      throw errors.validation('The subject is longer than 64 characters.', {
        issues: [{ path: ['subject'], message: 'must be at most 64 characters' }],
      });
    }
    const person = yield* ctx.load.people.person.byId(input.personId);
    if (person === undefined) throw noPerson();
    if (person.authSubject !== undefined) throw subjectConflict();
    if (yield* ctx.load.people.person.exists({ authSubject: input.subject })) {
      throw subjectConflict();
    }
    return [ctx.write.people.person.update(person, { authSubject: input.subject })];
  },
});
