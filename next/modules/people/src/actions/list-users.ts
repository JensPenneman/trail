import { defineQuery, errors, shape } from '@keelwerk/core';
import { peopleBase } from '../base.ts';
import { noPerson } from '../errors/no-person.ts';
import { listedOf } from '../lib/listed-of.ts';
import { ofSubject } from '../lib/of-subject.ts';
import { profileList } from '../lib/profile-list.ts';

/** Every person, for an administrator. */
export const listUsers = defineQuery(peopleBase, {
  input: shape({}),
  output: shape({ users: profileList }),
  errors: [noPerson],
  principal: 'user',
  *read(_input, ctx) {
    const person = yield* ctx.load.people.person.one(ofSubject(ctx.principal.subject));
    if (person === undefined) throw noPerson();
    if (person.isAdmin !== true) throw errors.forbidden('Only an administrator lists the people.');
    const people = yield* ctx.load.people.person.many({ limit: 1000 });
    return { users: people.map(listedOf) };
  },
});
