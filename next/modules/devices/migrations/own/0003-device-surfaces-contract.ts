import type { MigrationFile } from '@keelwerk/core';

export const migration: MigrationFile = {
  id: '0003-device-surfaces-contract',
  steps: [
    {
      entity: 'devices.device',
      field: 'alertsEnabled',
      from: {
        constraints: {},
        default: null,
        field: 'alertsEnabled',
        kind: 'boolean',
        name: 'alerts_enabled',
        nullable: true,
      },
      op: 'alterColumn',
      to: {
        constraints: {},
        default: null,
        field: 'alertsEnabled',
        kind: 'boolean',
        name: 'alerts_enabled',
        nullable: false,
      },
    },
    {
      entity: 'devices.device',
      field: 'pointsTotal',
      from: {
        constraints: {},
        default: null,
        field: 'pointsTotal',
        kind: 'integer',
        name: 'points_total',
        nullable: true,
      },
      op: 'alterColumn',
      to: {
        constraints: {},
        default: null,
        field: 'pointsTotal',
        kind: 'integer',
        name: 'points_total',
        nullable: false,
      },
    },
  ],
  track: 'devices',
};
