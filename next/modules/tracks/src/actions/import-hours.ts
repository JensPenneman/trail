import { defineCommand, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracksBase } from '../base.ts';
import { alreadySeeded } from '../errors/already-seeded.ts';
import { importRecorded } from '../errors/import-recorded.ts';
import { randomRowId } from '../lib/random-row-id.ts';
import { refuseAfterImport } from '../lib/refuse-after-import.ts';

/**
 * Takes in hour rows of the seed, as a list of `{ hour, content }` in JSON (the content built by
 * `hourText`, mark 0), for one device and its person (run by an operator, before the shadow is
 * seeded). Each hour gets a row under a random id, as an upload makes one.
 */
export const importHours = defineCommand(tracksBase, {
  input: shape({
    personId: field.ref(people, 'person'),
    deviceId: field.ref(devices, 'device'),
    hours: field.text({ maxLength: 16_777_216 }).personal({ subject: 'personId' }),
  }),
  errors: [alreadySeeded, importRecorded],
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    yield* refuseAfterImport(ctx);
    const { personId, deviceId } = input;
    const events = [];
    for (const { hour, content } of JSON.parse(input.hours) as {
      hour: string;
      content: string;
    }[]) {
      events.push(
        ctx.write.tracks.trackHour.create({
          id: yield* randomRowId<'tracks.trackHour'>(ctx),
          personId,
          deviceId: deviceId as Id<'devices.device'>,
          hour,
          content,
        }),
      );
    }
    return events;
  },
});
