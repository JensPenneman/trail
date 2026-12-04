import { defineEntity, type EntityType, field, shape } from '@keelwerk/core';
import { preferenceChoices } from '../lib/preference-choices.ts';

/**
 * A person: the id production gave, who they are, their time zone and their preferences. The person
 * is its own data subject, so erasing the id erases the row; the address, the name and the time zone
 * are sealed under that subject. The e-mail address and the name are absent only on a row of the
 * first stage's import; the import of the history sets them (a person without them has no profile
 * to show). A preference that was never set is absent (the reader names its default). Sign-in
 * (credentials, sessions) belongs to `module-auth`, whose subject is `authSubject`, never this id.
 */
const personDef = defineEntity({
  prefix: 'per',
  dataSubject: 'id',
  fields: {
    // The first field since the first stage: fields are numbered in order, new ones go after it.
    timeZone: field.timeZone().personal(),
    email: field
      .string({ format: 'email', maxLength: 254 })
      .optional()
      .personal({ normalize: 'email' }),
    displayName: field.string({ maxLength: 120 }).optional().personal(),
    isAdmin: field.boolean().optional(),
    /** The subject of the person's sign-in credential: module-auth's opaque subject, never the id. */
    authSubject: field.string({ maxLength: 64 }).optional(),
    /** When the person joined production Trail; absent for a person made here. */
    joinedAt: field.instant().optional(),
    mapStyle: field.enum(preferenceChoices.mapStyle).optional(),
    level: field.enum(preferenceChoices.level).optional(),
    heat: field.enum(preferenceChoices.heat).optional(),
    color: field.enum(preferenceChoices.color).optional(),
    showOwnActivity: field.boolean().optional(),
  },
  indexes: [
    { fields: ['email'], unique: true },
    { fields: ['authSubject'], unique: true },
  ],
  events: {
    // What a day is depends on the zone: whoever holds derived days per local day reacts to this.
    timeZoneChanged: shape({ at: field.instant() }),
  },
  evolve: { timeZoneChanged: (state) => state },
  // Rows come from the import command; a person changes only their own profile, through its command.
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface Person extends EntityType<typeof personDef> {}
export const person: Person = personDef;
