import type { Env } from "../../step.ts";
import { counts, standIn, testEnv } from "./standin.ts";

/**
 * An environment that answers as production's app and database would: `rows` are the outbox's
 * (max seq, count) at the start and the end of a block (or a function of the read's number), `applied` the rows the peer applied,
 * `mirror` the mirror row (enabled, failed writes, pending, deferred) each read finds.
 */
export function production(
  rows: [string, string] | ((read: number) => string),
  applied: string,
  options: {
    answered?: (ids: string[]) => string[];
    mirror?: () => string;
    over?: Partial<Env>;
  } = {},
) {
  const ids: string[] = [];
  let reads = 0;
  const base = standIn((args, spec) => {
    const input = typeof spec?.input === "string" ? spec.input : "";
    if (args[0] === "logs")
      return {
        stdout: (options.answered?.(ids) ?? ids)
          .map((id) =>
            JSON.stringify({
              msg: "request completed",
              reqId: id,
              ms: 4,
              res: { statusCode: 200 },
            }),
          )
          .join("\n"),
      };
    if (args[0] === "container") return { stdout: "8080" };
    if (input.includes("max(seq)"))
      return { stdout: (typeof rows === "function" ? rows(reads++) : rows[reads++]) ?? "" };
    if (input.includes("peer_outcome")) return { stdout: applied };
    if (input.includes("FROM mirror_state")) return { stdout: options.mirror?.() ?? "1|0|0|0" };
    return undefined;
  });
  const http: Env["http"] = async ({ url, headers }) => {
    ids.push(headers["X-Request-Id"] ?? "");
    return { status: 200, body: url.endsWith("/token") ? `trl_${"a".repeat(43)}` : "{}" };
  };
  return {
    ...testEnv(base.exec, {
      http,
      // small uploads: what a block does is the same, and the encoding of thousands of positions is not what is tested
      counts: { ...counts, uploads: [[1, 3]] },
      ...options.over,
    }),
    calls: base.calls,
  };
}
