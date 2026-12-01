import type { MirrorKind } from './mirror-kinds.ts';

type Member =
  | 'deviceId'
  | 'protocol'
  | 'payload'
  | 'receivedAt'
  | 'productionLogId'
  | 'answerSha256'
  | 'rangeFrom'
  | 'rangeTo';

const members: readonly Member[] = [
  'deviceId',
  'protocol',
  'payload',
  'receivedAt',
  'productionLogId',
  'answerSha256',
  'rangeFrom',
  'rangeTo',
];

/** What production always sets for a kind, and what it sometimes sets (a member of neither list it never sets). */
function setsOf(kind: MirrorKind): { always: readonly Member[]; sometimes: readonly Member[] } {
  switch (kind) {
    case 'ingest':
      return {
        always: ['deviceId', 'protocol', 'payload', 'receivedAt', 'answerSha256'],
        sometimes: ['productionLogId'],
      };
    case 'delete_range':
      return { always: ['deviceId', 'rangeFrom', 'rangeTo'], sometimes: [] };
    case 'delete_device':
      return { always: ['deviceId'], sometimes: [] };
    case 'erase_person':
      return { always: [], sometimes: [] };
  }
}

/** Whether a message carries exactly the members production sets for its kind: each one it always sets, none it never sets. */
export function hasMembersOfKind(
  message: { readonly kind: MirrorKind } & Readonly<Partial<Record<Member, unknown>>>,
): boolean {
  const { always, sometimes } = setsOf(message.kind);
  return members.every((name) =>
    message[name] !== undefined
      ? always.includes(name) || sometimes.includes(name)
      : !always.includes(name),
  );
}
