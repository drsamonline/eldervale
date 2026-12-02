# Build plan

How the six phases were sequenced, what each gate checked, and what runs next.

## Rules that shaped the plan

| Rule | Consequence |
| --- | --- |
| Feel first, content second | Phase 1 ends with a character that moves well on bare terrain — no props, no enemies |
| Every system talks through the bus | `QuestSystem` never imports `Enemy`; `CombatSystem` never imports `Player` |
| Budgets are measured, not assumed | `renderer.info` overlay ships in the build, not in a debug branch |
| Missing assets must never hard-fail | Procedural fallback is the shipped path, not an afterthought |
| No per-frame allocation | Scratch `Vector3`/`Quaternion` singletons; pooled sprites |

## Phase gates

| Gate | Question asked | Result |
| --- | --- | --- |
| G1 — after phase 1 | Does movement feel right on flat and sloped ground? | Pass — walk/run/jump, 45° slope limit, camera pull-in |
| G2 — after phase 2 | Does the world read as a place at any hour? | Pass — 6-minute cycle, fog/sky lerp, lanterns at dusk |
| G3 — after phase 3 | Is a fight readable? Can you lose? | Pass — telegraphed wind-up, hit-stop, damage numbers |
| G4 — after phase 4 | Does a quest complete without touching code? | Pass — JSON quests, bus events, auto rewards |
| G5 — after phase 5 | Can you quit and come back? | Pass — save/load/migrate/corrupt recovery |
| G6 — after phase 6 | Are we inside budget? | Partly — calls/tris/size pass, frame time needs hardware |

## Sequencing decisions

| Decision | Why | Cost |
| --- | --- | --- |
| Procedural characters instead of GLB | No CC0 host reachable at build time; brief allows the fallback | Rigs are boxy; animation authored by hand |
| Coarse 32×32 collision proxy for ground rays | Raycasting the 128×128 visual mesh every frame is wasteful | Sub-metre height error on ridges |
| Instanced trees re-bucketed on movement, not per frame | LOD without per-frame instance writes | Visible pop when crossing a 30 m band |
| Merge all static props into one mesh per group | 8 cottages → 1 draw call instead of 40 | Coarse frustum culling |
| `resetInfo()` + manual read after `composer.render()` | Composer resets stats per pass, so `F3` read zeros | Overlay is one frame behind |

## Next sprint (v1.0.0)

| # | Task | Depends on | Done when |
| --- | --- | --- | --- |
| 1 | Real-GPU profile at 1080p, capture frame time | hardware | 16.6 ms median recorded |
| 2 | ~~Save v3: per-objective progress + migration~~ ✅ shipped | — | Half-finished quest survives reload |
| 3 | 5-minute soak, console clean | — | Zero errors/warnings in a recording |
| 4 | ~~Step-up (0.35 m)~~ ✅ shipped | — | No invisible lips on the dungeon threshold |
| 5 | CI: `tsc --noEmit` + `vite build` + budget assertion | — | Workflow fails if bundle > 400 KB or tsc errors |
| 6 | Mobile pass: touch layout, pixel-ratio cap, safe-area insets | #1 | Playable at 30 fps on a mid-range phone |

## Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Procedural rigs look plain next to real GLBs | Visual quality | Manifest drop-in is one JSON edit; rigs are a documented fallback |
| Browser pointer-lock quirks (Safari, iOS) | Camera unusable | Drag-to-look fallback queued in the backlog |
| Single-material merged props | Hard to art-direct later | Split per building when a real asset pass lands |
| No automated tests | Regressions in save/quests | v1.0 adds a headless smoke script to CI |
