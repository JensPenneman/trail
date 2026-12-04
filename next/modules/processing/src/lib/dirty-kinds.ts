/** Why a range is dirty: a live upload, a repair, or the backfill of history. */
export const dirtyKinds = ['live', 'repair', 'backfill'] as const;
