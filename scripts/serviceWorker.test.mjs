import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import vm from "node:vm";
import { writeServiceWorker } from "./serviceWorker.mjs";

const origin = "https://trail.test";

/** A response as the worker reads it: text, ok, clone. */
class Response {
  /**
   * @param {string} body
   * @param {boolean} ok
   */
  constructor(body, ok = true) {
    this.body = body;
    this.ok = ok;
  }
  clone() {
    return new Response(this.body, this.ok);
  }
  async text() {
    return this.body;
  }
}

/**
 * @typedef {{
 *   request: { method: string; mode: string; url: string };
 *   respondWith(answer: Promise<Response>): void;
 *   waitUntil(promise: unknown): void;
 * }} FetchEvent
 */

/**
 * Runs the built sw.js in a sandbox with a fake scope, caches and network.
 * `network` answers the page fetch: a Response, or an Error to throw.
 *
 * @param {{ kept?: string; network: Response | Error }} options
 */
async function loadWorker({ kept, network }) {
  const dist = await mkdtemp(join(tmpdir(), "trail-sw-"));
  after(() => rm(dist, { recursive: true, force: true }));
  await mkdir(join(dist, "assets"));
  await writeFile(join(dist, "index.html"), "<p>build</p>");
  await writeFile(join(dist, "assets", "app.js"), "export {};");
  await writeServiceWorker(dist);
  const source = await readFile(join(dist, "sw.js"), "utf8");

  /** @type {Map<string, Response>} */
  const stored = new Map(kept === undefined ? [] : [["/index.html", new Response(kept, true)]]);
  /** @type {Map<string, (event: FetchEvent) => void>} */
  const listeners = new Map();
  /** @type {string[]} */
  const networkCalls = [];
  /** @type {string[]} */
  const clientCalls = [];
  const sandbox = {
    URL,
    Request: class {},
    RegExp,
    self: {
      location: new URL(origin),
      addEventListener: (
        /** @type {string} */ type,
        /** @type {(event: FetchEvent) => void} */ listener,
      ) => listeners.set(type, listener),
      skipWaiting: async () => {},
      clients: {
        claim: async () => {},
        matchAll: async () => {
          clientCalls.push("matchAll");
          return [];
        },
      },
    },
    caches: {
      open: async () => ({
        match: async (/** @type {string} */ path) => stored.get(path)?.clone(),
        put: async (/** @type {string} */ path, /** @type {Response} */ response) =>
          stored.set(path, response),
        addAll: async () => {},
      }),
      keys: async () => [],
      delete: async () => true,
    },
    fetch: async (/** @type {string} */ url) => {
      networkCalls.push(url);
      if (network instanceof Error) throw network;
      return network;
    },
  };
  vm.runInNewContext(source, sandbox);

  /**
   * Dispatches a page navigation to `path` and resolves with the response.
   *
   * @param {string} path
   * @returns {Promise<Response>}
   */
  const navigate = (path) => {
    /** @type {Promise<Response> | undefined} */
    let answer;
    const fetchListener = listeners.get("fetch");
    if (fetchListener === undefined) throw new Error("the worker listens to no fetch");
    fetchListener({
      request: { method: "GET", mode: "navigate", url: `${origin}${path}` },
      respondWith: (promise) => {
        answer = promise;
      },
      waitUntil: () => {},
    });
    if (answer === undefined) throw new Error("the worker answers no navigation");
    return answer;
  };
  return { navigate, networkCalls, clientCalls, stored };
}

describe("service worker page answers", () => {
  it("answers a navigation with the network's page when the network answers", async () => {
    const worker = await loadWorker({
      kept: "<p>old build</p>",
      network: new Response("<p>new build</p>"),
    });
    const response = await worker.navigate("/link");
    assert.equal(await response.text(), "<p>new build</p>");
    assert.equal(
      await /** @type {Response} */ (worker.stored.get("/index.html")).text(),
      "<p>old build</p>",
    );
  });

  it("answers a navigation with the kept page when the network is unreachable", async () => {
    const worker = await loadWorker({
      kept: "<p>old build</p>",
      network: new TypeError("fetch failed"),
    });
    const response = await worker.navigate("/link");
    assert.equal(await response.text(), "<p>old build</p>");
  });

  it("answers a navigation with the kept page when the server answers with an error", async () => {
    const worker = await loadWorker({
      kept: "<p>old build</p>",
      network: new Response("bad gateway", false),
    });
    const response = await worker.navigate("/link");
    assert.equal(await response.text(), "<p>old build</p>");
  });

  it("makes one network request per navigation and never asks a window to reload", async () => {
    const worker = await loadWorker({
      kept: "<p>old build</p>",
      network: new Response("<p>new build</p>"),
    });
    await (await worker.navigate("/link")).text();
    await (await worker.navigate("/link")).text();
    assert.equal(worker.networkCalls.length, 2);
    assert.deepEqual(worker.clientCalls, []);
  });
});
