import { defineRule } from '@keelwerk/core';
import { rawTrips } from '../../actions/raw-trips.ts';
import { tracksBase } from '../../base.ts';

export const signedIn = defineRule(tracksBase, rawTrips, { effect: 'allow', principal: 'user' });
