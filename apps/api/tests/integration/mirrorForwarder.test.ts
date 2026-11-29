import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { mirrorState } from "../../src/db/schema/mirror";
import { type FakePeer, macOf, receiptFor, startPeer } from "../support/fakePeer";
import { type Harness, key, startHarness } from "../support/mirrorHarness";
import { resetDatabase } from "../support/resetDatabase";

let peer: FakePeer;
let h: Harness;

beforeAll(resetDatabase);
afterEach(async () => {
  await h.close();
  await peer.close();
});

/** A peer that answers every message with the given text and status. */
async function start(answer: (id: string) => { status?: number; text: string }) {
  peer = await startPeer((message, res) => {
    const { status = 200, text } = answer(String(message.body["outboxId"]));
    res.writeHead(status, { "content-type": "application/json" }).end(text);
  });
  h = await startHarness(peer.port);
  await h.setSwitch(true);
}

const ids = (messages: FakePeer["received"]) => messages.map((m) => m.body["outboxId"]);

describe("the forwarder: delivery", () => {
  it("sends oldest first, one request at a time, signed, and marks only verified receipts", async () => {
    await start((id) => ({ text: receiptFor(key, id) }));
    const queued = [
      await h.queue(),
      await h.queue({ kind: "delete_device", payload: null, payloadBytes: 0 }),
      await h.queue(),
    ];
    await h.forwarder.drain();
    expect(ids(peer.received)).toEqual(queued);
    const [first, second] = peer.received;
    expect(first?.path).toBe("/_mirror/v1/apply");
    expect(first?.body).toMatchObject({
      v: 1,
      keyId: "k1",
      kind: "ingest",
      protocol: "overland",
      payload: '{"locations":[]}',
    });
    expect(first?.body).not.toHaveProperty("commandId");
    // The MAC, recomputed here from the design's encoding.
    const b = first?.body as Record<string, string | number | null>;
    expect(b["mac"]).toBe(
      macOf(key, "trail-mirror-v1", [
        "1",
        "k1",
        String(b["sentAt"]),
        String(b["outboxId"]),
        "ingest",
        String(b["personId"]),
        String(b["deviceId"]),
        "overland",
        createHash("sha256").update('{"locations":[]}').digest("hex"),
        String(b["receivedAt"]),
        "1",
        "00".repeat(32),
        null,
        null,
      ]),
    );
    expect(second?.body["payload"]).toBeNull();
    // One connection per request: none is kept, none shared.
    expect(peer.connections).toBe(3);
    for (const row of await h.rows()) {
      expect(row).toMatchObject({
        payload: null,
        payloadBytes: 0,
        peerOutcome: "applied",
        lastError: null,
      });
      expect(row.deliveredAt).toEqual(h.clock.now);
    }
  });

  it("reads one row at a time (bounded memory)", async () => {
    await start((id) => ({ text: receiptFor(key, id) }));
    for (let i = 0; i < 4; i += 1) await h.queue();
    const texts: string[] = [];
    const original = pg.Client.prototype.query;
    pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
      const first = args[0];
      texts.push(typeof first === "string" ? first : ((first as { text?: string })?.text ?? ""));
      return (original as (...a: unknown[]) => unknown).apply(this, args);
    } as typeof original;
    try {
      await h.forwarder.drain();
    } finally {
      pg.Client.prototype.query = original;
    }
    const reads = texts.filter((t) => /select .* from "mirror_outbox"/i.test(t));
    // Per send the head without its payload, then that one row; and the head that ends the pass.
    expect(reads.length).toBe(9);
    for (const read of reads) expect(read).toMatch(/limit \$\d/i);
  });
});

describe("the forwarder: what is not an answer", () => {
  const id = randomUUID();
  const digest = "ab".repeat(32);
  it.each([
    ["an empty 200", () => ({ text: "" })],
    ["HTML", () => ({ text: "<html>proxy</html>" })],
    ["a receipt for another outbox id", () => ({ text: receiptFor(key, id) })],
    ["a receipt under another key", () => ({ text: receiptFor(Buffer.alloc(32, 1), "x") })],
    [
      "a receipt with a forged MAC",
      () => ({
        text: JSON.stringify({
          outcome: "applied",
          code: "ok",
          answerSha256: digest,
          mac: "00".repeat(32),
        }),
      }),
    ],
  ])("marks nothing delivered for %s and backs the row off", async (_name, answer) => {
    await start(answer);
    await h.queue();
    await h.forwarder.drain();
    const [row] = await h.rows();
    expect(row).toMatchObject({
      deliveredAt: null,
      setAsideAt: null,
      attempts: 1,
      refusals: 0,
      lastError: "unverified",
    });
    expect(row?.payload).not.toBeNull();
    expect(peer.received).toHaveLength(1);
  });

  it("does not take a deferred answer for delivery, and never sets the row aside for it", async () => {
    await start((i) => ({ text: receiptFor(key, i, "deferred", "not_seeded") }));
    await h.queue();
    for (let attempt = 1; attempt <= 12; attempt += 1) {
      await h.forwarder.drain();
      const [row] = await h.rows();
      expect(row).toMatchObject({
        deliveredAt: null,
        setAsideAt: null,
        attempts: attempt,
        lastError: "deferred",
      });
      h.clock.now = new Date((row?.nextAttemptAt ?? h.clock.now).getTime());
    }
  });
});

describe("the forwarder: backoff, head of line, refusals", () => {
  it("backs off from 1 s, doubling, to 5 min, and sends nothing before the time is due (strict first-in first-out)", async () => {
    await start(() => ({ status: 503, text: "" }));
    await h.queue();
    await h.queue();
    const delays: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      await h.forwarder.drain();
      const [head] = await h.rows();
      delays.push((head?.nextAttemptAt?.getTime() ?? 0) - h.clock.now.getTime());
      // Not due yet: another pass sends nothing, and the second row stays behind the first.
      const sent = peer.received.length;
      await h.forwarder.drain();
      expect(peer.received.length).toBe(sent);
      h.clock.now = head?.nextAttemptAt ?? h.clock.now;
    }
    expect(delays).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256, 300, 300, 300].map((s) => s * 1000));
    expect(new Set(ids(peer.received)).size).toBe(1);
  });

  it("counts verified refusals and sets an upload aside at the tenth, for good", async () => {
    await start((i) => ({ text: receiptFor(key, i, "refused", "invalid") }));
    const upload = await h.queue();
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      await h.forwarder.drain();
      const [row] = await h.rows();
      expect(row?.refusals).toBe(attempt);
      h.clock.now = row?.nextAttemptAt ?? h.clock.now;
    }
    const [row] = await h.rows();
    expect(row).toMatchObject({ id: upload, payload: null, payloadBytes: 0, deliveredAt: null });
    expect(row?.setAsideAt).not.toBeNull();
    const sent = peer.received.length;
    h.clock.now = new Date(h.clock.now.getTime() + 3_600_000);
    await h.forwarder.drain();
    expect(peer.received.length).toBe(sent);
    expect(await h.events()).toEqual([
      { event: "failing", count: 1 },
      { event: "set_aside", count: 1 },
    ]);
  });

  it("never sets a delete or an erasure aside", async () => {
    await start((i) => ({ text: receiptFor(key, i, "refused", "invalid") }));
    for (const kind of ["delete_range", "delete_device", "erase_person"] as const) {
      await h.queue({ kind, payload: null, payloadBytes: 0 });
    }
    for (let pass = 0; pass < 15; pass += 1) {
      await h.forwarder.drain();
      for (const row of await h.rows())
        h.clock.now = new Date(Math.max(h.clock.now.getTime(), row.nextAttemptAt?.getTime() ?? 0));
    }
    for (const row of await h.rows()) expect(row.setAsideAt).toBeNull();
  });
});

describe("the forwarder: the switch", () => {
  it("stops sending before the next send once it is off, and sends again when it is on", async () => {
    let flip = true;
    peer = await startPeer(async (message, res) => {
      // The switch goes off while this request is being answered (once).
      if (flip) await h.setSwitch(false);
      flip = false;
      res.writeHead(200).end(receiptFor(key, String(message.body["outboxId"])));
    });
    h = await startHarness(peer.port);
    await h.setSwitch(true);
    for (let i = 0; i < 3; i += 1) await h.queue();
    await h.forwarder.drain();
    expect(peer.received).toHaveLength(1);
    expect((await h.rows()).map((r) => r.deliveredAt !== null)).toEqual([true, false, false]);
    await h.setSwitch(true);
    await h.forwarder.drain();
    expect(peer.received).toHaveLength(3);
  });

  it("sends nothing at all when the switch is off", async () => {
    await start((i) => ({ text: receiptFor(key, i) }));
    await h.queue();
    await h.db.update(mirrorState).set({ enabled: false }).where(eq(mirrorState.id, 1));
    await h.forwarder.drain();
    expect(peer.received).toHaveLength(0);
  });
});

describe("the forwarder: logs and the gap log carry counts only (R3)", () => {
  it("logs one line per transition, never a payload, a reply or the key", async () => {
    const canary = "CANARY-51.123456-lat";
    let failing = true;
    await start((i) =>
      failing ? { status: 500, text: `body ${canary}` } : { text: receiptFor(key, i) },
    );
    await h.queue({ payload: JSON.stringify({ locations: [canary] }), payloadBytes: 40 });
    await h.queue();
    for (let i = 0; i < 3; i += 1) {
      await h.forwarder.drain();
      h.clock.now = new Date(h.clock.now.getTime() + 600_000);
    }
    failing = false;
    await h.forwarder.drain();
    const mirrorLines = h.lines.filter((l) => /mirror/.test(l));
    expect(mirrorLines.filter((l) => l.includes("mirror failing"))).toHaveLength(1);
    expect(mirrorLines.filter((l) => l.includes("mirror recovered"))).toHaveLength(1);
    expect(await h.events()).toEqual([
      { event: "failing", count: 1 },
      { event: "recovered", count: 2 },
    ]);
    for (const line of h.lines) {
      expect(line).not.toContain(canary);
      expect(line).not.toContain(key.toString("base64"));
    }
  });
});
