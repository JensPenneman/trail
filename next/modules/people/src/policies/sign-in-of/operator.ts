import { defineRule } from '@keelwerk/core';
import { signInOf } from '../../actions/sign-in-of.ts';
import { peopleBase } from '../../base.ts';

export const operator = defineRule(peopleBase, signInOf, {
  effect: 'allow',
  principal: 'operator',
});
