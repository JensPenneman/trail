import type { Registry } from '@keelwerk/core';
import { describe, expectTypeOf, test } from 'vitest';
import type { Trail } from './app.ts';

describe('the trail app', () => {
  test('carries the composed registry', () => {
    expectTypeOf<Trail['registry']>().toEqualTypeOf<Registry>();
  });
});
