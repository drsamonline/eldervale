import { defineConfig } from 'vitest/config';

// Tests live outside the Vite root (game/) because they import plain modules and
// need no DOM. localStorage is stubbed per-file, so the node environment is enough.
export default defineConfig({
  test: {
    root: '.',
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    reporters: 'default',
  },
});
