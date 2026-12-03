import { hasCounts, types } from './line-forms.ts';

const spec = (members: string) =>
  members.split(' ').map((member) => member.split(':') as [string, string]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether `value` holds exactly the members `members` names and `besides`, each of its type. */
function membersOk(
  members: readonly (readonly [string, string])[],
  value: unknown,
  besides: string[],
) {
  if (!isRecord(value)) return false;
  const expected = [...besides, ...members.map(([name]) => name)];
  if (Object.keys(value).sort().join() !== expected.sort().join()) return false;
  return members.every(([name, type]) => {
    const member = value[name];
    return (
      (type.endsWith('?') && member === null) || shapes[type.replace('?', '')]?.(member) === true
    );
  });
}

const shapeOf = (members: string) => (value: unknown) => membersOk(spec(members), value, []);
const listOf = (members: string) => (value: unknown) =>
  Array.isArray(value) && value.every(shapeOf(members));
const countsOf = (names: string) => (value: unknown) => hasCounts(value, names.split(' '));
const matches = (pattern: RegExp) => (value: unknown) =>
  typeof value === 'string' && pattern.test(value);
const digest = matches(/^([0-9a-f]{64})?$/);
const cell = shapeOf('n:integer sha:digest');

/** The types a member of a line may have, beyond those of the whole export. */
const shapes: Record<string, (value: unknown) => boolean> = {
  ...types,
  tag: matches(/^[0-9a-f]{8}$/),
  day: matches(/^\d{4}-\d\d-\d\d$/),
  sha: matches(/^[0-9a-f]{64}$/),
  digest,
  cell: (value) => cell(value) && isRecord(value) && (value.n === 0) === (value.sha === ''),
  counts: countsOf('records locations duplicates visits trips events rejected'),
  pCounts: countsOf('device pending erasure day ingest gap lost'),
  sCounts: countsOf('day log'),
  reasons: (value) =>
    Array.isArray(value) &&
    value.every((item) => ['window', 'slot', 'late', 'loss'].includes(item)),
  state: (value) => ['live', 'removed', 'unknown'].includes(String(value)),
  mirrorLog: listOf('at:instant event:text count:integer'),
  sync: shapeOf(
    'readAt:instant at:instant created:integer updated:integer unchanged:integer skippedRemoved:integer skippedErased:integer mismatched:integer pendingDevices:integer',
  ),
  duties: shapeOf('erasures:duty destructions:duty rangeDeletions:duty'),
  duty: shapeOf('waiting:integer oldestAgeS:integer?'),
  devices: listOf('tag:tag personTag:tag removalWaiting:bool'),
  entries: listOf('sourceLogId:integer counts:counts?'),
};

/**
 * The lines of the report stream, a closed typed list (the comparer's note, section 5): the lines
 * production's side prints (`p.*`, a pipe, never a file) and the ones the shadow appends after them
 * (`s.*`). Each kind with its members and their types, `?` where a member may be null; a line
 * holds these members and `line`, no other, each of its type. Round 2 of the comparer builds
 * against one example of each in test/canonical-vectors.json (`lines`).
 *
 * Types: those of the whole export (uuid, instant, integer, bool, text), and `tag` (8 hex digits:
 * a device or a person named by SHA-256 of `trail-compare-device|` or `trail-compare-person|` and its
 * id), `day` (a UTC day, YYYY-MM-DD),
 * `sha` (64 lowercase hex digits), `cell` ({ n, sha }: the count and digest of one kind of record;
 * no records is 0 and "", else the digest), `counts` (the seven counts of an upload),
 * and the shapes spelled in `shapes`. An id is a `uuid` member, and only `p.device` and `p.day` have
 * one, the device's id where production's side must name what the shadow is asked about (a pipe):
 * no other line names an id, only tags.
 */
export const lineForms = {
  // Production's side. The first line is `p.head`, the last `p.end`.
  // `prefix` is the new prefix of surface 1 (0 when no row is judged yet), `log` the mirror_log
  // events of 90 days.
  'p.head': spec(
    'snapshotAt:instant slot:integer prefix:integer enabled:bool changedAt:instant heartbeatAt:instant? failedWrites:integer log:mirrorLog pendingRows:integer pendingBytes:integer oldestPendingAgeS:integer?',
  ),
  // One per device of production: its id (for the shadow's questions) and tag (for every file).
  'p.device': spec(
    'deviceId:uuid tag:tag app:text createdAt:instant updatedAt:instant presetNull:bool undelivered:integer setAside:integer uploadsToday:integer uploadsYesterday:integer',
  ),
  // One per device id that has undelivered rows and no device of production: the device's tag.
  'p.pending': spec('tag:tag rows:integer'),
  // One per person with an erasure production has not yet delivered: the person's tag (the shadow
  // is asked nothing by it) and `rows`, the undelivered erase_person rows of it. The judge holds
  // the shadow's devices whose `personTag` is this tag as lagging until delivery.
  'p.erasure': spec('personTag:tag rows:integer'),
  // One per planned device-day, once: (tag, day) is its name, `reasons` why it is planned,
  // `positionsKept` the positions without those of a lost upload's window (null: no such upload).
  'p.day': spec(
    'deviceId:uuid tag:tag day:day reasons:reasons positions:cell visits:cell trips:cell events:cell positionsKept:cell?',
  ),
  // One per delivered or set-aside row of the span: exactly one of the two times is set. `logId` is
  // the row's production_log_id, `counts` production's ingest log row of it (null: none).
  'p.ingest': spec(
    'seq:integer tag:tag logId:integer? createdAt:instant deliveredAt:instant? setAsideAt:instant? outcome:text? answerSha:sha? peerAnswerSha:sha? refusals:integer counts:counts?',
  ),
  // A run of seq numbers of the span missing from the snapshot, both ends included.
  'p.gap': spec('from:integer to:integer'),
  // One per upload production stored and never queued (section 4.1).
  'p.lost': spec('logId:integer tag:tag receivedAt:instant counts:counts'),
  // The number of lines of each kind between `p.head` and itself.
  'p.end': spec('counts:pCounts'),
  // The shadow's side, in this order: `s.head`, `s.devices`, one `s.day` for each `p.day` (in its
  // order, named by the same tag and day; no device id), the `s.log` batches, `s.end`; or, instead
  // of all of them after the echo, one `s.error`.
  's.head': spec('seeded:bool snapshotAt:instant? sync:sync? duties:duties'),
  // Each live device by its tag and the tag of its person (`personTag` as in `p.erasure`).
  's.devices': spec('devices:devices'),
  's.day': spec(
    'tag:tag day:day state:state ahead:bool positions:cell visits:cell trips:cell events:cell',
  ),
  // At most 168 entries, each id of `p.ingest` and `p.lost` once; `counts` null: the shadow holds none.
  's.log': spec('entries:entries'),
  's.end': spec('counts:sCounts'),
  's.error': spec('code:text'),
} as const;

export type LineKind = keyof typeof lineForms;

/** Whether a name is one of the stream's kinds of line. */
export const isLineKind = (name: unknown): name is LineKind =>
  typeof name === 'string' && Object.hasOwn(lineForms, name);

/** Whether a parsed line has the members and types of its kind. */
export const lineOk = (kind: LineKind, line: unknown) => membersOk(lineForms[kind], line, ['line']);
