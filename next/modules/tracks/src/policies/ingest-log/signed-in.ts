import { defineRule } from '@keelwerk/core';
import { ingestLog } from '../../actions/ingest-log.ts';
import { tracksBase } from '../../base.ts';

export const signedIn = defineRule(tracksBase, ingestLog, { effect: 'allow', principal: 'user' });
