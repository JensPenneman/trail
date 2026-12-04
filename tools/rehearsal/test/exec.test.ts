import { createServer } from "node:net";
import { describe, expect, inject, it, vi } from "vitest";
import { execOf, realExec } from "../exec.ts";

/** The real docker, on the lane's throwaway server (the one container the tests may run commands in). */
describe("the real docker", () => {
  const { container } = inject("server");

  it("feeds a piped pair's first command its input, and joins its output to the second", async () => {
    const [first, second] = await realExec.pipe(
      ["exec", "-i", container, "cat"],
      ["exec", "-i", container, "wc", "-c"],
      { input: "twelve bytes\n" },
    );
    expect([first.code, second.code, second.stdout.trim()]).toEqual([0, 0, "13"]);
  });

  it("feeds a long input as it is made", async () => {
    const lines = function* () {
      for (let n = 0; n < 1_000; n += 1) yield `${n}\n`;
    };
    const run = await realExec.run(["exec", "-i", container, "wc", "-l"], { input: lines() });
    expect(run.stdout.trim()).toBe("1000");
  });

  it("ends a command whose signal has ended", async () => {
    const abort = new AbortController();
    abort.abort();
    const run = await realExec.run(["exec", container, "sleep", "30"], { signal: abort.signal });
    expect(run.code).not.toBe(0);
  });
});

/** A real child process that ignores the terminate signal, and ends itself only when told over its connection. */
const stubborn = `
  process.on("SIGTERM", () => {});
  const socket = require("net").connect(Number(process.argv[1]), "127.0.0.1");
  socket.on("connect", () => socket.write("up"));
  socket.on("data", () => process.exit(0));
`;

describe("a command that outlives its step", () => {
  it("is ended by a signal it cannot ignore, which its own end shows", async () => {
    const up = Promise.withResolvers<{ write(text: string): void }>();
    const server = createServer((socket) => {
      // the killed child's end shows as a reset here, which is what the test causes
      socket.on("error", () => undefined);
      socket.once("data", () => up.resolve(socket));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      const abort = new AbortController();
      const running = execOf(process.execPath).run(["-e", stubborn, String(port)], {
        signal: abort.signal,
      });
      const child = await up.promise;
      abort.abort();
      // only a child that survived the signal reads this and ends with 0 by itself
      child.write("end");
      expect((await running).code).toBe(137);
    } finally {
      server.close();
    }
  });
});

/** Real child processes of node itself: a reader that writes and a consumer that counts what it was given. */
const node = execOf(process.execPath);
const writes =
  "process.stdout.write('x'.repeat(100_000)); console.error('note'); process.exitCode = 3";
const counts =
  "let n = 0; process.stdin.on('data', (c) => { n += c.length; }).on('end', () => console.log(n))";

describe("a piped pair of real processes", () => {
  it("passes the reader's output on, whole, and does not keep it", async () => {
    const [reader, consumer] = await node.pipe(["-e", writes], ["-e", counts]);
    // what the consumer was given proves the output was passed on; the empty `stdout` proves it was not kept
    expect(consumer).toEqual({ code: 0, stdout: "100000\n", stderr: "" });
    // what the tools still need of the reader: its exit code and its error stream
    expect(reader).toEqual({ code: 3, stdout: "", stderr: "note\n" });
  });

  it("ends the reader when the consumer ends first, and reports both ends", async () => {
    // a reader that writes more than a pipe holds and never ends by itself; it also ends when its reader is gone
    const endless =
      "process.stdout.write('x'.repeat(5_000_000)); setInterval(() => process.stdout.write('x'), 1000)";
    const [reader, consumer] = await node.pipe(["-e", endless], ["-e", "process.exit(2)"]);
    // 137: the reader was ended by the signal; without the end it would stay paused and the pair would never settle
    expect([reader.code, reader.stdout, consumer.code]).toEqual([137, "", 2]);
  });

  it("keeps the output of a single command", async () => {
    expect(await node.run(["-e", "console.log('kept')"])).toEqual({
      code: 0,
      stdout: "kept\n",
      stderr: "",
    });
  });
});

describe("an error while the output is made into text", () => {
  it("rejects the call, for a single command and for a pair, and escapes no handler", async () => {
    const failing = vi.spyOn(Buffer, "concat").mockImplementation(() => {
      throw new Error("not a text");
    });
    try {
      await expect(node.run(["-e", "0"])).rejects.toThrow("not a text");
      await expect(node.pipe(["-e", "0"], ["-e", "0"])).rejects.toThrow("not a text");
    } finally {
      failing.mockRestore();
    }
  });
});
