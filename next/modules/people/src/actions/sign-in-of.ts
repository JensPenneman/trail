import { defineQuery, field, shape } from '@keelwerk/core';
import { peopleBase } from '../base.ts';
import { noPerson } from '../errors/no-person.ts';

/** Whether a person with this address exists and is linked to a sign-in credential (the operator's check before a sign-in link). */
export const signInOf = defineQuery(peopleBase, {
  input: shape({ email: field.string({ format: 'email' }).personal() }),
  output: shape({ linked: field.boolean() }),
  errors: [noPerson],
  principal: 'operator',
  *read(input, ctx) {
    const person = yield* ctx.load.people.person.one({ where: { email: input.email } });
    if (person === undefined) throw noPerson();
    return { linked: person.authSubject !== undefined };
  },
});
