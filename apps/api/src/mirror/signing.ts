import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/**
 * HMAC-SHA-256 over the label and the members. A member is one byte 0 when
 * absent, otherwise one byte 1, a 4-byte big-endian length and its UTF-8 bytes:
 * so an absent member and an empty one differ, and no two different lists
 * give the same signed text.
 */
function mac(key: Buffer, label: string, members: readonly (string | null)[]): string {
  const hmac = createHmac("sha256", key);
  for (const member of [label, ...members]) {
    if (member === null) {
      hmac.update(Buffer.from([0]));
      continue;
    }
    const bytes = Buffer.from(member, "utf8");
    const head = Buffer.alloc(5);
    head[0] = 1;
    head.writeUInt32BE(bytes.length, 1);
    hmac.update(head).update(bytes);
  }
  return hmac.digest("hex");
}

/** What the forwarder sends, read from one outbox row (no member is a command id or a credential). */
export interface MirrorFields {
  keyId: string;
  sentAt: string;
  outboxId: string;
  kind: string;
  personId: string;
  deviceId: string | null;
  protocol: string | null;
  payload: string | null;
  receivedAt: string | null;
  productionLogId: number | null;
  answerSha256: string | null;
  rangeFrom: string | null;
  rangeTo: string | null;
}

/**
 * The message body, signed at send time, and its MAC (which the receipt must
 * cover). The MAC covers every member but itself in this order, an absent
 * member as absent and the payload as its SHA-256, so a long payload is
 * hashed once and a swapped one is caught.
 */
export function signedMessage(key: Buffer, fields: MirrorFields): { body: string; mac: string } {
  const f = fields;
  const messageMac = mac(key, "trail-mirror-v1", [
    "1",
    f.keyId,
    f.sentAt,
    f.outboxId,
    f.kind,
    f.personId,
    f.deviceId,
    f.protocol,
    f.payload === null ? null : sha256(f.payload),
    f.receivedAt,
    f.productionLogId?.toString() ?? null,
    f.answerSha256,
    f.rangeFrom,
    f.rangeTo,
  ]);
  return { body: JSON.stringify({ v: 1, ...fields, mac: messageMac }), mac: messageMac };
}

const outcomes = ["applied", "duplicate", "seeded", "deferred", "refused"] as const;
type PeerOutcome = (typeof outcomes)[number];

export interface Receipt {
  outcome: PeerOutcome;
  answerSha256: string;
}

/**
 * The peer's answer when it is a receipt for this attempt: its MAC covers the
 * MAC of the message it answers and this outbox id. null for anything else,
 * a malformed MAC of any kind included; it never throws.
 */
export function verifiedReceipt(
  key: Buffer,
  outboxId: string,
  messageMac: string,
  text: string,
): Receipt | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null) return null;
  const { outcome, code, answerSha256, mac: given } = body as Record<string, unknown>;
  if (
    typeof given !== "string" ||
    typeof code !== "string" ||
    typeof answerSha256 !== "string" ||
    !outcomes.includes(outcome as PeerOutcome)
  ) {
    return null;
  }
  const expected = mac(key, "trail-mirror-receipt-v1", [
    messageMac,
    outboxId,
    outcome as string,
    code,
    answerSha256,
  ]);
  // Hex only, so 64 characters are 64 bytes: a multibyte MAC never reaches the byte comparison.
  return /^[0-9a-f]{64}$/.test(given) && timingSafeEqual(Buffer.from(given), Buffer.from(expected))
    ? { outcome: outcome as PeerOutcome, answerSha256 }
    : null;
}
