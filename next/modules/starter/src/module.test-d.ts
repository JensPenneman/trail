import { defineApp } from '@keelwerk/core';
import type { ExpectValidApp, HasAction, HasEntity } from '@keelwerk/testing/types';
import { describe, expectTypeOf, test } from 'vitest';
import { starter } from './module.generated.ts';

describe('starter composes', () => {
  test('alone', () => {
    const app = defineApp({ id: 'alone', modules: [starter] as const });
    expectTypeOf<ExpectValidApp<typeof app>>().toEqualTypeOf<true>();
    expectTypeOf<HasEntity<typeof app, 'starter.none'>>().toEqualTypeOf<false>();
    expectTypeOf<HasAction<typeof app, 'starter.none'>>().toEqualTypeOf<false>();
  });
});
