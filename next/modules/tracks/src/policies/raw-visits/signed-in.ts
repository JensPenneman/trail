import { defineRule } from '@keelwerk/core';
import { rawVisits } from '../../actions/raw-visits.ts';
import { tracksBase } from '../../base.ts';

export const signedIn = defineRule(tracksBase, rawVisits, { effect: 'allow', principal: 'user' });
