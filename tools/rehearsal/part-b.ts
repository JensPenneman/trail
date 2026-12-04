import { backlog, finish } from "./b-backlog.ts";
import { drain, range } from "./b-drain.ts";
import { erase, keep, later } from "./b-later.ts";
import { steps as b9 } from "./b9-command.ts";
import { end, leave, main } from "./part.ts";
import { build, source } from "./prepare.ts";
import { history, on, stack } from "./prepare-on.ts";
import { makeEnv } from "./real.ts";
import { NotComplete, type Step } from "./step.ts";
import { exportStep, importStep } from "./transfer.ts";

/** B7 is not built (round 2), so part B stops there: this step and every one after it print the line and end, nothing torn down. */
const notDone = (step: Step): Step => ({
  ...step,
  run: async () => {
    throw new NotComplete("not complete: B7 not carried out");
  },
});

export const steps: Step[] = [
  build,
  source,
  history,
  stack,
  on,
  exportStep,
  importStep,
  backlog,
  finish,
  drain,
  range,
  notDone({ name: "b7", locked: false, limitS: 60, run: async () => ({}) }),
  ...[later, ...b9(), keep, erase].map(notDone),
  end,
];

if (import.meta.main)
  leave(await main(steps, process.argv.slice(2), await makeEnv("b", process.argv)));
