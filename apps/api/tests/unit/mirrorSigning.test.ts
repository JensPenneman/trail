import { createHash, createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { type MirrorFields, signedMessage, verifiedReceipt } from "../../src/mirror/signing";

const key = randomBytes(32);

/** The encoding of the wire format sheet, written out again here: a member is 0 (absent) or 1, a 4-byte length and its bytes. */
const macOf = (label: string, members: (string | null)[]): string => {
  const hmac = createHmac("sha256", key);
  for (const member of [label, ...members]) {
    if (member === null) {
      hmac.update(Buffer.from([0]));
      continue;
    }
    const bytes = Buffer.from(member, "utf8");
    hmac.update(
      Buffer.from(
        [1, bytes.length >>> 24, bytes.length >>> 16, bytes.length >>> 8, bytes.length].map(
          (b) => b & 255,
        ),
      ),
    );
    hmac.update(bytes);
  }
  return hmac.digest("hex");
};

const fields: MirrorFields = {
  keyId: "k1",
  sentAt: "2026-12-01T10:00:00.000Z",
  outboxId: "0192f0a0-0000-7000-8000-000000000001",
  kind: "ingest",
  personId: "0192f0a0-0000-7000-8000-0000000000aa",
  deviceId: "0192f0a0-0000-7000-8000-0000000000bb",
  protocol: "overland",
  payload: '{"locations":[]}',
  receivedAt: "2026-12-01T09:59:59.000Z",
  productionLogId: 42,
  answerSha256: createHash("sha256").update('{"result":"ok"}').digest("hex"),
  rangeFrom: null,
  rangeTo: null,
};

const macOfMessage = (over: Partial<MirrorFields> = {}, signingKey = key) =>
  signedMessage(signingKey, { ...fields, ...over }).mac;

describe("the signed message", () => {
  it("carries the members in order and a MAC over them with the payload as its SHA-256", () => {
    const { body: text, mac } = signedMessage(key, fields);
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual([
      "v",
      "keyId",
      "sentAt",
      "outboxId",
      "kind",
      "personId",
      "deviceId",
      "protocol",
      "payload",
      "receivedAt",
      "productionLogId",
      "answerSha256",
      "rangeFrom",
      "rangeTo",
      "mac",
    ]);
    expect(body["payload"]).toBe(fields.payload);
    expect(body["mac"]).toBe(mac);
    expect(mac).toBe(
      macOf("trail-mirror-v1", [
        "1",
        "k1",
        fields.sentAt,
        fields.outboxId,
        "ingest",
        fields.personId,
        fields.deviceId,
        "overland",
        createHash("sha256")
          .update(fields.payload ?? "")
          .digest("hex"),
        fields.receivedAt,
        "42",
        fields.answerSha256,
        null,
        null,
      ]),
    );
  });

  it("changes with every member, the payload included", () => {
    const macs = new Set<string>([macOfMessage()]);
    const changes: Partial<MirrorFields>[] = [
      { keyId: "k2" },
      { sentAt: "2026-12-01T10:00:00.001Z" },
      { outboxId: "other" },
      { kind: "delete_range" },
      { personId: "other" },
      { deviceId: null },
      { protocol: null },
      { payload: '{"locations":[1]}' },
      { receivedAt: null },
      { productionLogId: 43 },
      { answerSha256: "00" },
      { rangeFrom: "x" },
      { rangeTo: "x" },
    ];
    for (const change of changes) macs.add(macOfMessage(change));
    expect(macs.size).toBe(changes.length + 1);
    expect(macOfMessage({}, randomBytes(32))).not.toBe(macOfMessage());
  });

  it("tells an absent member from an empty one, and splits members unambiguously (R9 h)", () => {
    const pairs: [Partial<MirrorFields>, Partial<MirrorFields>][] = [
      [{ deviceId: null }, { deviceId: "" }],
      [{ protocol: null }, { protocol: "" }],
      [{ payload: null }, { payload: "" }],
      [{ receivedAt: null }, { receivedAt: "" }],
      [{ answerSha256: null }, { answerSha256: "" }],
      [{ rangeFrom: null }, { rangeFrom: "" }],
      [{ rangeTo: null }, { rangeTo: "" }],
      // A boundary moved between two neighbours must not give the same text.
      [
        { kind: "ab", personId: "c" },
        { kind: "a", personId: "bc" },
      ],
      [
        { rangeFrom: "x", rangeTo: null },
        { rangeFrom: null, rangeTo: "x" },
      ],
    ];
    for (const [a, b] of pairs) expect(macOfMessage(a)).not.toBe(macOfMessage(b));
  });
});

describe("the receipt", () => {
  const id = fields.outboxId;
  const digest = "ab".repeat(32);
  const messageMac = macOfMessage();
  const receipt = (
    over: Record<string, unknown> = {},
    signed: (string | null)[] = [messageMac, id, "applied", "ok", digest],
  ) =>
    JSON.stringify({
      outcome: "applied",
      code: "ok",
      answerSha256: digest,
      mac: macOf("trail-mirror-receipt-v1", signed),
      ...over,
    });
  const verify = (text: string, outboxId = id, answered = messageMac, withKey = key) =>
    verifiedReceipt(withKey, outboxId, answered, text);

  it("is accepted when its MAC covers the message's MAC, this outbox id, outcome, code and digest", () => {
    expect(verify(receipt())).toEqual({ outcome: "applied", answerSha256: digest });
    expect(
      verify(receipt({ outcome: "refused" }, [messageMac, id, "refused", "ok", digest]))?.outcome,
    ).toBe("refused");
  });

  it("is tied to its attempt: a receipt of another attempt for the same row is refused (R9 g)", () => {
    const otherAttempt = macOfMessage({ sentAt: "2026-12-01T10:00:01.000Z" });
    expect(otherAttempt).not.toBe(messageMac);
    expect(verify(receipt(), id, otherAttempt)).toBeNull();
    expect(verify(receipt({}, [otherAttempt, id, "applied", "ok", digest]))).toBeNull();
  });

  it.each([
    ["another outbox id", () => verify(receipt(), "other")],
    ["a changed outcome", () => verify(receipt({ outcome: "duplicate" }))],
    ["a changed code", () => verify(receipt({ code: "x" }))],
    ["a changed digest", () => verify(receipt({ answerSha256: "cd".repeat(32) }))],
    ["another key", () => verify(receipt(), id, messageMac, randomBytes(32))],
    [
      "a missing MAC",
      () => verify(JSON.stringify({ outcome: "applied", code: "ok", answerSha256: digest })),
    ],
    ["a short MAC", () => verify(receipt({ mac: "00" }))],
    [
      "a MAC in capitals",
      () =>
        verify(
          receipt({
            mac: macOf("trail-mirror-receipt-v1", [
              messageMac,
              id,
              "applied",
              "ok",
              digest,
            ]).toUpperCase(),
          }),
        ),
    ],
    [
      "an unknown outcome",
      () => verify(receipt({ outcome: "maybe" }, [messageMac, id, "maybe", "ok", digest])),
    ],
    ["text that is not JSON", () => verify("<html>")],
    ["JSON that is not an object", () => verify("null")],
  ])("is refused for %s", (_name, check) => {
    expect(check()).toBeNull();
  });

  it.each([
    ["64 multibyte characters", "é".repeat(32)],
    ["64 characters of 3 bytes", "€".repeat(64)],
    ["a number", 7],
    ["an object", {}],
    ["an array", ["00"]],
    ["null", null],
    ["an empty string", ""],
    ["a very long string", "0".repeat(1_000_000)],
  ])("a malformed MAC (%s) is a bad receipt and never throws (R9 h)", (_name, mac) => {
    expect(() => verify(receipt({ mac }))).not.toThrow();
    expect(verify(receipt({ mac }))).toBeNull();
  });
});
