import type { Id } from '@keelwerk/core';
import type { MemberTypes, mirrorMembers } from './mirror-members.ts';

interface Common {
  readonly outboxId: Id<'tracks.mirrorDelivery'>;
  readonly personId: Id<'people.person'>;
}

type ChangeOf<Entry> = Entry extends {
  readonly kind: infer Kind;
  readonly always: readonly (infer Always extends keyof MemberTypes)[];
  readonly sometimes: readonly (infer Sometimes extends keyof MemberTypes)[];
}
  ? Common & { readonly kind: Kind } & {
      readonly [Name in Always]: MemberTypes[Name];
    } & {
      readonly [Name in Sometimes]?: MemberTypes[Name] | undefined;
    }
  : never;

/**
 * An authentic, seeded message with the members its kind needs, as `hasMembersOfKind` lets it
 * through. The members of each kind come from the table of `mirrorMembers`: the ones production always
 * sets are required, the ones it sometimes sets are optional.
 */
export type MirrorChange = ChangeOf<(typeof mirrorMembers)[number]>;
