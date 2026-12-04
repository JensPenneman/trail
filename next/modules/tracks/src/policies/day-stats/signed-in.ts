import { defineRule } from '@keelwerk/core';
import { dayStats } from '../../actions/day-stats.ts';
import { tracksBase } from '../../base.ts';

export const signedIn = defineRule(tracksBase, dayStats, { effect: 'allow', principal: 'user' });
