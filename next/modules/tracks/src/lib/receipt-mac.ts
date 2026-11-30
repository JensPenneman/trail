import { hmacSha256 } from '@keelwerk/core/crypto';
import { signedText } from './signed-text.ts';

/** The MAC of a receipt: it covers the MAC of the message it answers, so it fits that attempt only. */
export function receiptMac(
  key: Uint8Array,
  messageMac: string,
  outboxId: string,
  outcome: string,
  code: string,
  answerSha256: string,
): string {
  return hmacSha256(
    key,
    signedText('trail-mirror-receipt-v1', [messageMac, outboxId, outcome, code, answerSha256]),
  );
}
