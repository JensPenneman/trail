import type { Shadow } from './start-shadow.ts';

interface Step {
  readonly deviceId?: string;
  readonly through?: number;
  readonly after?: string;
}

/** The deletion pass as the duties worker runs it: scans until a call answers without a device; answers how many calls it took. */
export async function runPass(operator: Shadow['operator']): Promise<number> {
  let calls = 0;
  for (;;) {
    let step = (await operator.invoke('tracks.applyRangeDeletions', {})) as Step;
    calls += 1;
    if (step.deviceId === undefined) return calls;
    while (step.deviceId !== undefined) {
      step = (await operator.invoke('tracks.applyRangeDeletions', step as never)) as Step;
      calls += 1;
    }
  }
}
