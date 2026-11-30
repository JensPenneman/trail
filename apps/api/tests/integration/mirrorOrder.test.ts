import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { pruneMirror } from "../../src/mirror/pruneMirror";
import { type FakePeer, receiptFor, startPeer } from "../support/fakePeer";
import { type Harness, key, startHarness } from "../support/mirrorHarness";
import { resetDatabase } from "../support/resetDatabase";

/*
 * N7: the queue's order is the database's own `seq`, not the identifier, which is ordered
 * only within one connection (a clock step back can give a later row the smaller one).
 * The two identifiers below are the worst case, set by hand: the first row has the largest.
 */
const later = "00000000-0000-7000-8000-000000000000";
const earlier = "ffffffff-ffff-7fff-bfff-ffffffffffff";

let peer: FakePeer;
let h: Harness;

beforeAll(resetDatabase);
afterEach(async () => {
  await h.close();
  await peer.close();
});

async function queued() {
  peer = await startPeer((m, res) => res.end(receiptFor(key, String(m.body["outboxId"]))));
  h = await startHarness(peer.port);
  await h.setSwitch(true);
  await h.queue({ id: earlier });
  await h.queue({ id: later });
}

describe("the order of the queue (N7)", () => {
  it("is the order the rows were queued in, whatever their identifiers say", async () => {
    await queued();
    await h.forwarder.drain();
    expect(peer.received.map((m) => m.body["outboxId"])).toEqual([earlier, later]);
  });

  it("is the order the cap counts newest first in: the one queued first is dropped first", async () => {
    await queued();
    expect(await pruneMirror(h.db, 16)).toBe(1);
    expect((await h.rows()).map((r) => r.id)).toEqual([later]);
  });
});
