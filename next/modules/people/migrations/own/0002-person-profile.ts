import type { MigrationFile } from '@keelwerk/core';

export const migration: MigrationFile = {
  id: '0002-person-profile',
  steps: [
    {
      column: {
        constraints: {},
        default: null,
        field: 'email',
        kind: 'sealed',
        name: 'email',
        nullable: true,
      },
      entity: 'people.person',
      field: 'email',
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
        field: 'email',
        kind: 'tags',
        name: 'email__eq',
        nullable: true,
      },
      entity: 'people.person',
      field: 'email',
      op: 'addColumn',
    },
    {
      column: {
        constraints: {},
        default: null,
        field: 'displayName',
        kind: 'sealed',
        name: 'display_name',
        nullable: true,
      },
      entity: 'people.person',
      field: 'displayName',
      op: 'addColumn',
    },
    {
      column: {
        constraints: {},
        default: null,
        field: 'isAdmin',
        kind: 'boolean',
        name: 'is_admin',
        nullable: true,
      },
      entity: 'people.person',
      field: 'isAdmin',
      op: 'addColumn',
    },
    {
      column: {
        constraints: {
          maxLength: 64,
        },
        default: null,
        field: 'authSubject',
        kind: 'string',
        name: 'auth_subject',
        nullable: true,
      },
      entity: 'people.person',
      field: 'authSubject',
      op: 'addColumn',
    },
    {
      column: {
        constraints: {},
        default: null,
        field: 'joinedAt',
        kind: 'instant',
        name: 'joined_at',
        nullable: true,
      },
      entity: 'people.person',
      field: 'joinedAt',
      op: 'addColumn',
    },
    {
      column: {
        constraints: {
          values: ['auto', 'light', 'dark', 'satellite'],
        },
        default: null,
        field: 'mapStyle',
        kind: 'enum',
        name: 'map_style',
        nullable: true,
      },
      entity: 'people.person',
      field: 'mapStyle',
      op: 'addColumn',
    },
    {
      column: {
        constraints: {
          values: ['raw', 'averaged', 'mapped', 'inferred'],
        },
        default: null,
        field: 'level',
        kind: 'enum',
        name: 'level',
        nullable: true,
      },
      entity: 'people.person',
      field: 'level',
      op: 'addColumn',
    },
    {
      column: {
        constraints: {
          values: ['points', 'time', 'visits', 'moving', 'speed', 'topspeed'],
        },
        default: null,
        field: 'heat',
        kind: 'enum',
        name: 'heat',
        nullable: true,
      },
      entity: 'people.person',
      field: 'heat',
      op: 'addColumn',
    },
    {
      column: {
        constraints: {
          values: ['mode', 'device', 'speed', 'time', 'altitude', 'accuracy', 'confidence'],
        },
        default: null,
        field: 'color',
        kind: 'enum',
        name: 'color',
        nullable: true,
      },
      entity: 'people.person',
      field: 'color',
      op: 'addColumn',
    },
    {
      column: {
        constraints: {},
        default: null,
        field: 'showOwnActivity',
        kind: 'boolean',
        name: 'show_own_activity',
        nullable: true,
      },
      entity: 'people.person',
      field: 'showOwnActivity',
      op: 'addColumn',
    },
    {
      entity: 'people.person',
      index: {
        columns: ['tenant_id', 'email__eq'],
        method: 'btree',
        name: 'people__person__email__eq_ix',
        unique: false,
        where: null,
      },
      op: 'createIndex',
    },
    {
      entity: 'people.person',
      index: {
        columns: ['tenant_id', 'email__eq'],
        method: 'btree',
        name: 'people__person__email_uq',
        unique: true,
        where: null,
      },
      op: 'createIndex',
    },
    {
      entity: 'people.person',
      index: {
        columns: ['tenant_id', 'auth_subject'],
        method: 'btree',
        name: 'people__person__auth_subject_uq',
        unique: true,
        where: null,
      },
      op: 'createIndex',
    },
  ],
  track: 'people',
};
