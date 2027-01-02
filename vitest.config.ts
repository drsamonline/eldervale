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
    coverage: {
      provider: 'v8',
      // The gate covers the logic that carries state — not the render layer,
      // which the E2E smoke test exercises instead.
      include: ['game/src/systems/**/*.ts', 'game/src/core/SaveSystem.ts'],
      exclude: ['**/*.test.ts', 'docs/play/**', 'node_modules/**'],
      reporter: ['text-summary', 'text'],
      // Measured at 67 / 63 / 71.7 / 67 (stmts / funcs / branches / lines) when
      // the gate was set. InputManager is left out on purpose: it is a DOM event
      // surface the E2E smoke test drives, not logic that unit tests can reach.
      thresholds: {
        lines: 65,
        functions: 60,
        branches: 70,
        statements: 65,
      },
    },
  },
});
