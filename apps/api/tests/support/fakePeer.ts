import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { networkInterfaces } from "node:os";
import { ownNetworkLookup } from "../../src/mirror/ownNetworks";

/** What the fake peer saw of one request. */
export interface Received {
  body: Record<string, unknown>;
  rawBody: string;
  path: string;
}

export interface FakePeer {
  port: number;
  received: Received[];
  /** TCP connections accepted, requests or not. */
  connections: number;
  /** Resolves once at least `count` requests have arrived (an event, not a timer). */
  arrived(count: number): Promise<void>;
  close(): Promise<void>;
}

/** A peer on 127.0.0.1 whose handler decides every answer; `reply` gets the parsed message. */
export async function startPeer(
  reply: (message: Received, res: ServerResponse, req: IncomingMessage) => void,
): Promise<FakePeer> {
  const received: Received[] = [];
  const waiting: { count: number; resolve: () => void }[] = [];
  let connections = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const message = {
        body: JSON.parse(rawBody) as Record<string, unknown>,
        rawBody,
        path: req.url ?? "",
      };
      received.push(message);
      messageMacs.set(String(message.body["outboxId"]), String(message.body["mac"]));
      for (const wait of waiting.filter((w) => received.length >= w.count)) wait.resolve();
      reply(message, res, req);
    });
  });
  server.on("connection", () => {
    connections += 1;
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    received,
    get connections() {
      return connections;
    },
    arrived: (count) =>
      received.length >= count
        ? Promise.resolve()
        : new Promise((resolve) => waiting.push({ count, resolve })),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

const encode = (members: (string | null)[]): Buffer =>
  Buffer.concat(
    members.flatMap((member) => {
      if (member === null) return [Buffer.from([0])];
      const bytes = Buffer.from(member, "utf8");
      const head = Buffer.alloc(5);
      head[0] = 1;
      head.writeUInt32BE(bytes.length, 1);
      return [head, bytes];
    }),
  );

/** The MAC of a message or a receipt, written out again from the wire format sheet. */
export const macOf = (key: Buffer, label: string, members: (string | null)[]): string =>
  createHmac("sha256", key)
    .update(encode([label, ...members]))
    .digest("hex");

/** The MAC of the last message the peer got for each outbox id: what a receipt must cover. */
const messageMacs = new Map<string, string>();

/** A receipt as the shadow would answer the last message it got for this id: valid under `key`. */
export function receiptFor(
  key: Buffer,
  outboxId: string,
  outcome: "applied" | "duplicate" | "seeded" | "deferred" | "refused" = "applied",
  code = "ok",
  answerSha256 = "ab".repeat(32),
  messageMac = messageMacs.get(outboxId) ?? "",
): string {
  return JSON.stringify({
    outcome,
    code,
    answerSha256,
    mac: macOf(key, "trail-mirror-receipt-v1", [messageMac, outboxId, outcome, code, answerSha256]),
  });
}

const entry = (address: string, cidr: string) => ({
  address,
  netmask: "",
  family: "IPv4" as const,
  mac: "",
  internal: false,
  cidr,
});

/** A lookup that resolves every name to `address` and treats `subnet` as the container's own network. */
export function lookupWithin(address: string, subnet: string) {
  const interfaces: ReturnType<typeof networkInterfaces> = {
    eth0: [entry(subnet.split("/")[0] ?? "", subnet)],
  };
  return ownNetworkLookup(() => interfaces, ((
    _host: string,
    _options: unknown,
    callback: (e: null, a: unknown) => void,
  ) => callback(null, [{ address, family: 4 }])) as never);
}
