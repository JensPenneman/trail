import { defineQuery, field, shape } from '@keelwerk/core';
import { timingSafeEqual } from '@keelwerk/core/crypto';
import { tracksBase } from '../base.ts';

/**
 * Whether the key this backend holds for the mirror is the one given (base64 text, as production's
 * mirror has it): the setup step asks it to refuse a changed key, which it cannot read back (run by
 * an operator). The key itself never leaves.
 */
export const mirrorKeyIs = defineQuery(tracksBase, {
  input: shape({ key: field.string({ minLength: 1, maxLength: 64 }) }),
  output: shape({ same: field.boolean() }),
  principal: 'operator',
  *read(input, ctx) {
    const held = Buffer.from(yield* ctx.secrets.reveal(ctx.config.mirrorKey, 'setup key check'));
    const given = Buffer.from(input.key);
    const same = held.length === given.length && timingSafeEqual(held, given);
    return { same };
  },
});
