import { defineConfig } from 'vitest/config';

// Unit tests for the plain-TypeScript parts (src/lib): no React Native runtime needed.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
