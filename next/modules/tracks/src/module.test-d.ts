import { defineApp } from '@keelwerk/core';
import { auth } from '@keelwerk/module-auth';
import type { ExpectValidApp, HasAction, HasEntity } from '@keelwerk/testing/types';
import { devices } from '@trail-next/module-devices';
import { people } from '@trail-next/module-people';
import { describe, expectTypeOf, test } from 'vitest';
import { tracks } from './module.generated.ts';

describe('tracks composes', () => {
  test('alone', () => {
    const app = defineApp({ id: 'alone', modules: [auth, tracks, people, devices] as const });
    expectTypeOf<ExpectValidApp<typeof app>>().toEqualTypeOf<true>();
    expectTypeOf<HasEntity<typeof app, 'tracks.mirrorDelivery'>>().toEqualTypeOf<true>();
    expectTypeOf<HasAction<typeof app, 'tracks.mirrorApply'>>().toEqualTypeOf<true>();
    expectTypeOf<HasAction<typeof app, 'tracks.none'>>().toEqualTypeOf<false>();
  });
});
