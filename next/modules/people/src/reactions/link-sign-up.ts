import { defineReaction } from '@keelwerk/core';
import { peopleBase } from '../base.ts';

/**
 * A sign-in credential made for an address that a person without a sign-in holds gets linked to the
 * person in the same unit: the credential's opaque subject becomes the person's `authSubject`.
 */
export const linkSignUp = defineReaction(peopleBase, {
  on: 'auth.credential.signedUp',
  timing: 'inline',
  *react(event, ctx) {
    const { identifier, subject } = event.state;
    if (identifier === undefined) return [];
    const person = yield* ctx.load.people.person.one({ where: { email: identifier } });
    if (person === undefined || person.authSubject !== undefined) return [];
    return [ctx.write.people.person.update(person, { authSubject: subject })];
  },
});
