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

const isInteger = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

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

/** The kind a parsed line names, if it is one of the export's; and whether its members are exactly those of the kind, each of its type. */
export function kindOf(line: Record<string, unknown>): string | undefined {
  const kind = line.line;
  return typeof kind === 'string' && Object.hasOwn(form, kind) ? kind : undefined;
}

export function formOk(kind: string, line: Record<string, unknown>): boolean {
  const members = form[kind as keyof typeof form];
  if (
    Object.keys(line).sort().join() !== ['line', ...members.map(([name]) => name)].sort().join()
  ) {
    return false;
  }
  const countNames = counted[kind as keyof typeof counted];
  return (
    members.every(([name, type]) => {
      const nullable = type.endsWith('?');
      const value = line[name];
      return (nullable && value === null) || types[type.replace('?', '')]?.(value) === true;
    }) &&
    (countNames === undefined || hasCounts(line.counts, countNames))
  );
}
