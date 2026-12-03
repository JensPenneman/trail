import { defineCommand, field, shape } from '@keelwerk/core';
import { peopleBase } from '../base.ts';

/** Sets the time zone of a person production changed (called by the directory sync, as the operator); a person that is gone is left alone. */
export const updatePerson = defineCommand(peopleBase, {
  input: shape({
    personId: field.ref.own('person'),
    timeZone: field.timeZone().personal({ subject: 'personId' }),
  }),
  execution: 'sync',
  principal: 'operator',
  internal: true,
  *decide(input, ctx) {
    const person = yield* ctx.load.people.person.byId(input.personId);
    return person === undefined
      ? []
      : [ctx.write.people.person.update(person, { timeZone: input.timeZone })];
  },
});
