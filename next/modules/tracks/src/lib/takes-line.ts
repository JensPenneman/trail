import type { StandardSchemaV1 } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';

/** The input shape of an action of another module (the framework keeps it on the action's `spec`). */
const inputOf = (action: object) => (action as { spec: { input: StandardSchemaV1 } }).spec.input;

const shapes = {
  person: inputOf(people.actions.importPerson),
  device: inputOf(devices.actions.importDevice),
};

/** Whether the import's own action for this kind of line takes it: the action's input shape judges, no rule is copied. */
export function takesLine(kind: keyof typeof shapes, line: Record<string, unknown>): boolean {
  const { issues } = shapes[kind]['~standard'].validate(line) as { issues?: unknown };
  return issues === undefined;
}
