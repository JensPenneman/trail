import type { Facts } from "../../judge-facts.ts";
import { judgeRun } from "../../judge-run.ts";
import { emptyState, type State } from "../../judge-state.ts";
import { facts as madeFacts, type Scenario, stream } from "./stream.ts";

export const now = new Date("2026-12-05T10:45:00.000Z");
export const dutyLimitS = 93_600;

/** One run judged: the scenario's stream, facts that are quiet unless given, the state of the run before. */
export function judged(
  scenario: Scenario = {},
  state: State = emptyState(),
  at: Date = now,
  facts: Facts | null = madeFacts(),
) {
  return judgeRun({ text: stream(scenario), facts, state, now: at, dutyLimitS });
}

/** The classes of the run's differences, one entry per difference. */
export const classes = (run: ReturnType<typeof judged>) =>
  run.record.diffs.map((diff) => `${diff.kind}:${diff.class}`);
