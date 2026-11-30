import { defineRule } from '@keelwerk/core';
import { importPerson } from '../../actions/import-person.ts';
import { peopleBase } from '../../base.ts';

export const operator = defineRule(peopleBase, importPerson, {
  effect: 'allow',
  principal: 'operator',
});
