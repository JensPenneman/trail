/** The epoch second an hour key starts at. */
export const hourStart = (key: string): number => Date.parse(`${key}:00:00Z`) / 1000;
