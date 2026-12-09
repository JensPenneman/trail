import { defineQuery, field, shape } from '@keelwerk/core';
import { peopleBase } from '../base.ts';
import { noPerson } from '../errors/no-person.ts';

/**
 * The operator's check before a sign-in link: whether a person with this address exists, their id,
 * and their sign-in subject when they have one (absent when none). `linked` is whether they have one.
 * Only the operator may call it, because it answers a subject: no other caller is ever given one.
 */
export const signInOf = defineQuery(peopleBase, {
  input: shape({ email: field.string({ format: 'email' }).personal() }),
  output: shape({
    linked: field.boolean(),
    personId: field.string(),
    authSubject: field.string().optional(),
  }),
  errors: [noPerson],
  principal: 'operator',
  *read(input, ctx) {
    const person = yield* ctx.load.people.person.one({ where: { email: input.email } });
    if (person === undefined) throw noPerson();
    return {
      linked: person.authSubject !== undefined,
      personId: person.id,
      ...(person.authSubject === undefined ? {} : { authSubject: person.authSubject }),
    };
  },
});
