import { defineCommand, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracksBase } from '../base.ts';
import { importRecorded } from '../errors/import-recorded.ts';
import { randomRowId } from '../lib/random-row-id.ts';
import { refuseAfterImport } from '../lib/refuse-after-import.ts';

/**
 * Takes in hour rows of the seed, as a list of `{ hour, content, positions }` in JSON (the content built by
 * `hourText`, and the number of positions in it), for one device and its person (run by an operator, before the import is
 * recorded). Each hour gets a row under a random id, as an upload makes one.
 */
export const importHours = defineCommand(tracksBase, {
  input: shape({
    personId: field.ref(people, 'person'),
    deviceId: field.ref(devices, 'device'),
    hours: field.text({ maxLength: 16_777_216 }).personal({ subject: 'personId' }),
  }),
  errors: [importRecorded],
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    yield* refuseAfterImport(ctx);
    const { personId, deviceId } = input;
    const events = [];
    for (const { hour, content, positions } of JSON.parse(input.hours) as {
      hour: string;
      content: string;
      positions?: number;
    }[]) {
      events.push(
        ctx.write.tracks.trackHour.create({
          id: yield* randomRowId<'tracks.trackHour'>(ctx),
          personId,
          deviceId: deviceId as Id<'devices.device'>,
          hour,
          content,
          ...(positions === undefined ? {} : { positions }),
        }),
      );
    }
    return events;
  },
});
