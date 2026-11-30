import { sql } from "drizzle-orm";
import type { Logger } from "pino";
import type { Database } from "../db/database";
import { mirrorLog, mirrorState } from "../db/schema/mirror";
import type { MirrorSettings } from "./mirrorSettings";

/** How often the switch is read: a switch turned off stops the outbox writes within this. */
export const switchRefreshMs = 60_000;
/** The read of the switch before the app serves gives up after this. */
const primeLimitMs = 3_000;
/** Recording failed outbox writes gives up after this. */
const flushLimit = "2s";
/**
 * A start with the switch on, this long after the last sign of life, means a
 * period on code that did not queue (an older release, or the variables gone).
 * The sign is written every minute, so a normal deploy (stop, pull, migrate,
 * start) lies well inside this; a period on an older release needs a deploy
 * each way plus the time the older release served. A false mark only costs a
 * seeding anew, a missed one loses changes: hence ten minutes, not an hour.
 */
export const gapAfterMs = 10 * 60_000;

/**
 * What a request path asks before it writes to the outbox: whether the mirror
 * is live. Variables valid and the switch on, as of the last read, which is one
 * before the app serves and then a job every minute: so a switch turned off
 * stops the writes within 60 seconds, and nothing at all runs on a request
 * path while it is off.
 */
export class Mirror {
  /** Called after an outbox row is written; the forwarder sets it to wake itself. */
  wake: () => void = () => {};
  #enabled = false;
  #failures = 0;
  #lastCode = "";
  /** The earliest time of the failures not yet recorded. */
  #since: Date | null = null;
  /** When the first read of the switch failed: if it is on at the next good read, changes were missed since. */
  #unread: Date | null = null;
  #recording: Promise<void> = Promise.resolve();

  readonly settings: MirrorSettings;
  readonly logger: Logger;
  readonly #db: Database;
  readonly #now: () => Date;

  constructor(
    settings: MirrorSettings,
    logger: Logger,
    db: Database,
    now: () => Date = () => new Date(),
  ) {
    this.settings = settings;
    this.logger = logger;
    this.#db = db;
    this.#now = now;
  }

  get live(): boolean {
    return this.#enabled;
  }

  /** The shadow missed a change (an outbox write failed, or a gap): counted until `flush` records it. */
  noteFailure(code: string, since: Date = this.#now()): void {
    this.#failures += 1;
    this.#lastCode = code;
    this.#keepEarliest(since);
  }

  #keepEarliest(since: Date): void {
    if (this.#since === null || since < this.#since) this.#since = since;
  }

  async #readState() {
    const [state] = await this.#db
      .select({ enabled: mirrorState.enabled, heartbeatAt: mirrorState.heartbeatAt })
      .from(mirrorState);
    return state;
  }

  /**
   * The first read of the switch, before the app serves: it cannot hold up
   * the start. `expired` ends the wait (`primeLimitMs` by default); any error
   * or the limit leaves the mirror off, with one warning, and the next good
   * read that finds the switch on marks the changes missed since the start.
   * With the switch on and the last sign of life older than `gapAfterMs` the
   * changes missed since that sign are marked, as a failed write is.
   */
  async prime(expired: AbortSignal = AbortSignal.timeout(primeLimitMs)): Promise<void> {
    const limit = new Promise<never>((_, reject) => {
      const fail = () => reject(new Error("limit"));
      if (expired.aborted) fail();
      else expired.addEventListener("abort", fail, { once: true });
    });
    const started = this.#now();
    try {
      this.#enabled = await Promise.race([this.#start(started), limit]);
    } catch {
      this.#enabled = false;
      this.#unread = started;
      this.logger.warn("mirror switch not read at start: off");
    }
  }

  async #start(started: Date): Promise<boolean> {
    const state = await this.#readState();
    if (state?.enabled !== true) return false;
    const last = state.heartbeatAt;
    // A sign of life in the future (the clock stepped back) is a gap too.
    if (last === null || Math.abs(started.getTime() - last.getTime()) > gapAfterMs) {
      this.noteFailure("gap", last !== null && last < started ? last : started);
      await this.flush();
    }
    return true;
  }

  /**
   * Reads the switch, records the failures counted since the last time and
   * then, while it is on, keeps the sign of life. The sign is written only
   * when nothing is left unrecorded, so a failure can never be lost behind a
   * fresh sign.
   */
  async refresh(): Promise<void> {
    this.#enabled = (await this.#readState())?.enabled === true;
    if (this.#enabled && this.#unread !== null) this.noteFailure("unread", this.#unread);
    this.#unread = null;
    await this.flush();
    if (this.#enabled && this.#failures === 0) await this.#beat();
  }

  /** The sign of life, under the same short limit as `#record`: a held row never holds up the job or the stop. */
  async #beat(): Promise<void> {
    await this.#db.transaction(async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = '${flushLimit}'`));
      await tx.update(mirrorState).set({ heartbeatAt: this.#now() });
    });
  }

  /**
   * Records the failed outbox writes (a count and since when) under its own
   * short limit. Every error is caught: the count then stays in memory for the
   * next try, the job and the stop. One at a time: a call waits for the ones
   * before it, so the stop and the job never pass a write still in flight.
   */
  flush(): Promise<void> {
    this.#recording = this.#recording.then(() => this.#record());
    return this.#recording;
  }

  async #record(): Promise<void> {
    const failures = this.#failures;
    if (failures === 0) return;
    const since = this.#since ?? this.#now();
    this.#failures = 0;
    this.#since = null;
    try {
      await this.#db.transaction(async (tx) => {
        await tx.execute(sql.raw(`SET LOCAL statement_timeout = '${flushLimit}'`));
        await tx.update(mirrorState).set({
          failedWrites: sql`${mirrorState.failedWrites} + ${failures}`,
          failedSince: sql`least(${mirrorState.failedSince}, ${since})`,
          heartbeatAt: this.#now(),
        });
        await tx.insert(mirrorLog).values({ event: "write_failed", count: failures });
      });
      this.logger.warn({ count: failures, code: this.#lastCode }, "mirror outbox writes failed");
    } catch {
      this.#failures += failures;
      this.#keepEarliest(since);
      this.logger.warn({ count: failures }, "mirror could not record failed outbox writes");
    }
  }
}
