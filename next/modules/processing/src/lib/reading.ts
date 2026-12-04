import type { ReadContext } from '@keelwerk/core';
import type { ProcessingBase } from '../base.ts';

/** What a reader needs of a context: both a query's and a command's context have it. */
export type Reading = Pick<ReadContext<ProcessingBase>, 'load' | 'all' | 'services' | 'clock'>;
