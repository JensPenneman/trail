import { defineCommand, field, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracksBase } from '../base.ts';
import { uploadRefused } from '../errors/upload-refused.ts';
import { ingestUpload } from '../lib/ingest-upload.ts';

const sealed = { subject: 'personId' } as const;

/**
 * Takes in one upload of Overland for a device of a person and answers with the text the phone
 * gets (run by an operator). It is the way into `ingestUpload` until the upload route has its own
 * action.
 */
export const ingest = defineCommand(tracksBase, {
  input: shape({
    personId: field.ref(people, 'person'),
    deviceId: field.ref(devices, 'device'),
    payload: field.text({ minLength: 1, maxLength: 6_291_456 }).personal(sealed),
    receivedAt: field.instant().personal(sealed),
  }),
  output: shape({ answer: field.string() }),
  errors: [uploadRefused],
  execution: 'sync',
  principal: 'operator',
  *decide(input, ctx) {
    const { answer, events, effects } = yield* ingestUpload(ctx, input);
    return { events, effects, result: { answer } };
  },
});
