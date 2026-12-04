import { spawn } from "node:child_process";
import { Readable } from "node:stream";

export interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

export interface Spec {
  /** Standard input of the command, of the first one when two are piped (a long one, as lines, is fed as it is made). */
  input?: string | Iterable<string>;
  /** Added to the environment of the command: the way a secret reaches a container, never an argument. */
  env?: Record<string, string>;
  /** Variables of the process started inside the container (`docker exec -e`): nothing secret. */
  inside?: Record<string, string>;
  /** Ends the command with a signal it cannot ignore (the container's own process is not ended by that). */
  signal?: AbortSignal;
}

/** Runs a program (`docker`, or a stand-in in the tests). `pipe` joins the output of the first command to the input of the second. */
export interface Exec {
  run(args: string[], spec?: Spec): Promise<Run>;
  pipe(first: string[], second: string[], spec?: Spec): Promise<[Run, Run]>;
}

const collect = (child: ReturnType<typeof spawn>, signal: AbortSignal | undefined) =>
  new Promise<Run>((resolve) => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout?.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => err.push(chunk));
    if (signal?.aborted) child.kill("SIGKILL");
    signal?.addEventListener("abort", () => child.kill("SIGKILL"), { once: true });
    child.on("error", (error) => resolve({ code: 127, stdout: "", stderr: error.message }));
    child.on("close", (code) =>
      resolve({
        code: code ?? 137,
        stdout: Buffer.concat(out).toString(),
        stderr: Buffer.concat(err).toString(),
      }),
    );
    child.stdin?.on("error", () => undefined);
  });

const feed = (child: ReturnType<typeof spawn>, input: string | Iterable<string>) => {
  if (typeof input === "string") child.stdin?.end(input);
  else if (child.stdin) Readable.from(input).pipe(child.stdin);
};

/** The real thing: every command is a child process of `program`. */
export function execOf(program: string): Exec {
  const start = (args: string[], spec: Spec | undefined) =>
    spawn(program, args, { env: { ...process.env, ...spec?.env } });
  return {
    run(args, spec) {
      const child = start(args, spec);
      const done = collect(child, spec?.signal);
      feed(child, spec?.input ?? "");
      return done;
    },
    async pipe(first, second, spec) {
      const reader = start(first, spec);
      const consumer = start(second, spec);
      feed(reader, spec?.input ?? "");
      reader.stdout?.pipe(consumer.stdin as NodeJS.WritableStream);
      return Promise.all([collect(reader, spec?.signal), collect(consumer, spec?.signal)]);
    },
  };
}

export const realExec = execOf("docker");

/**
 * `exec` for the length of one step: every command carries the step's signal, whatever its call site
 * passes, and once the signal has ended no command is started at all (the call throws).
 */
export function bounded(exec: Exec, limit: AbortSignal): Exec {
  const open = (given?: Spec): Spec => {
    if (limit.aborted) throw new Error("the step is past its limit: no command is started");
    return {
      ...given,
      signal: given?.signal === undefined ? limit : AbortSignal.any([given.signal, limit]),
    };
  };
  return {
    run: async (args, given) => exec.run(args, open(given)),
    pipe: async (first, second, given) => exec.pipe(first, second, open(given)),
  };
}
