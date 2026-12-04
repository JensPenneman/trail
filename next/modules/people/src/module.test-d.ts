import { defineApp } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import type { ExpectValidApp, HasAction, HasEntity } from '@keelwerk/testing/types';
import { describe, expectTypeOf, test } from 'vitest';
import { people } from './module.generated.ts';

describe('people composes', () => {
  test('alone', () => {
    const app = defineApp({ id: 'alone', modules: [auth, people] as const });
    expectTypeOf<ExpectValidApp<typeof app>>().toEqualTypeOf<true>();
    expectTypeOf<HasEntity<typeof app, 'people.none'>>().toEqualTypeOf<false>();
    expectTypeOf<HasAction<typeof app, 'people.none'>>().toEqualTypeOf<false>();
  });
});
