import { defineRule } from '@keelwerk/core';
import { addressOfSubject } from '../../actions/address-of-subject.ts';
import { peopleBase } from '../../base.ts';

export const open = defineRule(peopleBase, addressOfSubject, { effect: 'allow', public: true });
