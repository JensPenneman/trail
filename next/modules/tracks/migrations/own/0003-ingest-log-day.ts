import type { MigrationFile } from '@keelwerk/core';

export const migration: MigrationFile = {
  id: '0003-ingest-log-day',
  steps: [
    {
      column: {
        constraints: {},
        default: null,
        field: 'day',
        kind: 'sealed',
        name: 'day',
        nullable: true,
      },
      entity: 'tracks.logEntry',
      field: 'day',
      op: 'addColumn',
    },
    {
      column: {
        constraints: {},
        default: null,
        derived: {
          kind: 'binary',
          query: 'eq',
          unicode: '17.0',
        },
        field: 'day',
        kind: 'tags',
        name: 'day__eq',
        nullable: true,
      },
      entity: 'tracks.logEntry',
      field: 'day',
      op: 'addColumn',
    },
    {
      entity: 'tracks.logEntry',
      index: {
        columns: ['tenant_id', 'day__eq'],
        method: 'btree',
        name: 'tracks__log_entry__day__eq_ix',
        unique: false,
        where: null,
      },
      op: 'createIndex',
    },
  ],
  track: 'tracks',
};
