import pg from "pg";

/**
 * Records the statements of every transaction that contains `marker`, for
 * as long as the returned function has not been called: one list of SQL texts
 * per transaction, in the order the transactions ended. Parameters are not
 * recorded (they would carry made-up coordinates and ids, which differ per run).
 */
export function recordTransactions(marker: RegExp): () => string[][] {
  const original = pg.Client.prototype.query;
  const open = new WeakMap<object, string[]>();
  const done: string[][] = [];
  const spy = function (this: pg.Client, ...args: unknown[]) {
    const first = args[0];
    const text = typeof first === "string" ? first : (first as { text?: string } | null)?.text;
    if (text !== undefined) {
      const key = text.trim().toLowerCase();
      if (key === "begin") open.set(this, []);
      else if (key === "commit" || key === "rollback") {
        const statements = open.get(this);
        open.delete(this);
        if (key === "commit" && statements?.some((s) => marker.test(s))) done.push(statements);
      } else open.get(this)?.push(text);
    }
    return (original as (...a: unknown[]) => unknown).apply(this, args);
  };
  pg.Client.prototype.query = spy as typeof original;
  return () => {
    pg.Client.prototype.query = original;
    return done;
  };
}
