/** The four kinds of change production sends (wire format of production). */
export const mirrorKinds = ['ingest', 'delete_range', 'delete_device', 'erase_person'] as const;

export type MirrorKind = (typeof mirrorKinds)[number];
