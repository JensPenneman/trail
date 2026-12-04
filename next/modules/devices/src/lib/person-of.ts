import type { Gen, Id, LoadRequest } from '@keelwerk/core';

/** What a device command or query needs of a person: the id its rows are bound to and the time zone of its days. */
export interface PersonOfSubject {
  readonly id: Id<'people.person'>;
  readonly timeZone: string;
}

/** What `personOf` reads through: any context of a module that requires `people`. */
export interface LoadsPeople {
  readonly load: {
    readonly people: {
      readonly person: {
        byId(id: Id<'people.person'>): LoadRequest<PersonOfSubject | undefined>;
      };
    };
  };
}

/**
 * SEAM (unit U05): the person of the signed-in principal, or undefined when the principal has none.
 * Every user action of Trail finds its person here and scopes every load by the person's id, never
 * by an id from the request. Until the people module offers its `personOf(subject)` service, the
 * subject is taken for the person's id; at integration the body of this function becomes
 * `return yield* ctx.services.people.personOf(subject)` and nothing else changes.
 */
export function* personOf(ctx: LoadsPeople, subject: string): Gen<PersonOfSubject | undefined> {
  return yield* ctx.load.people.person.byId(subject as Id<'people.person'>);
}
