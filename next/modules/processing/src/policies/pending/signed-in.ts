import { defineRule } from '@keelwerk/core';
import { pending } from '../../actions/pending.ts';
import { processingBase } from '../../base.ts';

export const signedIn = defineRule(processingBase, pending, { effect: 'allow', principal: 'user' });
