import { defineService } from '@keelwerk/core';
import { peopleBase } from '../base.ts';
import { ofSubject } from '../lib/of-subject.ts';

/**
 * The person a sign-in subject (`principal.subject`) belongs to, or nothing. Every user action finds
 * its person through this and scopes every load by the person's id, never by an id of the request.
 */
export const personOf = defineService(peopleBase, (own, subject: string) =>
  own.load.people.person.one(ofSubject(subject)),
);
