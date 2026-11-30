import { type Draft, defineCommand, type EffectDraft, errors, field, shape } from '@keelwerk/core';
import { timingSafeEqual } from '@keelwerk/core/crypto';
import { people } from '@trail-next/module-people';
import { tracksBase } from '../base.ts';
import { mirrorUnauthentic } from '../errors/mirror-unauthentic.ts';
import { hasMembersOfKind } from '../lib/has-members-of-kind.ts';
import { ingestUpload } from '../lib/ingest-upload.ts';
import { messageMac } from '../lib/message-mac.ts';
import { messageMembersOf } from '../lib/message-members-of.ts';
import { mirrorKinds } from '../lib/mirror-kinds.ts';
import { mirrorOutcomes } from '../lib/mirror-outcomes.ts';
import { receiptMac } from '../lib/receipt-mac.ts';
import { seedStateId } from '../lib/seed-state-id.ts';

const keyBytes = 32;
const toleranceMs = 5 * 60 * 1000;
const sealed = { subject: 'personId' } as const;

/**
 * Takes in one change that production's mirror sends and answers with a signed receipt. Nothing
 * is read or written before the message is authentic (steps 1 to 3); a message that is not gets
 * an error and no receipt, so production sends it again. The route and the invoke endpoint meet
 * the same check. Uploads of Overland are taken in; the three deletion kinds are not built yet, so
 * an authentic message of one in a seeded shadow is deferred as `not_built`.
 */
export const mirrorApply = defineCommand(tracksBase, {
  input: shape({
    v: field.integer({ min: 1, max: 1 }),
    keyId: field.string({ minLength: 1, maxLength: 64 }),
    sentAt: field.instant(),
    outboxId: field.ref.own('mirrorDelivery'),
    kind: field.enum(mirrorKinds),
    personId: field.ref(people, 'person'),
    deviceId: field.string({ minLength: 1 }).optional(),
    protocol: field.enum(['overland']).optional(),
    payload: field.text({ minLength: 1, maxLength: 6_291_456 }).personal(sealed).optional(),
    receivedAt: field.instant().personal(sealed).optional(),
    productionLogId: field.integer({ wide: true }).optional(),
    answerSha256: field.string({ minLength: 1 }).optional(),
    rangeFrom: field.instant().personal(sealed).optional(),
    rangeTo: field.instant().personal(sealed).optional(),
    mac: field.string({ pattern: '^[0-9a-f]{64}$' }),
  }),
  output: shape({
    outcome: field.enum(mirrorOutcomes),
    code: field.string(),
    answerSha256: field.string(),
    mac: field.string(),
  }),
  errors: [mirrorUnauthentic],
  auth: { public: true },
  execution: 'sync',
  idempotency: { window: '1h' },
  *decide(input, ctx) {
    if (input.keyId !== ctx.config.mirrorKeyId) throw mirrorUnauthentic({ reason: 'unknown_key' });
    const key = Buffer.from(
      yield* ctx.secrets.reveal(ctx.config.mirrorKey, 'mirror message check'),
      'base64',
    );
    if (key.length !== keyBytes) throw errors.internal('The mirror key is not 32 bytes.');
    if (!timingSafeEqual(messageMac(key, messageMembersOf(input)), input.mac)) {
      throw mirrorUnauthentic({ reason: 'bad_mac' });
    }
    if (
      Math.abs(input.sentAt.epochMilliseconds - ctx.clock.now().epochMilliseconds) > toleranceMs
    ) {
      throw mirrorUnauthentic({ reason: 'stale' });
    }
    // The message is authentic: from here a receipt answers it, and only a change writes.
    const receipt = (
      outcome: (typeof mirrorOutcomes)[number],
      code: string,
      digest = '',
      events: readonly Draft[] = [],
      effects: readonly EffectDraft[] = [],
    ) => ({
      events,
      effects,
      result: {
        outcome,
        code,
        answerSha256: digest,
        mac: receiptMac(key, input.mac, input.outboxId, outcome, code, digest),
      },
    });
    if (!hasMembersOfKind(input)) return receipt('refused', 'members');
    const delivered = yield* ctx.load.tracks.mirrorDelivery.byId(input.outboxId);
    if (delivered !== undefined) {
      return receipt(
        delivered.outcome === 'seeded' ? 'seeded' : 'duplicate',
        delivered.code,
        delivered.answerSha256,
      );
    }
    if (!(yield* ctx.load.tracks.seedState.exists({ id: seedStateId }))) {
      return receipt('deferred', 'not_seeded');
    }
    const { deviceId, payload, receivedAt } = input;
    // Step 4 made sure an upload names its device, payload and time.
    if (
      input.kind !== 'ingest' ||
      deviceId === undefined ||
      payload === undefined ||
      receivedAt === undefined
    ) {
      return receipt('deferred', 'not_built');
    }
    const decided = yield* ingestUpload(ctx, { ...input, deviceId, payload, receivedAt });
    return receipt(
      decided.outcome,
      decided.code,
      decided.answerSha256,
      decided.events,
      decided.effects,
    );
  },
});
