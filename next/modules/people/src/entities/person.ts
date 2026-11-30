import { defineEntity, type EntityType, field } from '@keelwerk/core';

/**
 * A person of the first stage: the id production gave and the time zone. The person is its own data
 * subject, so erasing the id erases the row; the time zone is sealed under that subject. Identity
 * (e-mail, name, passkeys) joins with the surfaces that need it.
 */
const personDef = defineEntity({
  prefix: 'per',
  dataSubject: 'id',
  fields: {
    timeZone: field.timeZone().personal(),
  },
  // Rows come only from the import command.
  generated: { get: false, query: false, changes: false, queryChanges: false, set: false },
});

export interface Person extends EntityType<typeof personDef> {}
export const person: Person = personDef;
