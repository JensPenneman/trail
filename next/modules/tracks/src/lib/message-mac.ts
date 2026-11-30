import { hmacSha256, sha256 } from '@keelwerk/core/crypto';
import { signedText } from './signed-text.ts';

/** The members of a message that its MAC covers, in the text production sends (an absent one is null). */
export interface MessageMembers {
  readonly keyId: string;
  readonly sentAt: string;
  readonly outboxId: string;
  readonly kind: string;
  readonly personId: string;
  readonly deviceId: string | null;
  readonly protocol: string | null;
  readonly payload: string | null;
  readonly receivedAt: string | null;
  readonly productionLogId: string | null;
  readonly answerSha256: string | null;
  readonly rangeFrom: string | null;
  readonly rangeTo: string | null;
}

/** The MAC of a message: the label, then the members in order, the payload as its SHA-256. */
export function messageMac(key: Uint8Array, members: MessageMembers): string {
  const m = members;
  return hmacSha256(
    key,
    signedText('trail-mirror-v1', [
      '1',
      m.keyId,
      m.sentAt,
      m.outboxId,
      m.kind,
      m.personId,
      m.deviceId,
      m.protocol,
      m.payload === null ? null : sha256(m.payload),
      m.receivedAt,
      m.productionLogId,
      m.answerSha256,
      m.rangeFrom,
      m.rangeTo,
    ]),
  );
}
