import { defineQuery, field, shape } from '@keelwerk/core';
import { peopleBase } from '../base.ts';
import { noPerson } from '../errors/no-person.ts';
import { ofSubject } from '../lib/of-subject.ts';

/**
 * The address of the person a sign-in subject belongs to, and nothing else of them. Called by the
 * link routes of the web transport, for a caller with no session, only after the link's token has
 * been checked; the app's rule keeps it from the general endpoints.
 */
export const addressOfSubject = defineQuery(peopleBase, {
  input: shape({ subject: field.string({ minLength: 1, maxLength: 64 }) }),
  output: shape({ email: field.string() }),
  errors: [noPerson],
  auth: { public: true },
  *read(input, ctx) {
    const person = yield* ctx.load.people.person.one(ofSubject(input.subject));
    if (person?.email === undefined) throw noPerson();
    return { email: person.email };
  },
});
