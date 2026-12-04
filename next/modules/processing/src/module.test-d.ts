import { defineApp } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import type { ExpectValidApp, HasAction, HasEntity } from '@keelwerk/testing/types';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { tracks } from '@trail-next/module-tracks';
import { describe, expectTypeOf, test } from 'vitest';
import { processing } from './module.generated.ts';

describe('processing composes', () => {
  test('alone', () => {
    const app = defineApp({
      id: 'alone',
      modules: [processing, auth, people, devices, tracks] as const,
    });
    expectTypeOf<ExpectValidApp<typeof app>>().toEqualTypeOf<true>();
    expectTypeOf<HasEntity<typeof app, 'processing.none'>>().toEqualTypeOf<false>();
    expectTypeOf<HasAction<typeof app, 'processing.none'>>().toEqualTypeOf<false>();
  });
});
