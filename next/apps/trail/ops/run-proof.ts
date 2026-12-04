import { randomBytes } from 'node:crypto';
import { type CallWith, codeOf, enterTenant, inTenant } from '../duties/call.ts';
import { startOperator, tenantOfDomain } from './operator.ts';
import { importMadeUp, madeUpIds, proofKeyId, proofMessages } from './proof-data.ts';
import { archiveLeftovers } from './proof-leftovers.ts';
import { type Post, postToApp } from './proof-post.ts';
import { erasureCommandId, receiptCompleted } from './proof-receipt.ts';
import { numbersOf, type Progress, reached, stages } from './proof-stages.ts';
import { Refusal } from './refusal.ts';

type Status = Record<string, number | boolean | undefined>;
interface Row {
  readonly id: string;
  readonly name: string;
  readonly placement?: string;
  readonly backendId?: string;
}
interface Deps {
  start?: typeof startOperator;
  post?: Post;
  wait?: () => Promise<void>;
  now?: () => Temporal.Instant;
}
type Made = Awaited<ReturnType<typeof makeTenant>>;

/** A check a minute and 30 minutes at most for a stage: three ticks of the pass (one every 10 minutes). */
const waits = 30;
const aMinute = () => new Promise<void>((resolve) => setTimeout(resolve, 60 * 1000));

/** The proof's own backend (at the real tenant's placement, a random key sealed into it) and its tenant, under a made-up host name. */
async function makeTenant(call: CallWith, realId: string) {
  const query = (action: string, input: object) =>
    call(action, input, {}) as Promise<{ items: Row[] }>;
  const tenants = (await query('core.tenant.query', {})).items;
  const backends = (await query('core.backend.query', { includeArchived: true })).items;
  const realBackend = tenants.find((tenant) => tenant.id === realId)?.backendId;
  const placement = backends.find((backend) => backend.id === realBackend)?.placement;
  if (placement === undefined) throw new Refusal('no_tenant');
  const name = `proof-${backends.filter((backend) => backend.name.startsWith('proof-')).length + 1}`;
  const host = `${name}-${randomBytes(4).toString('hex')}`;
  const key = randomBytes(32);
  const config = { tracks: { mirrorKey: key.toString('base64'), mirrorKeyId: proofKeyId } };
  const backend = (await call(
    'core.backend.create',
    { name, app: 'trail', placement, config },
    {},
  )) as { id: string };
  const tenant = (await call(
    'core.tenant.create',
    { backendId: backend.id, name: 'proof', domains: [host] },
    {},
  )) as { id: string };
  return { id: tenant.id, host, key, name };
}

/** What happens in the proof's tenant: the made-up import, the seed mark, then each duty alone: its messages posted, its counts waited for. */
async function actIn(
  call: CallWith,
  made: Made,
  env: Record<string, string | undefined>,
  deps: Deps,
  progress: Progress,
  ids: ReturnType<typeof madeUpIds>,
  sent: string[],
) {
  const now = deps.now ?? Temporal.Now.instant;
  const here = (action: string, input: unknown) => call(action, input, inTenant(made.id));
  await enterTenant(call, made.id, 'proof');
  await importMadeUp(here, ids);
  await here('tracks.markSeeded', { snapshotAt: now() });
  const post = deps.post ?? postToApp(Number(env.PORT ?? 3000));
  for (const stage of stages) {
    progress.stage = stage.name;
    const started = now().epochMilliseconds;
    for (const message of stage.messages(proofMessages(made.key, ids, now()))) {
      sent.push((JSON.parse(message) as { outboxId: string }).outboxId);
      const answer = (await post(message, { host: made.host, tenantId: made.id })) as {
        outcome?: string;
      };
      if (answer.outcome !== 'applied') throw new Refusal('not_applied');
    }
    // The erasure counts as carried out when its receipt, which the worker's pass opened, is completed.
    const erasure =
      stage.name === 'erasure' ? await erasureCommandId(here, ids.personId) : undefined;
    for (let check = 0; ; check += 1) {
      progress.counts = numbersOf(
        (await here('tracks.seedStatus', {})) as object,
        (await here('tracks.mirrorDuties', {})) as object,
      );
      if (
        reached(stage, progress.counts) &&
        (erasure === undefined || (await receiptCompleted(here, made.id, erasure)))
      )
        break;
      if (check === waits) throw new Refusal('not_finished');
      await (deps.wait ?? aMinute)();
    }
    const seconds = Math.round((now().epochMilliseconds - started) / 1000);
    progress.done.push({ stage: stage.name, seconds, counts: progress.counts });
  }
}

/** Whether the real tenant is as it was: its whole status on a shadow not yet marked; on a marked one, which takes deliveries all the while, the seed's row and the import's record, and none of the proof's ids loads. */
async function realKept(
  call: CallWith,
  realId: string,
  before: Status,
  after: Status,
  ids: string[],
) {
  if (before.seeded !== true) return JSON.stringify(after) === JSON.stringify(before);
  const seed = (status: Status) =>
    JSON.stringify([
      status.seeded,
      status.seededSnapshotAt,
      status.recordedAt,
      status.recordedCounts,
    ]);
  const { known } = (await call('tracks.knownIds', { ids }, inTenant(realId))) as {
    known: number;
  };
  return seed(after) === seed(before) && known === 0;
}

/**
 * The proof of the pass, on the deployed shadow, after a complete import (it refuses otherwise),
 * before the shadow is marked as seeded or after it. On a marked shadow it starts only when the real
 * tenant has no duty waiting, and the real tenant, which goes on taking deliveries, must keep its
 * seed row and its import record, and none of the proof's ids may load in it. In a backend, tenant and key of its own (never the real
 * key) it imports a made-up person with two devices and one hour row, marks that tenant seeded and
 * posts the messages of production to the app's own listener, one duty after the other: an upload
 * (with a canary Wi-Fi name) and the deletion of a range, then the deletion of a device, then the
 * erasure of the person. After each it waits, without acting, until the counts show that duty
 * carried out by the app's worker, for three ticks of the pass at most; else it fails and names the
 * stage. It first archives the tenants an earlier proof left (`proof-leftovers.ts`), and archives its own either way and never tries again. The real tenant's counts must
 * come out as they went in (on a shadow not yet marked: whole). Prints one line of numbers (the counts and the seconds each stage
 * took), and exits 1 unless it passes.
 */
export async function runProof(
  env: Record<string, string | undefined>,
  print: (text: string) => void,
  deps: Deps = {},
): Promise<number> {
  let operator: Awaited<ReturnType<typeof startOperator>> | undefined;
  try {
    operator = await (deps.start ?? startOperator)(env);
    const { call } = operator;
    const realId = await tenantOfDomain(call, env.TRAIL_TENANT_DOMAIN);
    await enterTenant(call, realId, 'proof');
    await archiveLeftovers(call, realId);
    const real = () => call('tracks.seedStatus', {}, inTenant(realId)) as Promise<Status>;
    const before = await real();
    if (before.recordedAt === undefined) throw new Refusal('not_recorded');
    if (before.seeded === true) {
      const owed = (await call('tracks.mirrorDuties', {}, inTenant(realId))) as Status;
      const waiting = ['erasuresWaiting', 'destructionsWaiting', 'rangeDeletionsWaiting'];
      if (waiting.some((name) => owed[name] !== 0)) throw new Refusal('duties_waiting');
    }
    const made = await makeTenant(call, realId);
    const progress: Progress = { counts: {}, done: [] };
    const ids = madeUpIds();
    const sent: string[] = [];
    let code: string | undefined;
    try {
      await actIn(call, made, env, deps, progress, ids, sent);
    } catch (error) {
      code = codeOf(error) ?? 'failed';
    } finally {
      await call('core.tenant.archive', { id: made.id }, {});
    }
    const realUnchanged = await realKept(call, realId, before, await real(), [
      ...Object.values(ids),
      ...sent,
    ]);
    const pass = code === undefined && realUnchanged;
    print(
      JSON.stringify({
        proof: pass ? 'pass' : 'fail',
        backend: made.name,
        code,
        stage: code === undefined ? undefined : progress.stage,
        realUnchanged,
        counts: progress.counts,
        stages: progress.done,
      }),
    );
    return pass ? 0 : 1;
  } catch (error) {
    print(JSON.stringify({ proof: 'fail', code: codeOf(error) ?? 'failed' }));
    return 1;
  } finally {
    await operator?.stop();
  }
}
