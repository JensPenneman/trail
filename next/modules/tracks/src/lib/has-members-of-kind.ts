import type { MirrorChange } from './mirror-change.ts';
import type { MirrorKind } from './mirror-kinds.ts';
import { type Member, mirrorMembers } from './mirror-members.ts';

const kinds: readonly {
  readonly kind: MirrorKind;
  readonly always: readonly Member[];
  readonly sometimes: readonly Member[];
}[] = mirrorMembers;

const members = [...new Set(kinds.flatMap(({ always, sometimes }) => [...always, ...sometimes]))];

/**
 * Whether a message carries exactly the members production sets for its kind: each one it always
 * sets, none it never sets. A message that does is a `MirrorChange` of its kind, and the table of
 * `mirrorMembers` is the only place that says which members a kind has.
 */
export function hasMembersOfKind<
  Message extends { readonly kind: MirrorKind } & Readonly<Partial<Record<Member, unknown>>>,
>(message: Message): message is Message & MirrorChange {
  return kinds.some(
    ({ kind, always, sometimes }) =>
      kind === message.kind &&
      members.every((name) =>
        message[name] !== undefined
          ? always.includes(name) || sometimes.includes(name)
          : !always.includes(name),
      ),
  );
}
