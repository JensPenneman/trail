import { connect } from "node:net";

/** A client that talks to the server byte by byte and is driven by what it has received, never by time. */
export interface RawClient {
  /** Resolves once the answer received so far contains `text`. */
  received(text: string): Promise<void>;
  /** Writes the declared body in chunks until `bytes` are out or the connection failed. */
  upload(bytes: number): Promise<void>;
  /** The first line of the answer. */
  status(): string;
  /** The error code of a reset, or null. */
  failure(): string | null;
  /** Resolves when the server has ended its side. */
  ended: Promise<void>;
  /** Resolves when the connection is closed. */
  closed: Promise<void>;
  destroy(): void;
}

const chunk = Buffer.alloc(64 * 1024, "x");

/** Connects to 127.0.0.1:`port` and sends `head`, the request line and headers. */
export async function openClient(port: number, head: string): Promise<RawClient> {
  const socket = connect({ port, host: "127.0.0.1" });
  let answer = "";
  let failure: string | null = null;
  const waiting: { text: string; resolve: () => void }[] = [];
  socket.setEncoding("latin1");
  socket.on("data", (data: string) => {
    answer += data;
    for (const w of waiting.filter((x) => answer.includes(x.text))) {
      waiting.splice(waiting.indexOf(w), 1);
      w.resolve();
    }
  });
  socket.on("error", (error: NodeJS.ErrnoException) => {
    failure = error.code ?? error.message;
  });
  const ended = new Promise<void>((resolve) => socket.once("end", resolve));
  const closed = new Promise<void>((resolve) => socket.once("close", resolve));
  await new Promise<void>((resolve) => socket.once("connect", resolve));
  socket.write(head);
  return {
    received: (text) =>
      answer.includes(text)
        ? Promise.resolve()
        : new Promise<void>((resolve) => waiting.push({ text, resolve })),
    async upload(bytes) {
      for (let sent = 0; sent < bytes && failure === null; sent += chunk.length) {
        await new Promise<void>((resolve) => socket.write(chunk, () => resolve()));
      }
    },
    status: () => answer.split("\r\n")[0] ?? "",
    failure: () => failure,
    ended,
    closed,
    destroy: () => socket.destroy(),
  };
}
