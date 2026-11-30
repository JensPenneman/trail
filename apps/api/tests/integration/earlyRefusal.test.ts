import type { AddressInfo } from "node:net";
import { apiPaths } from "@trail/contracts/apiPaths";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openClient } from "../support/rawClient";
import { createTestContext, type TestContext } from "../support/testContext";

/*
 * A route may refuse a request before it has read the body (no token, a wrong
 * method or media type). A client that says `Connection: close` and is still
 * uploading must then read the refusal, not a reset. The client is driven by
 * what the server sends, never by time: it sends the head, waits for the
 * answer, then sends the body and reads to the end.
 */
let t: TestContext;

beforeAll(async () => {
  t = await createTestContext();
});

afterAll(async () => {
  await t.close();
});

const bodyBytes = 2 * 1024 * 1024;

async function upload(path: string, connection: "close" | "keep-alive") {
  const { port } = t.app.address() as AddressInfo;
  const client = await openClient(
    port,
    `POST ${path} HTTP/1.1\r\nHost: trail.test\r\nConnection: ${connection}\r\n` +
      `Content-Type: application/json\r\nContent-Length: ${bodyBytes}\r\n\r\n`,
  );
  await client.received("\r\n");
  await client.upload(bodyBytes);
  if (connection === "close" && client.failure() === null) await client.closed;
  client.destroy();
  return { status: client.status(), failure: client.failure() };
}

describe("a refusal before the body is read", () => {
  it.each([
    ["the MCP endpoint", apiPaths.mcp],
    ["the Overland receiver", apiPaths.overland],
  ])("reaches a closing client still uploading to %s", async (_name, path) => {
    expect(await upload(path, "close")).toEqual({
      status: "HTTP/1.1 401 Unauthorized",
      failure: null,
    });
  });

  it("reaches a keep-alive client as before", async () => {
    expect(await upload(apiPaths.mcp, "keep-alive")).toEqual({
      status: "HTTP/1.1 401 Unauthorized",
      failure: null,
    });
  });
});
