import { defineRule } from '@keelwerk/core';
import { updatePerson } from '../../actions/update-person.ts';
import { peopleBase } from '../../base.ts';

export const operator = defineRule(peopleBase, updatePerson, {
  effect: 'allow',
  principal: 'operator',
});
