import { z } from 'zod';
import { parseBody } from './parse-body.ts';

/** The most devices one request is answered for: the named ones, or all of the person's when none is named. */
const maxDevices = 50;

/** The device ids a request is answered for; more than the cap is the refusal a named list of that length gets. */
export const capDevices = (ids: readonly string[]): string[] =>
  parseBody(z.object({ deviceIds: z.array(z.string()).max(maxDevices) }), { deviceIds: ids })
    .deviceIds;
