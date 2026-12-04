import { defineCommand, field, shape } from '@keelwerk/core';
import { peopleBase } from '../base.ts';
import { alreadyImported } from '../errors/already-imported.ts';
import { preferenceChoices } from '../lib/preference-choices.ts';

/**
 * Takes a person of production under the id production gave (the importer, run by an operator): the
 * address, the name, the administrator flag, the day they joined and the preferences they set are
 * there when production has them. The sign-in link is not part of it: it is made when the person's
 * credential is.
 */
export const importPerson = defineCommand(peopleBase, {
  input: shape({
    personId: field.ref.own('person'),
    timeZone: field.timeZone().personal({ subject: 'personId' }),
    email: field
      .string({ format: 'email', maxLength: 254 })
      .optional()
      .personal({ subject: 'personId', normalize: 'email' }),
    displayName: field.string({ maxLength: 120 }).optional().personal({ subject: 'personId' }),
    isAdmin: field.boolean().optional(),
    joinedAt: field.instant().optional(),
    mapStyle: field.enum(preferenceChoices.mapStyle).optional(),
    level: field.enum(preferenceChoices.level).optional(),
    heat: field.enum(preferenceChoices.heat).optional(),
    color: field.enum(preferenceChoices.color).optional(),
    showOwnActivity: field.boolean().optional(),
  }),
  errors: [alreadyImported],
  execution: 'sync',
  principal: 'operator',
  *decide({ personId, ...fields }, ctx) {
    if (yield* ctx.load.people.person.exists({ id: personId })) {
      throw alreadyImported({ personId });
    }
    return [ctx.write.people.person.create({ id: personId, ...fields })];
  },
});
