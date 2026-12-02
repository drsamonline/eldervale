import { defineConfig } from 'vitest/config';

// Tests live outside the Vite root (game/) because they import plain modules.
// localStorage is stubbed per-file for the node suites; the dialogue suite opts
// into jsdom with a per-file docblock. Files run sequentially in one fork — a
// jsdom worker alongside the others runs the sandbox out of memory.
export default defineConfig({
  test: {
    root: '.',
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    reporters: 'default',
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    fileParallelism: false,
  },
});
