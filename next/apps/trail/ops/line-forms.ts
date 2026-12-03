import { Refusal } from './refusal.ts';

/**
 * The form of the whole export's lines, exactly the comparer's note (6.1): for each kind its members
 * and their types, `?` where a member may be null. A line holds these members and no other.
 */
const spec = (members: string) =>
  members.split(' ').map((member) => member.split(':') as [string, string]);

const form = {
  state: spec(
    'snapshotAt:instant enabled:bool changedAt:instant heartbeatAt:instant? failedWrites:integer',
  ),
  person: spec('personId:uuid timeZone:text'),
  device: spec('deviceId:uuid personId:uuid app:text pendingPreset:text?'),
  position: spec(
    'deviceId:uuid recordedAt:instant lat:number lon:number altitude:number? speed:number? course:number? horizontalAccuracy:number? verticalAccuracy:number? speedAccuracy:number? courseAccuracy:number? motion:texts batteryLevel:number? batteryState:text? wifi:text? extra:json?',
  ),
  visit: spec(
    'deviceId:uuid recordedAt:instant arrivedAt:instant? departedAt:instant? lat:number lon:number horizontalAccuracy:number? extra:json?',
  ),
  trip: spec(
    'deviceId:uuid startedAt:instant endedAt:instant mode:text distanceM:number? durationS:number? steps:integer? stoppedAutomatically:bool startLocation:json? endLocation:json? extra:json?',
  ),
  event: spec('deviceId:uuid recordedAt:instant action:text lat:number? lon:number? extra:json?'),
  reject: spec('deviceId:uuid receivedAt:instant reason:text record:json?'),
  log: spec('sourceLogId:integer deviceId:uuid receivedAt:instant counts:json'),
  outbox: spec('outboxId:uuid kind:kind'),
  end: spec('counts:json'),
} as const;

const counted = {
  log: ['records', 'locations', 'duplicates', 'visits', 'trips', 'events', 'rejected'],
  end: ['person', 'device', 'position', 'visit', 'trip', 'event', 'reject', 'log', 'outbox'],
} as const;

/** The two exports: the whole one (the import) and the directory one (the sync: people and devices only). */
const exports = {
  whole: { form, counted },
  directory: {
    form: {
      state: spec('snapshotAt:instant'),
      person: form.person,
      device: form.device,
      end: form.end,
    },
    counted: { end: ['person', 'device'] },
  },
} as const;
type Export = keyof typeof exports;

const isInteger = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

/** The kind a parsed line names, if it is one of the export's. */
function kindOf(line: Record<string, unknown>, which: Export = 'whole'): string | undefined {
  const kind = line.line;
  return typeof kind === 'string' && Object.hasOwn(exports[which].form, kind) ? kind : undefined;
}

/** Whether the members of a line are exactly those of its kind, each of its type. */
function formOk(kind: string, line: Record<string, unknown>, which: Export = 'whole'): boolean {
  const members: readonly (readonly [string, string])[] =
    exports[which].form[kind as keyof (typeof exports)[Export]['form']];
  if (
    Object.keys(line).sort().join() !== ['line', ...members.map(([name]) => name)].sort().join()
  ) {
    return false;
  }
  const countNames: readonly string[] | undefined =
    exports[which].counted[kind as keyof (typeof exports)[Export]['counted']];
  return (
    members.every(([name, type]) => {
      const nullable = type.endsWith('?');
      const value = line[name];
      return (nullable && value === null) || types[type.replace('?', '')]?.(value) === true;
    }) &&
    (countNames === undefined || hasCounts(line.counts, countNames))
  );
}

export const types: Record<string, (value: unknown) => boolean> = {
  // Version 4 or 7, the ones keelwerk takes as row ids
  uuid: (value) =>
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value),
  instant: (value) =>
    typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value),
  number: (value) => typeof value === 'number' && Number.isFinite(value),
  integer: isInteger,
  bool: (value) => typeof value === 'boolean',
  text: (value) => typeof value === 'string',
  texts: (value) => Array.isArray(value) && value.every((item) => typeof item === 'string'),
  kind: (value) =>
    ['ingest', 'delete_range', 'delete_device', 'erase_person'].includes(String(value)),
  json: (value) => value !== undefined,
};

/** Whether `counts` names exactly the given counters, each a whole number. */
export const hasCounts = (counts: unknown, names: readonly string[]) =>
  typeof counts === 'object' &&
  counts !== null &&
  !Array.isArray(counts) &&
  Object.keys(counts).sort().join() === [...names].sort().join() &&
  Object.values(counts).every(isInteger);

/**
 * Reads one line of an export: its text parsed (by `parse`), its kind one of the export's and its
 * members exactly those of the kind, each of its type. A refusal names the kind of line and its
 * number, never a value.
 */
export function readLine(
  text: string,
  number: number,
  which: Export = 'whole',
  parse: (text: string) => unknown = JSON.parse,
) {
  let parsed: unknown;
  try {
    parsed = parse(text);
  } catch {
    throw new Refusal('malformed', { kind: '?', number });
  }
  const line =
    typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  const kind = kindOf(line, which);
  if (kind === undefined) throw new Refusal('unknown_kind', { kind: '?', number });
  const at = { kind, number };
  if (!formOk(kind, line, which)) throw new Refusal('bad_form', at);
  return { kind, line, at };
}

/** Whether a line of the order `order` breaks the order of the export: it comes after `end`, a `state` is not the first line, or the kind is earlier than the one before (a second `state` or `end` too). */
export const outOfOrder = (
  number: number,
  kind: string,
  order: number,
  before: number,
  ended: boolean,
) =>
  ended ||
  (number === 1) !== (kind === 'state') ||
  order < before ||
  (order === before && (kind === 'state' || kind === 'end'));

/** The members that hold JSON the shadow stores as it is read (every other number of a line is a plain column). */
export const storedJson = new Set(
  Object.values(form).flatMap((members) =>
    members.filter(([, type]) => type.startsWith('json')).map(([name]) => name),
  ),
);
