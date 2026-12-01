import { defineConfig } from 'vitest/config';
import { vitestLimits } from '../../vitest.limits.ts';

export default defineConfig({
  ssr: {
    resolve: {
      conditions: ['@keelwerk/source', 'module', 'node', 'development|production'],
    },
  },
  test: {
    name: 'app-trail-postgres',
    ...vitestLimits,
    include: ['test/postgres/**/*.test.ts'],
    globalSetup: ['test/postgres/global-setup.ts'],
  },
});
