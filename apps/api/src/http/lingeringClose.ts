import { finished } from "node:stream";
import type { RequestHandler } from "express";

/**
 * How long the end of a closing connection waits for the rest of the request
 * body. Long enough for a client that was already sending to finish a normal
 * batch over a slow link; short enough that a client which only pretends to
 * upload holds a connection for seconds, not for the server's request
 * timeout. A client still sending after it gets the reset.
 */
export const lingerBoundMs = 5_000;

/**
 * A request that says `Connection: close` is closed by the server once it is
 * answered. Closing while request bytes are still unread resets the
 * connection (RFC 9112 §9.6), and a client still uploading — to a route that
 * refuses before it reads the body — then loses the refusal. So such an
 * answer is written at once, and only its final end waits until the body has
 * been read and dropped, or until the bound runs out (the staged close of
 * RFC 9112 §9.6). The headers are out by then, so a route that answers a
 * second time, or throws, is refused as it always was. A keep-alive request
 * needs none of this: Node reads the rest itself.
 */
export const lingeringClose: RequestHandler = (req, res, next) => {
  if (res.shouldKeepAlive) {
    next();
    return;
  }
  const end = res.end;
  let held = false;
  res.end = ((...args: unknown[]) => {
    if (held) return res;
    if (req.complete || res.writableEnded) return end.apply(res, args as never);
    held = true;
    const data = typeof args[0] === "function" ? undefined : args[0];
    const callback = args.find((arg) => typeof arg === "function") as (() => void) | undefined;
    const encoding = typeof args[1] === "string" ? (args[1] as BufferEncoding) : undefined;
    if (data == null) res.flushHeaders();
    else res.write(data as string | Buffer, encoding as BufferEncoding);
    // `write` corks the socket until the next tick; a route that throws or
    // passes on in this tick would see the error handler destroy the
    // response with the answer still unsent.
    res.socket?.uncork();
    const close = () => {
      clearTimeout(timer);
      if (!res.writableEnded) end.apply(res, [callback] as never);
    };
    const timer = setTimeout(close, lingerBoundMs).unref();
    res.once("close", () => clearTimeout(timer));
    finished(req, close);
    req.resume();
    return res;
  }) as typeof end;
  next();
};
