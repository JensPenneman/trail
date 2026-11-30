import { createHash, createHmac } from 'node:crypto';

// An independent reading of the wire format (sheet m3-mirror-wire-format), written for the tests:
// its MACs are first held against the vectors production's own code made.
function macOf(key: string, label: string, items: readonly (string | null)[]): string {
  const hmac = createHmac('sha256', Buffer.from(key, 'base64'));
  for (const item of [label, ...items]) {
    if (item === null) {
      hmac.update(Uint8Array.of(0));
    } else {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(Buffer.byteLength(item));
      hmac.update(Uint8Array.of(1)).update(length).update(item);
    }
  }
  return hmac.digest('hex');
}

/** The members of a message as production sends them: texts, null for absent, the log id as a number. */
export interface Wire {
  readonly keyId: string;
  readonly sentAt: string;
  readonly outboxId: string;
  readonly kind: string;
  readonly personId: string;
  readonly deviceId: string | null;
  readonly protocol: string | null;
  readonly payload: string | null;
  readonly receivedAt: string | null;
  readonly productionLogId: number | null;
  readonly answerSha256: string | null;
  readonly rangeFrom: string | null;
  readonly rangeTo: string | null;
}

/** The MAC of a message under a base64 key. */
export function messageMacOf(key: string, wire: Wire): string {
  const payloadDigest =
    wire.payload === null ? null : createHash('sha256').update(wire.payload).digest('hex');
  return macOf(key, 'trail-mirror-v1', [
    '1',
    wire.keyId,
    wire.sentAt,
    wire.outboxId,
    wire.kind,
    wire.personId,
    wire.deviceId,
    wire.protocol,
    payloadDigest,
    wire.receivedAt,
    wire.productionLogId === null ? null : String(wire.productionLogId),
    wire.answerSha256,
    wire.rangeFrom,
    wire.rangeTo,
  ]);
}

/** The body production posts for a message: the 15 members in the order of the wire format. */
export function bodyOf(key: string, wire: Wire): string {
  return JSON.stringify({ v: 1, ...wire, mac: messageMacOf(key, wire) });
}

/** The MAC of the receipt that answers a message. */
export function receiptMacOf(
  key: string,
  messageMac: string,
  outboxId: string,
  receipt: { readonly outcome: string; readonly code: string; readonly answerSha256: string },
): string {
  return macOf(key, 'trail-mirror-receipt-v1', [
    messageMac,
    outboxId,
    receipt.outcome,
    receipt.code,
    receipt.answerSha256,
  ]);
}
