import { defineRule } from '@keelwerk/core';
import { countsSince } from '../../actions/counts-since.ts';
import { tracksBase } from '../../base.ts';

export const signedIn = defineRule(tracksBase, countsSince, { effect: 'allow', principal: 'user' });
