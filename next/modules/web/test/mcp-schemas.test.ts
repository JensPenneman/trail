import {
  getCurrentLocationInputSchema,
  getCurrentLocationOutputSchema,
  getTimelineInputSchema,
  getTimelineOutputSchema,
  getVisitsInputSchema,
  getVisitsOutputSchema,
  listDevicesInputSchema,
  listDevicesOutputSchema,
} from '@trail/contracts/mcp';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { mcpSchemas } from '../src/mcp/schemas.ts';

/*
 * Every copy of a contract schema in the web module is the contract's: the same JSON Schema, which is
 * what a client receives as the tool's inputSchema and outputSchema.
 */
const pairs = [
  ['listDevices', 'input', listDevicesInputSchema],
  ['listDevices', 'output', listDevicesOutputSchema],
  ['getCurrentLocation', 'input', getCurrentLocationInputSchema],
  ['getCurrentLocation', 'output', getCurrentLocationOutputSchema],
  ['getVisits', 'input', getVisitsInputSchema],
  ['getVisits', 'output', getVisitsOutputSchema],
  ['getTimeline', 'input', getTimelineInputSchema],
  ['getTimeline', 'output', getTimelineOutputSchema],
] as const;

describe('the copies of the contract schemas', () => {
  for (const [tool, side, contract] of pairs) {
    test(`${tool} ${side} is the contract's JSON Schema`, () => {
      const copy = mcpSchemas[tool][side];
      expect(z.toJSONSchema(copy)).toEqual(z.toJSONSchema(contract));
    });
  }
});
