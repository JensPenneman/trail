import type { Gen, Id, LoadRequest } from '@keelwerk/core';

/** What a device command or query needs of a person: the id its rows are bound to and the time zone of its days. */
export interface PersonOfSubject {
  readonly id: Id<'people.person'>;
  readonly timeZone: string;
}

/** What `personOf` reads through: any context of a module that requires `people`. */
export interface UsesPeople {
  readonly services: {
    readonly people: {
      personOf(subject: string): LoadRequest<PersonOfSubject | undefined>;
    };
  };
}

/**
 * The person of the signed-in principal, or undefined when the principal has none. Every user
 * action of Trail finds its person here and scopes every load by the person's id, never by an id
 * from the request.
 */
export function* personOf(ctx: UsesPeople, subject: string): Gen<PersonOfSubject | undefined> {
  return yield* ctx.services.people.personOf(subject);
}
