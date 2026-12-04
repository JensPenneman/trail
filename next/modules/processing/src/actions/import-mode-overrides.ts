import { defineCommand, field, type Id, shape } from '@keelwerk/core';
import { people } from '@trail-next/module-people';
import { processingBase } from '../base.ts';
import type { chosenModes } from '../lib/chosen-modes.ts';
import { monthOf } from '../lib/month-of.ts';
import { randomRowId } from '../lib/random-row-id.ts';

interface Line {
  readonly deviceId: string;
  readonly kind: 'segment' | 'toggle';
  readonly fromAt: string;
  readonly toAt: string | null;
  readonly mode: (typeof chosenModes)[number];
  readonly source: 'ui' | 'api' | 'mcp';
  readonly createdAt: string;
  readonly revokedAt: string | null;
}

/**
 * Takes in the mode corrections of one person from the seed, as a list in JSON of lines
 * `{ deviceId, kind, fromAt, toAt, mode, source, createdAt, revokedAt }` (run by an operator),
 * revoked ones included: they stay as a record. The count of rows is the check against the export
 * (`processing.status`). Each correction gets a new row id.
 */
export const importModeOverrides = defineCommand(processingBase, {
  input: shape({
    personId: field.ref(people, 'person'),
    rows: field.text({ maxLength: 16_777_216 }).personal({ subject: 'personId' }),
  }),
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    const events = [];
    for (const line of JSON.parse(input.rows) as Line[]) {
      const from = Temporal.Instant.from(line.fromAt);
      events.push(
        ctx.write.processing.modeOverride.create({
          id: yield* randomRowId<'processing.modeOverride'>(ctx),
          personId: input.personId,
          deviceId: line.deviceId as Id<'devices.device'>,
          month: monthOf(from.epochMilliseconds / 1000),
          kind: line.kind,
          fromAt: from,
          ...(line.toAt === null ? {} : { toAt: Temporal.Instant.from(line.toAt) }),
          mode: line.mode,
          source: line.source,
          madeAt: Temporal.Instant.from(line.createdAt),
          ...(line.revokedAt === null ? {} : { revokedAt: Temporal.Instant.from(line.revokedAt) }),
        }),
      );
    }
    return events;
  },
});
