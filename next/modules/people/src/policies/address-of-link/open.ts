import { defineRule } from '@keelwerk/core';
import { addressOfLink } from '../../actions/address-of-link.ts';
import { peopleBase } from '../../base.ts';

export const open = defineRule(peopleBase, addressOfLink, { effect: 'allow', public: true });
