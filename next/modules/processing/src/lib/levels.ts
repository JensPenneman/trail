export const levels = ['raw', 'averaged', 'mapped', 'inferred'] as const;
export type Level = (typeof levels)[number];
