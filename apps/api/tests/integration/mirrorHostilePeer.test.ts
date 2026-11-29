import pino from "pino";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createForwarder } from "../../src/mirror/forwarder";
import { ownNetworkLookup } from "../../src/mirror/ownNetworks";
import { postToPeer } from "../../src/mirror/postToPeer";
import { type FakePeer, lookupWithin, receiptFor, startPeer } from "../support/fakePeer";
import { type Harness, key, startHarness } from "../support/mirrorHarness";
import { resetDatabase } from "../support/resetDatabase";

/*
 * R3 / design 4.7: a peer that redirects, answers 5 MB, answers slowly, hangs,
 * answers 2xx without a valid MAC, or resolves to an address outside the own
 * subnets receives nothing more and marks nothing delivered. The ten seconds
 * of the exchange are fired by hand (`handTimeout`), never waited for.
 */

let peer: FakePeer;
let other: FakePeer | null = null;
let h: Harness;

beforeAll(resetDatabase);
afterEach(async () => {
  await h.close();
  await peer.close();
  await other?.close();
  other = null;
});

const noRow = async () => {
  const [row] = await h.rows();
  expect(row).toMatchObject({ deliveredAt: null, setAsideAt: null, attempts: 1 });
  expect(row?.payload).not.toBeNull();
  return row;
};

describe("a hostile or broken peer", () => {
  it("is not followed to another address when it redirects", async () => {
    other = await startPeer((m, res) => res.end(receiptFor(key, String(m.body["outboxId"]))));
    peer = await startPeer((_m, res) =>
      res.writeHead(307, { location: `http://127.0.0.1:${other?.port}/_mirror/v1/apply` }).end(),
    );
    h = await startHarness(peer.port);
    await h.setSwitch(true);
    await h.queue();
    await h.forwarder.drain();
    expect(other.received).toHaveLength(0);
    expect(other.connections).toBe(0);
    // The 307 is a status that carries no receipt (R9 f): a temporary failure.
    expect((await noRow())?.lastError).toBe("http");
  });

  it("is not read to the end when it answers without end, and delivers nothing", async () => {
    let closed: () => void = () => {};
    const clientLeft = new Promise<void>((resolve) => {
      closed = resolve;
    });
    peer = await startPeer((m, res) => {
      res.on("close", closed);
      // A valid receipt first, then junk for ever: only the first 4 KiB are ever read.
      res.writeHead(200).write(receiptFor(key, String(m.body["outboxId"])));
      const junk = Buffer.alloc(65_536, 120);
      const more = (): void => {
        if (!res.destroyed && res.write(junk)) more();
        else res.once("drain", more);
      };
      more();
    });
    h = await startHarness(peer.port);
    await h.setSwitch(true);
    await h.queue();
    await h.forwarder.drain();
    await clientLeft;
    await noRow();
  });

  it("is read to 4096 bytes and no further, whatever it sends (N2)", async () => {
    peer = await startPeer((_m, res) => res.end(Buffer.alloc(1024 * 1024, 120)));
    h = await startHarness(peer.port);
    const reply = await postToPeer({
      url: new URL(`http://peer:${peer.port}/_mirror/v1/apply`),
      body: "{}",
      lookup: lookupWithin("127.0.0.1", "127.0.0.1/8"),
      signal: new AbortController().signal,
    });
    expect(Buffer.byteLength(reply.text)).toBe(4096);
  });

  it("does not fail the stop when the pass it ends has failed (N6)", async () => {
    peer = await startPeer((_m, res) => res.writeHead(500).end());
    h = await startHarness(peer.port);
    await h.setSwitch(true);
    await h.queue();
    // The note of the failed attempt fails too, but only once the stop has been asked for.
    let atUpdate: () => void = () => {};
    const reached = new Promise<void>((resolve) => {
      atUpdate = resolve;
    });
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const failing = new Proxy(h.db, {
      get: (target, prop) =>
        prop === "update"
          ? () => ({
              set: () => ({
                where: () => {
                  atUpdate();
                  return released.then(() => {
                    throw new Error("forced");
                  });
                },
              }),
            })
          : Reflect.get(target, prop),
    });
    const forwarder = createForwarder({
      db: failing,
      mirror: h.mirror,
      logger: pino({ level: "silent" }),
      lookup: lookupWithin("127.0.0.1", "127.0.0.1/8"),
      pause: async () => {},
    });
    const pass = forwarder.drain();
    const failure = expect(pass).rejects.toThrow("forced");
    await reached;
    const stopping = forwarder.stop();
    release();
    await failure;
    await expect(stopping).resolves.toBeUndefined();
  });

  it("is given up on when its answer stalls, when the time limit fires by hand", async () => {
    peer = await startPeer((_m, res) => {
      res.writeHead(200).write("{");
    });
    h = await startHarness(peer.port);
    await h.setSwitch(true);
    await h.queue();
    const pass = h.forwarder.drain();
    await peer.arrived(1);
    h.handTimeout();
    await pass;
    expect((await noRow())?.lastError).toBe("timeout");
  });

  it("is given up on when it never answers, when the time limit fires by hand", async () => {
    peer = await startPeer(() => {});
    h = await startHarness(peer.port);
    await h.setSwitch(true);
    await h.queue();
    const pass = h.forwarder.drain();
    await peer.arrived(1);
    h.handTimeout();
    await pass;
    expect((await noRow())?.lastError).toBe("timeout");
  });

  it("is aborted at shutdown, and the row stays untouched", async () => {
    peer = await startPeer(() => {});
    h = await startHarness(peer.port);
    await h.setSwitch(true);
    await h.queue();
    const pass = h.forwarder.drain();
    await peer.arrived(1);
    await h.forwarder.stop();
    await pass;
    const [row] = await h.rows();
    expect(row).toMatchObject({ attempts: 0, lastError: null, deliveredAt: null });
  });

  it("gets no connection when its name resolves outside the container's own networks", async () => {
    peer = await startPeer((m, res) => res.end(receiptFor(key, String(m.body["outboxId"]))));
    h = await startHarness(peer.port, { lookup: lookupWithin("192.0.2.9", "10.9.0.1/16") });
    await h.setSwitch(true);
    await h.queue();
    await h.forwarder.drain();
    expect(peer.connections).toBe(0);
    expect((await noRow())?.lastError).toBe("address");
  });

  it("gets no connection on loopback with the real interfaces either (loopback is not an own network)", async () => {
    peer = await startPeer((m, res) => res.end(receiptFor(key, String(m.body["outboxId"]))));
    h = await startHarness(peer.port, {
      lookup: ownNetworkLookup(undefined, ((
        _h: string,
        _o: unknown,
        cb: (e: null, a: unknown) => void,
      ) => cb(null, [{ address: "127.0.0.1", family: 4 }])) as never),
    });
    await h.setSwitch(true);
    await h.queue();
    await h.forwarder.drain();
    expect(peer.connections).toBe(0);
    expect((await noRow())?.lastError).toBe("address");
  });
});
