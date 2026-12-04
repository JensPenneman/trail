import { defineQuery, shape } from '@keelwerk/core';
import { peopleBase } from '../base.ts';
import { noPerson } from '../errors/no-person.ts';
import { ofSubject } from '../lib/of-subject.ts';
import { profile } from '../lib/profile.ts';
import { profileOf } from '../lib/profile-of.ts';

/** The caller's own profile. */
export const me = defineQuery(peopleBase, {
  input: shape({}),
  output: profile,
  errors: [noPerson],
  principal: 'user',
  *read(_input, ctx) {
    const person = yield* ctx.load.people.person.one(ofSubject(ctx.principal.subject));
    if (person === undefined) throw noPerson();
    return profileOf(person);
  },
});
