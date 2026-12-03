import { type Call, codeOf } from './call.ts';
import { budgetOf, follow, type Run } from './follow.ts';

/** What `tracks.mirrorDuties` counts as waiting (it answers more). */
interface Owed {
  readonly erasuresWaiting: number;
  readonly destructionsWaiting: number;
  readonly rangeDeletionsWaiting: number;
}
interface Scan {
  readonly deviceId?: string;
  readonly through?: number;
  readonly after?: string;
}
interface Due {
  readonly requests: readonly { readonly personId: string; readonly commandId: string }[];
  readonly next?: string;
}

/** What a pass did, as counts and failure codes only: no id, no value. */
export interface PassSummary {
  rechecked: number;
  owed?: { erasures: number; destructions: number; rangeDeletions: number };
  purges: number;
  scans: number;
  asked: number;
  failed: string[];
}

/**
 * One pass of the duties of a tenant, as the in-process operator (the worker's, or a hand run's):
 * the devices a sync left for a second look are looked at first (its failure ends nothing else),
 * so that a removal it unpurges is purged in this pass; what production's deletions still owe is read; the rows of removed devices are purged, the
 * deletions of range carried out, and, only when no removal waits for its purge any more, the
 * erasures asked, each under its request's own command id. A duty that has nothing waiting makes no
 * call. A duty ends at its first failure, at a call that gets nowhere, or when it has spent its
 * time; the next one still runs, and the next pass goes on where this one stopped, since every call
 * is idempotent. Never throws.
 */
export async function passOfTenant(call: Call, run: Run): Promise<PassSummary> {
  const summary: PassSummary = { rechecked: 0, purges: 0, scans: 0, asked: 0, failed: [] };
  const read = () => call('tracks.mirrorDuties', {}) as Promise<Owed>;
  /** Runs a duty: its failure ends it only, its code kept; answers whether it ran to its end. */
  const duty = async (work: () => Promise<boolean>) => {
    try {
      return await work();
    } catch (error) {
      summary.failed.push(codeOf(error) ?? 'failed');
      return false;
    }
  };
  const purge = () =>
    // A purge call has no position and each one makes progress: its input is only the number of the call.
    follow(
      0,
      async () => {
        summary.purges += 1;
        return (await call('tracks.purgeRemoved', {})) as { remaining: boolean };
      },
      (answer, n) => (answer.remaining ? n + 1 : undefined),
      budgetOf(run),
    );
  const scan = () =>
    follow<Scan, Scan>(
      {},
      async (input) => {
        summary.scans += 1;
        return (await call('tracks.applyRangeDeletions', input)) as Scan;
      },
      // The answer holds where the scan goes on; an answer without a device ends a scan (then the next device is picked) or finds none.
      (answer, input) => {
        if (answer.deviceId !== undefined) return answer;
        return input.deviceId === undefined ? undefined : {};
      },
      budgetOf(run),
    );
  const erase = async () => {
    // A request's erasure is accepted, not finished: the person stays live and due until the worker has erased it.
    if ((await read()).destructionsWaiting > 0) return false;
    const over = budgetOf(run);
    return follow<{ after?: string }, Due>(
      {},
      async (input) => {
        const page = (await call('tracks.erasuresDue', input)) as Due;
        for (const { personId, commandId } of page.requests) {
          if (over()) break;
          summary.asked += 1;
          try {
            await call(
              'core.eraseSubject',
              { subjectId: personId, reason: 'subjectRequest' },
              { commandId, prefer: 'async' },
            );
          } catch (error) {
            summary.failed.push(codeOf(error) ?? 'failed');
          }
        }
        return page;
      },
      (page) => (page.next === undefined ? undefined : { after: page.next }),
      over,
    );
  };
  await duty(async () => {
    const answer = (await call('tracks.recheckRemovals', {})) as { rechecked: number };
    summary.rechecked = answer.rechecked;
    return true;
  });
  let owed: Owed;
  try {
    owed = await read();
  } catch (error) {
    summary.failed.push(codeOf(error) ?? 'failed');
    return summary;
  }
  summary.owed = {
    erasures: owed.erasuresWaiting,
    destructions: owed.destructionsWaiting,
    rangeDeletions: owed.rangeDeletionsWaiting,
  };
  const purged = owed.destructionsWaiting === 0 || (await duty(purge));
  if (owed.rangeDeletionsWaiting > 0) await duty(scan);
  if (purged && owed.erasuresWaiting > 0) await duty(erase);
  return summary;
}
