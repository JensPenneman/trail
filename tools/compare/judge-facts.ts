// The host's and the containers' facts, as the task script writes them before the run (facts.json): ids of the
// two apps' containers and of their images, states, restart counts, free space and memory; every time cut
// to the hour with its mark (HMAC-SHA-256 of the full value under the mark key). No class reads the
// host's boot or a container's start for itself: only "changed or not" is asked, by the mark.

interface Stamp {
  hour: string;
  mark: string;
}
interface ContainerFacts {
  id: string;
  image: string;
  status: string;
  restarts: number;
  started: Stamp;
  finished: Stamp | null;
  errorLines?: number;
}
export interface Facts {
  host: {
    boot: Stamp;
    shutdown: Stamp | null;
    diskFreeGb: number;
    memAvailMb: number;
    swapUsedMb: number;
  };
  shadow: ContainerFacts;
  production: ContainerFacts;
  /** The sync's exit code (live runs only). */
  sync?: { code: number };
}

/** A sync stage that failed: its exit code is neither 0 (every line applied) nor 2 (it went through, some lines were refused). */
export const syncFailed = (facts: Facts): boolean =>
  facts.sync !== undefined && facts.sync.code !== 0 && facts.sync.code !== 2;

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const stamp = (value: unknown): boolean =>
  record(value) && typeof value["hour"] === "string" && typeof value["mark"] === "string";
const container = (value: unknown): boolean =>
  record(value) &&
  ["id", "image", "status"].every((name) => typeof value[name] === "string") &&
  typeof value["restarts"] === "number" &&
  stamp(value["started"]) &&
  (value["finished"] === null || stamp(value["finished"]));

/** The facts of a run from the file's text, or null when the file is missing, unreadable or not as written. */
export function readFacts(text: string | null): Facts | null {
  try {
    const facts: unknown = JSON.parse(text ?? "");
    if (!record(facts) || !record(facts["host"])) return null;
    const host = facts["host"];
    const numbers = ["diskFreeGb", "memAvailMb", "swapUsedMb"].every(
      (name) => typeof host[name] === "number",
    );
    const ok =
      numbers &&
      stamp(host["boot"]) &&
      container(facts["shadow"]) &&
      container(facts["production"]);
    return ok ? (facts as unknown as Facts) : null;
  } catch {
    return null;
  }
}
