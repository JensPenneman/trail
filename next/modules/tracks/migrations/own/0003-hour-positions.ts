import type { MigrationFile } from '@keelwerk/core';

export const migration: MigrationFile = {
  id: '0003-hour-positions',
  steps: [
    {
      column: {
        constraints: {},
        default: null,
        field: 'positions',
        kind: 'sealed',
        name: 'positions',
        nullable: true,
      },
      entity: 'tracks.trackHour',
      field: 'positions',
      op: 'addColumn',
    },
  ],
  track: 'tracks',
};
