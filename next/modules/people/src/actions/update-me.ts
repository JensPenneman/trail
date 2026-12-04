import { defineCommand, field, shape } from '@keelwerk/core';
import { peopleBase } from '../base.ts';
import { noPerson } from '../errors/no-person.ts';
import { ofSubject } from '../lib/of-subject.ts';
import { preferenceChoices } from '../lib/preference-choices.ts';
import { profile } from '../lib/profile.ts';
import { profileOf } from '../lib/profile-of.ts';

/**
 * Changes the caller's own profile: the name, the time zone and the preferences that are sent (the
 * others stay as they are). A new time zone says so in an event, for whoever holds days per local day.
 */
export const updateMe = defineCommand(peopleBase, {
  input: shape({
    displayName: field.string({ minLength: 1, maxLength: 80 }).optional().personal(),
    timeZone: field.timeZone().optional().personal(),
    mapStyle: field.enum(preferenceChoices.mapStyle).optional(),
    level: field.enum(preferenceChoices.level).optional(),
    heat: field.enum(preferenceChoices.heat).optional(),
    color: field.enum(preferenceChoices.color).optional(),
    showOwnActivity: field.boolean().optional(),
  }),
  output: profile,
  errors: [noPerson],
  principal: 'user',
  execution: 'sync',
  *decide(input, ctx) {
    const person = yield* ctx.load.people.person.one(ofSubject(ctx.principal.subject));
    if (person === undefined) throw noPerson();
    const changes = Object.fromEntries(
      Object.entries(input).filter(([, value]) => value !== undefined),
    );
    const zoneChanged = input.timeZone !== undefined && input.timeZone !== person.timeZone;
    return {
      events: [
        ctx.write.people.person.update(person, changes),
        ...(zoneChanged
          ? [ctx.write.people.person.timeZoneChanged(person, { at: ctx.clock.now() })]
          : []),
      ],
      result: profileOf({ ...person, ...changes }),
    };
  },
});
