import { instantCodec } from '@keelwerk/core/wire';

const kinds = ['ingest', 'delete_range', 'delete_device', 'erase_person'];
const texts = ['keyId', 'sentAt', 'outboxId', 'kind', 'personId', 'mac'];
const nullableTexts = [
  'deviceId',
  'protocol',
  'payload',
  'receivedAt',
  'answerSha256',
  'rangeFrom',
  'rangeTo',
];
const members = [...texts, ...nullableTexts, 'v', 'productionLogId'];
const instants = ['sentAt', 'receivedAt', 'rangeFrom', 'rangeTo'];

/** An instant in the text production prints (`toISOString`): one that renders back differently is no message of production. */
function instantOf(text: string): Temporal.Instant | undefined {
  try {
    const instant = Temporal.Instant.from(text);
    return instantCodec.toWire(instant) === text ? instant : undefined;
  } catch {
    return undefined;
  }
}

/** The wire members of a message as their typed input: a wide integer as `bigint`, an instant as `Temporal.Instant`. */
function typedOf(name: string, value: unknown): unknown {
  if (instants.includes(name)) return instantOf(value as string);
  return name === 'productionLogId' ? BigInt(value as number) : value;
}

/**
 * Reads the body of a mirror message strictly (wire format of production): UTF-8 without errors, one
 * JSON object with exactly the 15 members, each of its type, no nullable member empty. Answers the
 * typed input of `tracks.mirrorApply` (absent members left out), or undefined for anything else.
 * The text is never kept or quoted: a parse error can hold a piece of the body.
 */
export function readMirrorMessage(bytes: Uint8Array): Record<string, unknown> | undefined {
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  const wire = body as Record<string, unknown>;
  const names = Object.keys(wire);
  const isText = (name: string): boolean => typeof wire[name] === 'string';
  const valid =
    names.length === members.length &&
    members.every((name) => names.includes(name)) &&
    wire.v === 1 &&
    texts.every(isText) &&
    kinds.includes(wire.kind as string) &&
    /^[0-9a-f]{64}$/.test(wire.mac as string) &&
    nullableTexts.every((name) => wire[name] === null || (isText(name) && wire[name] !== '')) &&
    (wire.productionLogId === null || Number.isSafeInteger(wire.productionLogId));
  if (!valid) return undefined;
  const input: Record<string, unknown> = {};
  for (const name of members) {
    if (wire[name] === null) continue;
    const typed = typedOf(name, wire[name]);
    if (typed === undefined) return undefined;
    input[name] = typed;
  }
  return input;
}
