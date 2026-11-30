import type { MirrorKind } from './mirror-kinds.ts';

type Member = 'deviceId' | 'protocol' | 'payload' | 'receivedAt' | 'rangeFrom' | 'rangeTo';

/** Whether a message carries the members its kind needs; an erasure names no device. */
export function hasMembersOfKind(
  message: { readonly kind: MirrorKind } & Readonly<Partial<Record<Member, unknown>>>,
): boolean {
  const present = (name: Member): boolean => message[name] !== undefined;
  switch (message.kind) {
    case 'ingest':
      return (['deviceId', 'protocol', 'payload', 'receivedAt'] as const).every(present);
    case 'delete_range':
      return (['deviceId', 'rangeFrom', 'rangeTo'] as const).every(present);
    case 'delete_device':
      return present('deviceId');
    case 'erase_person':
      return !present('deviceId');
  }
}
