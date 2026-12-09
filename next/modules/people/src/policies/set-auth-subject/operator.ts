import { defineRule } from '@keelwerk/core';
import { setAuthSubject } from '../../actions/set-auth-subject.ts';
import { peopleBase } from '../../base.ts';

export const operator = defineRule(peopleBase, setAuthSubject, {
  effect: 'allow',
  principal: 'operator',
});
