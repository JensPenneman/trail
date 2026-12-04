import { isRecord, membersOk, spec } from './member-form.ts';
import { Refusal } from './refusal.ts';

/**
 * The form of the export's lines: for each kind its members and their types, `?` where a member may
 * be null. A line holds these members and no other.
 */
const form = {
  state: spec('snapshotAt:instant'),
  person: spec(
    'personId:uuid timeZone:text email:text displayName:text isAdmin:bool preferences:object joinedAt:instant',
  ),
  device: spec(
    'deviceId:uuid personId:uuid app:text pendingPreset:text? name:text deviceKey:text tokenHash:hash tokenHint:text alertsEnabled:bool settingsAppliedAt:instant? lastSeenAt:instant? cache:object pointsTotal:integer',
  ),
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
  log: spec(
    'sourceLogId:integer deviceId:uuid receivedAt:instant counts:json source:text durationMs:integer userAgent:text?',
  ),
  modeOverride: spec(
    'deviceId:uuid kind:text fromAt:instant toAt:instant? mode:text source:text createdAt:instant revokedAt:instant?',
  ),
  end: spec('counts:json'),
} as const;

const counted: Partial<Record<keyof typeof form, readonly string[]>> = {
  log: ['records', 'locations', 'duplicates', 'visits', 'trips', 'events', 'rejected'],
  end: ['person', 'device', 'position', 'visit', 'trip', 'event', 'reject', 'log', 'modeOverride'],
};

const isHex = (text: string) => [...text].every((char) => '0123456789abcdef'.includes(char));
const isInteger = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

/** The kind a parsed line names, if it is one of the export's. */
function kindOf(line: Record<string, unknown>): string | undefined {
  const kind = line.line;
  return typeof kind === 'string' && Object.hasOwn(form, kind) ? kind : undefined;
}

/** Whether the members of a line are exactly those of its kind, each of its type. */
function formOk(kind: string, line: Record<string, unknown>): boolean {
  const members = form[kind as keyof typeof form];
  const countNames = counted[kind as keyof typeof form];
  return (
    membersOk(members, line, ['line'], types) &&
    (countNames === undefined || hasCounts(line.counts, countNames))
  );
}

const types: Record<string, (value: unknown) => boolean> = {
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
  json: (value) => value !== undefined,
  object: isRecord,
  // A SHA-256 as 64 lower-case hex digits, how the current app keeps a device's token
  hash: (value) => typeof value === 'string' && value.length === 64 && isHex(value),
};

/** Whether `counts` names exactly the given counters, each a whole number. */
const hasCounts = (counts: unknown, names: readonly string[]) =>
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
  const kind = kindOf(line);
  if (kind === undefined) throw new Refusal('unknown_kind', { kind: '?', number });
  const at = { kind, number };
  if (!formOk(kind, line)) throw new Refusal('bad_form', at);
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
