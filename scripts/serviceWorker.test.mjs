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
 * `network` may also be "hang": a server that never answers until the request's signal aborts.
 * `older` names the caches of earlier builds; `windows` the open window addresses.
 *
 * @param {{ kept?: string; network: Response | Error | "hang"; older?: string[]; windows?: string[] }} options
 */
async function loadWorker({ kept, network, older = [], windows = [] }) {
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
  /** @type {number[]} */
  const timeouts = [];
  const abort = new AbortController();
  const sandbox = {
    URL,
    AbortSignal: {
      timeout: (/** @type {number} */ ms) => {
        timeouts.push(ms);
        return abort.signal;
      },
    },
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
          return windows.map((url) => ({
            url,
            navigate: async () => {
              clientCalls.push(`navigate ${url}`);
            },
          }));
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
      keys: async () => older,
      delete: async () => true,
    },
    fetch: async (/** @type {string} */ url, /** @type {{ signal: AbortSignal }} */ init) => {
      networkCalls.push(url);
      if (network === "hang") {
        return new Promise((_, reject) => {
          init.signal.addEventListener("abort", () => reject(new Error("timed out")));
        });
      }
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
  const activate = async () => {
    /** @type {Promise<unknown> | undefined} */
    let work;
    const activateListener = listeners.get("activate");
    if (activateListener === undefined) throw new Error("the worker listens to no activate");
    activateListener(
      /** @type {FetchEvent} */ (
        /** @type {unknown} */ ({
          waitUntil: (/** @type {Promise<unknown>} */ promise) => {
            work = promise;
          },
        })
      ),
    );
    await work;
  };
  return { navigate, activate, abort, timeouts, networkCalls, clientCalls, stored };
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

  it("answers with the kept page when the server never answers", async () => {
    const worker = await loadWorker({ kept: "<p>old build</p>", network: "hang" });
    const answer = worker.navigate("/link");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(worker.timeouts, [4000]);
    worker.abort.abort();
    assert.equal(await (await answer).text(), "<p>old build</p>");
  });
});

describe("service worker takeover", () => {
  it("reloads each open window once when it replaces an older worker", async () => {
    const worker = await loadWorker({
      network: new Response("<p>new build</p>"),
      older: ["trail-shell-0123", "other"],
      windows: [`${origin}/a`, `${origin}/b`],
    });
    await worker.activate();
    assert.deepEqual(worker.clientCalls, [
      "matchAll",
      `navigate ${origin}/a`,
      `navigate ${origin}/b`,
    ]);
  });

  it("leaves the windows alone on a first install", async () => {
    const worker = await loadWorker({
      network: new Response("<p>new build</p>"),
      older: ["other"],
      windows: [`${origin}/a`],
    });
    await worker.activate();
    assert.deepEqual(worker.clientCalls, []);
  });

  it("does not reload the windows its own navigations open", async () => {
    const worker = await loadWorker({
      kept: "<p>build</p>",
      network: new Response("<p>build</p>"),
      older: ["trail-shell-0123"],
      windows: [`${origin}/a`],
    });
    await worker.activate();
    await (await worker.navigate("/a")).text();
    assert.equal(worker.clientCalls.length, 2);
  });
});
