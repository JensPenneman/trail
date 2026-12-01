/** The comparer's note 6.1 as data: for each kind of line, its members in order, with their types. */

type Type = "instant" | "uuid" | "number" | "integer" | "bool" | "text" | "texts" | "json";

const spec = (members: string) =>
  members.split(" ").map((member) => {
    const [name = "", type = ""] = member.replace("?", "").split(":");
    return { name, type: type as Type, nullable: member.endsWith("?") };
  });

const position =
  "deviceId:uuid recordedAt:instant lat:number lon:number altitude:number? speed:number? course:number? horizontalAccuracy:number? verticalAccuracy:number? speedAccuracy:number? courseAccuracy:number? motion:texts batteryLevel:number? batteryState:text? wifi:text? extra:json?";
export const kinds: Record<string, ReturnType<typeof spec>> = {
  state: spec(
    "snapshotAt:instant enabled:bool changedAt:instant heartbeatAt:instant? failedWrites:integer",
  ),
  person: spec("personId:uuid timeZone:text"),
  device: spec("deviceId:uuid personId:uuid app:text pendingPreset:text?"),
  position: spec(position),
  visit: spec(
    "deviceId:uuid recordedAt:instant arrivedAt:instant? departedAt:instant? lat:number lon:number horizontalAccuracy:number? extra:json?",
  ),
  trip: spec(
    "deviceId:uuid startedAt:instant endedAt:instant mode:text distanceM:number? durationS:number? steps:integer? stoppedAutomatically:bool startLocation:json? endLocation:json? extra:json?",
  ),
  event: spec("deviceId:uuid recordedAt:instant action:text lat:number? lon:number? extra:json?"),
  reject: spec("deviceId:uuid receivedAt:instant reason:text record:json?"),
  log: spec("sourceLogId:integer deviceId:uuid receivedAt:instant counts:json"),
  outbox: spec("outboxId:uuid kind:text"),
  end: spec("counts:json"),
};

const matches: Record<Type, (value: unknown) => boolean> = {
  instant: (v) => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v),
  uuid: (v) =>
    typeof v === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v),
  number: (v) => typeof v === "number" && Number.isFinite(v),
  integer: (v) => Number.isInteger(v),
  bool: (v) => typeof v === "boolean",
  text: (v) => typeof v === "string",
  texts: (v) => Array.isArray(v) && v.every((item) => typeof item === "string"),
  json: () => true,
};

const logCounts = "records locations duplicates visits trips events rejected".split(" ");
const endCounts = "person device position visit trip event reject log outbox".split(" ");

/** The form of the whole export, and of the directory export (a shorter state and end). */
export const whole = { kinds, counts: endCounts };
export const directory = {
  kinds: { ...kinds, state: spec("snapshotAt:instant") },
  counts: ["person", "device"],
};

/** What is wrong with one parsed line against the note: its members, their order, their types. */
export function problems(line: Record<string, unknown>, form = whole): string[] {
  const kind = String(line["line"]);
  const members = form.kinds[kind];
  if (members === undefined) return [`unknown line ${kind}`];
  const found = Object.keys(line).join();
  if (found !== ["line", ...members.map((member) => member.name)].join()) {
    return [`${kind}: members ${found}`];
  }
  const countKeys = kind === "end" ? form.counts : kind === "log" ? logCounts : null;
  const counts = Object.entries((line["counts"] ?? {}) as Record<string, unknown>);
  const wrongCounts =
    countKeys !== null &&
    (counts.map(([key]) => key).join() !== countKeys.join() ||
      !counts.every(([, count]) => Number.isInteger(count)));
  return [
    ...(wrongCounts ? [`${kind}: counts`] : []),
    ...members.flatMap(({ name, type, nullable }) => {
      const value = line[name];
      return (nullable && value === null) || matches[type](value) ? [] : [`${kind}.${name}`];
    }),
  ];
}

/** The members the note allows to be null, by kind. */
export const nullables = (kind: string): string[] =>
  (kinds[kind] ?? []).filter((member) => member.nullable).map((member) => member.name);
