import { defineConfig } from 'vite';

// Repo layout (GitHub Pages serves the repo root):
//   /index.html          landing page (hand written, not built)
//   /play/               this build's output — committed, served as the game
//   /game/index.html     Vite entry, /game/src/** the TypeScript
//
// `base` is only rewritten for the build: the dev server stays at "/" so
// `npm run dev` opens http://localhost:5173/ as usual.
export default defineConfig(({ command }) => ({
  root: 'game',
  base: command === 'build' ? '/eldervale/play/' : '/',
  server: { host: true, port: 5173, open: '/game/' },
  build: {
    outDir: '../play',
    emptyOutDir: true,
    target: 'es2020',
    sourcemap: false,
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        manualChunks: { three: ['three'], audio: ['howler'] },
      },
    },
  },
}));
