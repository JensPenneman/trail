import type { MirrorKind } from './mirror-kinds.ts';

/** Every member a message of production can carry beyond its common ones, with its type once decoded. */
export interface MemberTypes {
  readonly deviceId: string;
  readonly protocol: string;
  readonly payload: string;
  readonly receivedAt: Temporal.Instant;
  readonly productionLogId: bigint;
  readonly answerSha256: string;
  readonly rangeFrom: Temporal.Instant;
  readonly rangeTo: Temporal.Instant;
}

export type Member = keyof MemberTypes;

/**
 * The one table of members per kind: what production always sets for a kind, and what it sometimes
 * sets (a member of neither list it never sets). `MirrorChange` and `hasMembersOfKind` both read it.
 */
export const mirrorMembers = [
  {
    kind: 'ingest',
    always: ['deviceId', 'protocol', 'payload', 'receivedAt', 'answerSha256'],
    sometimes: ['productionLogId'],
  },
  { kind: 'delete_range', always: ['deviceId', 'rangeFrom', 'rangeTo'], sometimes: [] },
  { kind: 'delete_device', always: ['deviceId'], sometimes: [] },
  { kind: 'erase_person', always: [], sometimes: [] },
] as const satisfies readonly {
  readonly kind: MirrorKind;
  readonly always: readonly Member[];
  readonly sometimes: readonly Member[];
}[];
