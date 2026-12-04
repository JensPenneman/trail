import { defineConfig } from 'vitest/config';
import { vitestLimits } from '../../vitest.limits.ts';

export default defineConfig({
  test: {
    name: 'pipeline',
    ...vitestLimits,
    include: ['test/**/*.test.ts'],
  },
});
