import { defineQuery, field, shape } from '@keelwerk/core';
import { peopleBase } from '../base.ts';
import { noPerson } from '../errors/no-person.ts';
import { ofSubject } from '../lib/of-subject.ts';

/**
 * The address of the person a passkey link's subject belongs to, and nothing else of them. It answers
 * only while a live passkey link of that subject exists (unused and unexpired), and no person of an
 * unlinked subject. Public by design: the link routes of the web transport call it after the link's
 * token has been checked in the same request; the app's rule keeps it from every other transport.
 */
export const addressOfLink = defineQuery(peopleBase, {
  input: shape({ subject: field.subject() }),
  output: shape({ email: field.string().personal() }),
  errors: [noPerson],
  auth: { public: true },
  *read(input, ctx) {
    const live = yield* ctx.load.auth.passkeyLink.many({
      where: {
        subject: input.subject,
        usedAt: { isNull: true },
        expiresAt: { gt: ctx.clock.now() },
      },
      limit: 1,
    });
    if (live.length === 0) throw noPerson();
    const person = yield* ctx.load.people.person.one(ofSubject(input.subject));
    if (person?.email === undefined) throw noPerson();
    return { email: person.email };
  },
});
