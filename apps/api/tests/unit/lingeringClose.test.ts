import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createErrorHandler } from "../../src/http/errorHandler";
import { lingerBoundMs, lingeringClose } from "../../src/http/lingeringClose";
import { openClient, type RawClient } from "../support/rawClient";

/*
 * The bound is a timer in the server; here the test owns it (`setTimeout`
 * is faked, nothing else), and the client is driven by what the server sends.
 */
const bodyBytes = 2 * 1024 * 1024;
const answered = "\r\n\r\nrefused";

let server: Server;
let clients: RawClient[] = [];
let secondAnswer: string | null = null;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  secondAnswer = null;
  const app = express();
  app.use(lingeringClose);
  app.post("/refuse", (_req, res) => {
    res.status(401).send("refused");
  });
  app.post("/twice", (_req, res) => {
    res.status(401).send("refused");
    try {
      res.status(500).send("again");
    } catch (error) {
      secondAnswer = (error as NodeJS.ErrnoException).code ?? "other";
    }
  });
  app.post("/throws", (_req, res) => {
    res.status(401).send("refused");
    throw new Error("after the answer");
  });
  app.post(
    "/next",
    (_req, res, next) => {
      res.status(401).send("refused");
      next();
    },
    () => {
      throw new Error("in the next handler");
    },
  );
  app.use(createErrorHandler(pino({ level: "silent" })));
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterEach(async () => {
  for (const client of clients) client.destroy();
  clients = [];
  vi.useRealTimers();
  await new Promise((resolve) => server.close(resolve));
});

async function post(path: string, connection: "close" | "keep-alive") {
  const { port } = server.address() as AddressInfo;
  const client = await openClient(
    port,
    `POST ${path} HTTP/1.1\r\nHost: trail.test\r\nConnection: ${connection}\r\n` +
      `Content-Length: ${bodyBytes}\r\n\r\n`,
  );
  clients.push(client);
  return client;
}

describe("a closing request answered before its body is read", () => {
  it("is answered at once and closed cleanly once the upload is done", async () => {
    const client = await post("/refuse", "close");
    await client.received(answered);
    await client.upload(bodyBytes);
    await client.closed;
    expect(client.status()).toBe("HTTP/1.1 401 Unauthorized");
    expect(client.failure()).toBeNull();
  });

  it("is closed at the bound on a client still sending", async () => {
    const client = await post("/refuse", "close");
    await client.received(answered);
    vi.advanceTimersByTime(lingerBoundMs - 1);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(vi.getTimerCount()).toBe(0);
    await client.ended;
    expect(client.status()).toBe("HTTP/1.1 401 Unauthorized");
  });

  it("refuses a second answer from the route as it always did", async () => {
    const client = await post("/twice", "close");
    await client.received(answered);
    expect(secondAnswer).toBe("ERR_HTTP_HEADERS_SENT");
    await client.upload(bodyBytes);
    await client.closed;
    expect(client.status()).toBe("HTTP/1.1 401 Unauthorized");
    expect(client.failure()).toBeNull();
  });

  it.each([
    ["throws", "/throws"],
    ["passes on to a failing handler", "/next"],
  ])("still delivers it when the route %s after answering", async (_name, path) => {
    const client = await post(path, "close");
    // The error handler drops a response whose headers are out, as before.
    await client.closed;
    expect(client.status()).toBe("HTTP/1.1 401 Unauthorized");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a keep-alive request", () => {
  it("is answered and left alone", async () => {
    const client = await post("/refuse", "keep-alive");
    await client.received(answered);
    expect(vi.getTimerCount()).toBe(0);
    await client.upload(bodyBytes);
    expect(client.failure()).toBeNull();
  });
});
