import { field, shape } from '@keelwerk/core';

/** One device as a person reads it: the row's values (instants as ISO texts) without the token hash. */
export const deviceRecord = shape({
  id: field.string(),
  name: field.string(),
  app: field.string(),
  deviceKey: field.string(),
  tokenHint: field.string(),
  alertsEnabled: field.boolean(),
  createdAt: field.string(),
  lastSeenAt: field.string().optional(),
  cache: field.string().optional(),
  pointsTotal: field.integer(),
  pendingPreset: field.string().optional(),
  settingsAppliedAt: field.string().optional(),
});
