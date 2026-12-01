const margin = 2 * 60 * 1000;

/**
 * What the `state` line of the export must show before a seed is taken in (each true when it holds):
 * production's mirror was on, for more than two minutes before the snapshot (the app reads the
 * switch every minute), with a sign of life of the app within two minutes of it and no failed
 * write, and the snapshot is not in the future.
 */
export function stateChecks(state: Record<string, unknown>, now: Temporal.Instant) {
  const at = (member: string) =>
    state[member] === null
      ? undefined
      : Temporal.Instant.from(String(state[member])).epochMilliseconds;
  const snapshot = at('snapshotAt') ?? 0;
  const heartbeat = at('heartbeatAt');
  return {
    enabled: state.enabled === true,
    failedWrites: state.failedWrites === 0,
    afterOn: snapshot - (at('changedAt') ?? snapshot) > margin,
    heartbeat: heartbeat !== undefined && Math.abs(snapshot - heartbeat) <= margin,
    notFuture: snapshot <= now.epochMilliseconds,
  };
}
