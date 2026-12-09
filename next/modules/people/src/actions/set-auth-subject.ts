import { defineCommand, field, shape } from '@keelwerk/core';
import { peopleBase } from '../base.ts';
import { noPerson } from '../errors/no-person.ts';
import { subjectConflict } from '../errors/subject-conflict.ts';

/**
 * Sets the sign-in subject of a person who has none (the operator, after a sign-in credential is
 * made for them). A person that has one, and a subject another person holds, are refused; nothing
 * is written then.
 */
export const setAuthSubject = defineCommand(peopleBase, {
  input: shape({
    personId: field.ref.own('person'),
    subject: field.string({ minLength: 1, maxLength: 64 }),
  }),
  errors: [noPerson, subjectConflict],
  execution: 'sync',
  isolation: 'serializable',
  principal: 'operator',
  *decide(input, ctx) {
    const person = yield* ctx.load.people.person.byId(input.personId);
    if (person === undefined) throw noPerson();
    if (person.authSubject !== undefined) throw subjectConflict();
    if (yield* ctx.load.people.person.exists({ authSubject: input.subject })) {
      throw subjectConflict();
    }
    return [ctx.write.people.person.update(person, { authSubject: input.subject })];
  },
});
