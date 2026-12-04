import type { Clock } from '@keelwerk/core';
import { clientOf } from './client-of.ts';

/** The most clients one limiter keeps a count for; a flood from more addresses pushes the oldest out. */
const mostClients = 10_000;

/**
 * A budget of `limit` requests per client in a window of `windowMs`, counted from the client's
 * first request in it, on the runtime's clock. `take` answers the seconds to wait when the budget
 * is spent, else undefined. In memory: one process counts its own clients.
 */
export function addressLimit(options: { limit: number; windowMs: number; clock: Clock }) {
  const counts = new Map<string, { start: number; used: number }>();
  return {
    take(address: string): number | undefined {
      const now = options.clock.now().epochMilliseconds;
      const client = clientOf(address);
      let entry = counts.get(client);
      if (entry === undefined || now - entry.start >= options.windowMs) {
        counts.delete(client);
        if (counts.size >= mostClients) {
          for (const [other, { start }] of counts) {
            if (now - start >= options.windowMs) counts.delete(other);
          }
        }
        if (counts.size >= mostClients) {
          const [oldest] = counts.keys();
          if (oldest !== undefined) counts.delete(oldest);
        }
        entry = { start: now, used: 0 };
        counts.set(client, entry);
      }
      entry.used += 1;
      return entry.used > options.limit
        ? Math.ceil((entry.start + options.windowMs - now) / 1000)
        : undefined;
    },
  };
}
