import type { Env } from "./step.ts";
import { Fail } from "./step.ts";

const mib = 1024 * 1024;
const script = [
  "echo peak $(cat /sys/fs/cgroup/memory.peak)",
  'grep -E "^(anon|shmem) " /sys/fs/cgroup/memory.stat',
  'grep -E "^oom_kill " /sys/fs/cgroup/memory.events',
  'grep -E "^(nr_throttled|usage_usec) " /sys/fs/cgroup/cpu.stat',
].join("; ");

/** One reading of a container's cgroup (memory.peak, anon, shmem, oom_kill, throttling, cpu time); a missing figure stops the part. */
export interface Cgroup {
  peak: number;
  anon: number;
  shmem: number;
  oom_kill: number;
  nr_throttled: number;
  usage_usec: number;
}

async function cgroup(env: Env, container: string): Promise<Cgroup> {
  const run = await env.docker.inContainer(container, ["sh", "-c", script]);
  const found: Record<string, number> = {};
  for (const line of run.stdout.split("\n")) {
    const [key, value] = line.trim().split(/\s+/);
    if (key !== undefined && Number.isFinite(Number(value))) found[key] = Number(value);
  }
  const { peak, anon, shmem, oom_kill, nr_throttled, usage_usec } = found;
  if (
    [peak, anon, shmem, oom_kill, nr_throttled, usage_usec].some((figure) => figure === undefined)
  ) {
    throw new Fail("no_cgroup_figure");
  }
  return { peak, anon, shmem, oom_kill, nr_throttled, usage_usec } as Cgroup;
}

/** Samples the largest anon plus shmem of containers every 10 s; `stop` returns the figures of the step (MiB, counts, seconds), or throws the first sample that failed. */
export function sampler(env: Env, containers: Record<string, string>) {
  const largest: Record<string, number> = {};
  const pending: Promise<void>[] = [];
  let failure: unknown;
  const read = (short: string, container: string) =>
    cgroup(env, container).then((c) => {
      largest[short] = Math.max(largest[short] ?? 0, c.anon + c.shmem);
    });
  const cancel = env.every(10_000, () => {
    for (const [short, container] of Object.entries(containers))
      pending.push(
        read(short, container).catch((error: unknown) => {
          failure ??= error;
        }),
      );
  });
  return {
    async stop(): Promise<Record<string, number>> {
      cancel();
      await Promise.all(pending);
      if (failure !== undefined) throw failure;
      const out: Record<string, number> = {};
      for (const [short, container] of Object.entries(containers)) {
        const end = await cgroup(env, container);
        await read(short, container);
        out[`${short}PeakMiB`] = Math.round(end.peak / mib);
        out[`${short}AnonShmemMiB`] = Math.round((largest[short] ?? 0) / mib);
        out[`${short}OomKill`] = end.oom_kill;
        out[`${short}Throttled`] = end.nr_throttled;
        out[`${short}CpuS`] = Math.round(end.usage_usec / 1e6);
      }
      return out;
    },
  };
}
