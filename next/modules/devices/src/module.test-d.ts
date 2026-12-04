import { defineApp } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import type { ExpectValidApp, HasAction, HasEntity } from '@keelwerk/testing/types';
import { people } from '@trail-next/module-people';
import { describe, expectTypeOf, test } from 'vitest';
import { devices } from './module.generated.ts';

describe('devices composes', () => {
  test('alone', () => {
    const app = defineApp({ id: 'alone', modules: [auth, devices, people] as const });
    expectTypeOf<ExpectValidApp<typeof app>>().toEqualTypeOf<true>();
    expectTypeOf<HasEntity<typeof app, 'devices.none'>>().toEqualTypeOf<false>();
    expectTypeOf<HasAction<typeof app, 'devices.none'>>().toEqualTypeOf<false>();
  });
});
