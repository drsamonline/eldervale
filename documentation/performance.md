# Performance on your hardware

The acceptance target is 60 fps at 1080p on desktop and 30 fps or better on a
phone. The sandbox that built this game renders through SwiftShader, so those two
numbers cannot be measured here. Everything else about performance is: draw
calls, triangles, bundle size and the adaptive ladder are all measured and gated
in CI.

This page is the handoff for the last unmeasured claim.

## 1. Capture

Open the game with the stats flag:

```
https://drsamonline.github.io/eldervale/play/?stats=1
```

Play for about a minute — walk the village, cross the bridge, fight something.
Then press **F2**. A CSV downloads: one row per frame with `frame_ms`,
`draw_calls`, `triangles`, `render_scale` and `quality`.

`F3` shows the live p50 / p95 beside the draw-call count.

## 2. Read it

| Column | What it tells you |
| --- | --- |
| `frame_ms` | 16.7 is 60 fps. 33.3 is 30. The game targets the former. |
| `render_scale` | If this sits below 1.0, the adaptive ladder is working: it drops resolution before it drops shadows. |
| `quality` | Which preset was active when the row was written. |
| `draw_calls` | Should stay near 60. A number in the hundreds means something is spawning meshes per frame. |
| `triangles` | Should stay near 60 k in the village, under 300 k everywhere. |

## 3. What to send back

The CSV, the device (e.g. "M1 MacBook Air, Safari" or "Pixel 7, Chrome"), and
whether the number felt smooth. With that, the thresholds in
`game/src/main.ts` (`trackFrameTime`) can be tuned to your hardware instead of
guessed.

## 4. What is already guaranteed

| Claim | Where it is enforced |
| --- | --- |
| Bundle under 25 MB gzipped | CI: `Assert gzipped budget` (currently ~300 KB) |
| Draw calls and triangles in budget | `?debug=1` overlay, `F3` |
| Adaptive quality works | `?stats=1` + F2, and the ladder is unit-reasoned in `trackFrameTime` |
| No leaks across reloads | measured: 3 cycles, 0 geometry and 0 texture growth |
| The game boots and plays | CI: headless E2E smoke on every push |
