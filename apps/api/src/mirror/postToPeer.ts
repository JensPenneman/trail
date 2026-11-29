import { request } from "node:http";
import { isIP, type LookupFunction } from "node:net";

/** At most this much of the peer's answer is read; a receipt is far smaller. */
const maxReplyBytes = 4096;

/** Why an exchange gave no answer: a code, never a message, which could quote an address. */
export class ExchangeError extends Error {
  readonly code: "address" | "timeout" | "network";

  constructor(code: "address" | "timeout" | "network") {
    super(code);
    this.code = code;
  }
}

/**
 * One POST to the peer: no redirect followed (a 3xx is just an answer that
 * will not verify), no connection kept (`agent: false`), the whole exchange
 * ended by `signal`, the name looked up by `lookup`, and the reply read to
 * 4 KiB and then dropped. Resolves to the status and what was read of the reply.
 * The lookup decides and supplies the address connected to, in one step, so
 * the own-network check holds for it before a byte of the body is sent.
 */
export function postToPeer(input: {
  url: URL;
  body: string;
  lookup: LookupFunction;
  signal: AbortSignal;
}): Promise<{ status: number; text: string }> {
  const { url, body, lookup, signal } = input;
  return new Promise((resolve, reject) => {
    // Node skips `lookup` for an address: the peer is a name, so nothing is sent to one.
    if (isIP(url.hostname.replace(/^\[(.*)\]$/, "$1")) !== 0)
      return reject(new ExchangeError("address"));
    const req = request(
      url,
      {
        method: "POST",
        agent: false,
        lookup,
        signal,
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          connection: "close",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let read = 0;
        res.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          read += chunk.length;
          if (read >= maxReplyBytes) {
            res.destroy();
            req.destroy();
            const text = Buffer.concat(chunks).subarray(0, maxReplyBytes).toString("utf8");
            resolve({ status: res.statusCode ?? 0, text });
          }
        });
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }),
        );
        res.on("error", () => reject(new ExchangeError(signal.aborted ? "timeout" : "network")));
      },
    );
    req.on("error", (error: NodeJS.ErrnoException) => {
      if (signal.aborted) reject(new ExchangeError("timeout"));
      else reject(new ExchangeError(error.code === "ERR_MIRROR_ADDRESS" ? "address" : "network"));
    });
    req.end(body);
  });
}
