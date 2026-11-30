import pg from "pg";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { ExchangeError, postToPeer } from "../../src/mirror/postToPeer";
import { type FakePeer, lookupWithin, receiptFor, startPeer } from "../support/fakePeer";
import { type Harness, key, startHarness } from "../support/mirrorHarness";
import { resetDatabase } from "../support/resetDatabase";

/*
 * R9 b, f, g, h, j: the peer is never an address; a receipt needs a success status and
 * is tied to its attempt; a malformed MAC is a bad receipt; a backed-off row's payload
 * is not read. The clock is the test's own, the time limits are never waited for.
 */

let peer: FakePeer;
let h: Harness;

beforeAll(resetDatabase);
afterEach(async () => {
  await h.close();
  await peer.close();
});

async function start(
  reply: (id: string, call: number, mac: string) => { status?: number; text: string },
) {
  let call = 0;
  peer = await startPeer((message, res) => {
    call += 1;
    const { status = 200, text } = reply(
      String(message.body["outboxId"]),
      call,
      String(message.body["mac"]),
    );
    res.writeHead(status).end(text);
  });
  h = await startHarness(peer.port);
  await h.setSwitch(true);
}
const only = async () => (await h.rows())[0];

describe("the peer is a name (R9 b)", () => {
  it.each(["127.0.0.1", "2130706433", "0x7f000001", "[::1]"])(
    "gets no byte and no connection when it is given as the address %s",
    async (host) => {
      peer = await startPeer((_m, res) => res.end("{}"));
      h = await startHarness(peer.port);
      const lookup = lookupWithin("127.0.0.1", "127.0.0.1/8");
      const attempt = postToPeer({
        url: new URL(`http://${host}:${peer.port}/_mirror/v1/apply`),
        body: "{}",
        lookup,
        signal: AbortSignal.timeout(10_000),
      });
      await expect(attempt).rejects.toBeInstanceOf(ExchangeError);
      expect(peer.connections).toBe(0);
    },
  );
});

describe("a receipt (R9 f, g, h)", () => {
  it.each([500, 429, 302])(
    "counts only with a success status: a valid receipt under %s delivers nothing",
    async (status) => {
      await start((id) => ({ status, text: receiptFor(key, id) }));
      await h.queue();
      await h.forwarder.drain();
      expect(await only()).toMatchObject({ deliveredAt: null, attempts: 1, lastError: "http" });
    },
  );

  it("counts with a 200 and a valid MAC, and with another 2xx", async () => {
    await start((id) => ({ status: 202, text: receiptFor(key, id) }));
    await h.queue();
    await h.forwarder.drain();
    expect(await only()).toMatchObject({ peerOutcome: "applied", payload: null });
  });

  it("is tied to its attempt: a receipt captured from one attempt, replayed for the next, delivers nothing", async () => {
    let captured = "";
    await start((id, call) => {
      if (call === 1) {
        captured = receiptFor(key, id);
        return { status: 503, text: captured };
      }
      return { text: captured };
    });
    await h.queue();
    await h.forwarder.drain();
    expect(await only()).toMatchObject({ deliveredAt: null, lastError: "http" });
    // The next attempt is signed at another time, so its MAC is another one.
    h.clock.now = new Date(h.clock.now.getTime() + 60_000);
    await h.forwarder.drain();
    expect(peer.received).toHaveLength(2);
    expect(await only()).toMatchObject({ deliveredAt: null, attempts: 2, lastError: "unverified" });
  });

  it.each(["é".repeat(32), "€".repeat(64), "0".repeat(1_000_000)])(
    "a malformed MAC is an unverified receipt, never a network error",
    async (mac) => {
      await start(() => ({
        text: JSON.stringify({
          outcome: "applied",
          code: "ok",
          answerSha256: "ab".repeat(32),
          mac,
        }),
      }));
      await h.queue();
      await h.forwarder.drain();
      expect(await only()).toMatchObject({ deliveredAt: null, lastError: "unverified" });
    },
  );
});

describe("a row that is backed off (R9 j)", () => {
  it("is not read in full on a wake, only when it is about to be sent", async () => {
    await start((id) => ({ text: receiptFor(key, id) }));
    await h.queue({
      payload: "CANARY-backed-off",
      nextAttemptAt: new Date(h.clock.now.getTime() + 60_000),
    });
    const texts: string[] = [];
    const original = pg.Client.prototype.query;
    pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
      const first = args[0];
      texts.push(typeof first === "string" ? first : ((first as { text?: string })?.text ?? ""));
      return (original as (...a: unknown[]) => unknown).apply(this, args);
    } as typeof original;
    try {
      await h.forwarder.drain();
      expect(peer.received).toHaveLength(0);
      const reads = texts.filter((q) => /from "mirror_outbox"/i.test(q));
      expect(reads.length).toBeGreaterThan(0);
      expect(reads.some((q) => /payload/i.test(q))).toBe(false);
      // Due again: now it is read, and sent.
      h.clock.now = new Date(h.clock.now.getTime() + 61_000);
      await h.forwarder.drain();
    } finally {
      pg.Client.prototype.query = original;
    }
    expect(texts.some((q) => /"payload"/i.test(q) && /from "mirror_outbox"/i.test(q))).toBe(true);
    expect(peer.received).toHaveLength(1);
  });
});
