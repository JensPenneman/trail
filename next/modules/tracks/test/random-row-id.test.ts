import type { RandomRequest } from '@keelwerk/core';
import { expect, test } from 'vitest';
import { randomRowId } from '../src/lib/random-row-id.ts';

/** A context whose random bytes are the given byte, sixteen times. */
const filled = (byte: number) => ({
  random: (bytes: number): RandomRequest => ({
    kind: 'random',
    bytes,
    // The answer is ready at once: the generator delegates to nothing and returns it.
    *[Symbol.iterator]() {
      yield* [];
      return new Uint8Array(bytes).fill(byte);
    },
  }),
});

test.each([
  [0x00, '00000000-0000-4000-8000-000000000000'],
  [0xff, 'ffffffff-ffff-4fff-bfff-ffffffffffff'],
])('random bytes of %i make a UUID of version 4 and variant 10', (byte, id) => {
  expect(randomRowId(filled(byte)).next()).toEqual({ done: true, value: id });
});
