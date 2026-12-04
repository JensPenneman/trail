import type { Id } from '@keelwerk/core';

/** The columns of a device row that a record shows. */
interface Shown {
  readonly id: Id<'devices.device'>;
  readonly createdAt: Temporal.Instant;
  readonly app: string;
  readonly name?: string | undefined;
  readonly deviceKey?: string | undefined;
  readonly tokenHint?: string | undefined;
  readonly alertsEnabled: boolean;
  readonly lastSeenAt?: Temporal.Instant | undefined;
  readonly cache?: string | undefined;
  readonly pointsTotal: number;
  readonly pendingPreset?: string | undefined;
  readonly settingsAppliedAt?: Temporal.Instant | undefined;
}

/** The record of a row; a value the first stage's import left out reads as empty. */
export const recordOf = (row: Shown) => ({
  id: row.id,
  name: row.name ?? '',
  app: row.app,
  deviceKey: row.deviceKey ?? '',
  tokenHint: row.tokenHint ?? '',
  alertsEnabled: row.alertsEnabled,
  createdAt: row.createdAt.toString(),
  ...(row.lastSeenAt === undefined ? {} : { lastSeenAt: row.lastSeenAt.toString() }),
  ...(row.cache === undefined ? {} : { cache: row.cache }),
  pointsTotal: row.pointsTotal,
  ...(row.pendingPreset === undefined ? {} : { pendingPreset: row.pendingPreset }),
  ...(row.settingsAppliedAt === undefined
    ? {}
    : { settingsAppliedAt: row.settingsAppliedAt.toString() }),
});
