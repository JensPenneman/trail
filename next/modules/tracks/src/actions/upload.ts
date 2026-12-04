import { defineCommand, field, shape } from '@keelwerk/core';
import { tracksBase } from '../base.ts';
import { uploadRefused } from '../errors/upload-refused.ts';
import { ingestUpload } from '../lib/ingest-upload.ts';

/** The longest name of a caller's program the log keeps. */
const mostUserAgent = 255;

/**
 * Takes in one upload of Overland for the device whose token has this SHA-256 (the route hashes
 * the token; no token is ever an input) and answers with the text the phone gets. Called by the
 * phone's route over the transport `web`: the app's rule keeps it from the general endpoints.
 * The answer is given only once the rows are written. A hash that belongs to no device, a device
 * of another app and a body that is no upload are refused and nothing is written.
 */
export const upload = defineCommand(tracksBase, {
  input: shape({
    tokenHash: field.string({ minLength: 64, maxLength: 64 }),
    payload: field.text({ maxLength: 6_291_456 }).personal(),
    /** How long the route took to get here, for the log. */
    durationMs: field.integer({ min: 0 }),
  }),
  output: shape({ answer: field.string() }),
  errors: [uploadRefused],
  auth: { public: true },
  execution: 'sync',
  *decide(input, ctx) {
    const device = yield* ctx.load.devices.device.one({ where: { tokenHash: input.tokenHash } });
    if (device === undefined) throw uploadRefused({ reason: 'device_unknown' });
    const { answer, events, effects } = yield* ingestUpload(ctx, {
      personId: device.personId,
      deviceId: device.id,
      payload: input.payload,
      receivedAt: ctx.clock.now(),
      request: {
        durationMs: input.durationMs,
        userAgent: ctx.request.userAgent?.slice(0, mostUserAgent),
      },
    });
    return { events, effects, result: { answer } };
  },
});
