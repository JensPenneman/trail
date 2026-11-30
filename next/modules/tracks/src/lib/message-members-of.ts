import { instantCodec } from '@keelwerk/core/wire';
import type { MessageMembers } from './message-mac.ts';

/** The members a message's MAC covers, in the text production signed: ids as received, instants as `toISOString` prints them. */
export function messageMembersOf(input: {
  readonly keyId: string;
  readonly sentAt: Temporal.Instant;
  readonly outboxId: string;
  readonly kind: string;
  readonly personId: string;
  readonly deviceId?: string | undefined;
  readonly protocol?: string | undefined;
  readonly payload?: string | undefined;
  readonly receivedAt?: Temporal.Instant | undefined;
  readonly productionLogId?: bigint | undefined;
  readonly answerSha256?: string | undefined;
  readonly rangeFrom?: Temporal.Instant | undefined;
  readonly rangeTo?: Temporal.Instant | undefined;
}): MessageMembers {
  const instant = (value: Temporal.Instant | undefined) =>
    value === undefined ? null : instantCodec.toWire(value);
  return {
    keyId: input.keyId,
    sentAt: instantCodec.toWire(input.sentAt),
    outboxId: input.outboxId,
    kind: input.kind,
    personId: input.personId,
    deviceId: input.deviceId ?? null,
    protocol: input.protocol ?? null,
    payload: input.payload ?? null,
    receivedAt: instant(input.receivedAt),
    productionLogId: input.productionLogId?.toString() ?? null,
    answerSha256: input.answerSha256 ?? null,
    rangeFrom: instant(input.rangeFrom),
    rangeTo: instant(input.rangeTo),
  };
}
