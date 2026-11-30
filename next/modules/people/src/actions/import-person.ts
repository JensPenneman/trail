import { defineCommand, field, shape } from '@keelwerk/core';
import { peopleBase } from '../base.ts';
import { alreadyImported } from '../errors/already-imported.ts';

/** Takes a person of production under the id production gave (the importer, run by an operator). */
export const importPerson = defineCommand(peopleBase, {
  input: shape({
    personId: field.ref.own('person'),
    timeZone: field.timeZone().personal({ subject: 'personId' }),
  }),
  errors: [alreadyImported],
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    if (yield* ctx.load.people.person.exists({ id: input.personId })) {
      throw alreadyImported({ personId: input.personId });
    }
    return [ctx.write.people.person.create({ id: input.personId, timeZone: input.timeZone })];
  },
});
