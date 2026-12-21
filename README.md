<div align="center">

<img src="assets/hero.png" alt="Ashes of Eldervale — the player standing in the village with a sword drawn" width="100%" />

# Ashes of Eldervale

<!-- shot:start -->

![Screenshot](docs/shot.png)

<!-- shot:end -->

<!-- visual:start -->
<p align="center">
  <img src="assets/readme/card.svg" alt="eldervale: A third-person low-poly action RPG that runs in a browser tab. Sword, sprint, quest, save - Three.js r160 + TypeScript + Vite, and every tree, bone and sound effect generated in code." width="100%">
</p>
<!-- visual:end -->

**A third-person low-poly action RPG that runs in a browser tab.**
Sword, sprint, quest, save — Three.js r160 + TypeScript + Vite, and every tree, bone and sound effect generated in code.

[![▶ Play in browser](https://img.shields.io/badge/%E2%96%B6_PLAY-eldervale-e8c479?style=for-the-badge)](https://drsamonline.github.io/eldervale/play/)
[![Landing page](https://img.shields.io/badge/landing_page-eldervale-2dd4bf?style=for-the-badge)](https://drsamonline.github.io/eldervale/)
[![All projects](https://img.shields.io/badge/All%20projects-drsamonline.github.io-2dd4bf?style=for-the-badge)](https://drsamonline.github.io/)

[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/License-PolyForm_Noncommercial_1.0.0-e8c479.svg)](LICENSE)
[![three.js](https://img.shields.io/badge/three.js-r160-000000?style=flat-square&logo=three.js&logoColor=white)](https://threejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square&logo=typescript&logoColor=white)](tsconfig.json)
[![External assets](https://img.shields.io/badge/external_assets-0-2dd4bf?style=flat-square)](assets/CREDITS.md)
[![Bundle](https://img.shields.io/badge/bundle-300_KB_gz-2dd4bf?style=flat-square)](#budgets)
[![Draw calls](https://img.shields.io/badge/draw_calls-~60%20%2F%20150-2dd4bf?style=flat-square)](#budgets)
[![Roadmap](https://img.shields.io/badge/roadmap-6_phases-e8c479?style=flat-square)](ROADMAP.md)
[![Enhancements](https://img.shields.io/badge/backlog-84_items-e8c479?style=flat-square)](ENHANCEMENTS.md)

**Play:** <https://drsamonline.github.io/eldervale/play/> &nbsp;·&nbsp; **Site:** <https://drsamonline.github.io/eldervale/>

</div>

---

## What it is

A vertical slice of an action RPG: one village, one dungeon, a forest, a river, and the systems that make them worth walking through.

| | |
| --- | --- |
| **Interiors** | **Eight rooms, one per door** — each with its own hearth position and furniture layout · the hearth is a crafting station · the exit returns you to the door you used |
| **Night** | Three hounds walk the village after dark and are gone by dawn · rain **or snow** on a 55–160 s cycle · heavy snow triggers a **cultist ritual** at the north cairn · wet surfaces · lightning and thunder in heavy rain · footsteps switch to a wet splash |
| **Authoring** | A plan-view **structure editor at `/editor/`** writes `data/structures.json`; props come from — primitives, colours and solidity per part, merged to one mesh and one collider per solid piece |
| **World** | The menu draws this run's dungeon layout · the run seed is saved and restored, so Continue rebuilds the same room · a "New Layout" button that reseeds both dungeons · seeded interiors for both dungeons — same seed, same room · a seeded barrow interior — same seed, same room · herbs regrow and enemies return, so no quest can be starved of targets · a two-room barrow whose inner seal drops when its keeper dies · a fourth settlement on the eastern ridge, with its own trader and quest-giver · wind on every tree, weighted by height · 320 m heightfield · 8 cottages, well, fences, 6 lanterns · walled dungeon with a lever door, a 20-step stair and an **upper arena** for the Warden, sealed by a portcullis while the fight runs, with a **loot chest that unlocks when the Warden falls** · **stone bridge over an unswimmable river** · **far-bank village** with four houses, a well and a ferryman · ~460 instanced trees in 3 LOD tiers · 6-minute day/night cycle · rain, wet surfaces, lightning and thunder |
| **Progression** | XP and levels · **one skill point per level** across three branches (Blade / Guard / Wanderer, 9 nodes) · **free respec** · levels gate nothing else, the tree does |
| **Damage types** | Physical / fire / frost weapons · fire burns for 3 s, frost slows to 55 % · **per-enemy resistances** (hounds fear fire, brutes shrug it off, Marrow resists both) · two craftable blades |
| **Combat** | Every swing telegraphs on the ground — ring for a slash, wide arc for a sweep, disc for a slam — closing to the real reach · 2-hit light combo + heavy · **block** cuts a frontal blow to 20 % for stamina · **parry** (0.25 s) negates and staggers · **dodge roll** with 0.35 s i-frames · guard break at zero stamina · 120 ms wind-up · 60 ms hit-stop · pooled damage numbers |
| **Enemies** | Goblin FSM: patrol → alert (10 m) → chase → attack → stagger → dead · vale hounds (fast, fragile) · **a dungeon ceiling** that fades when the camera rises · **authored patrol loops** · **dungeon navigation**: a BFS flow field so corridor fights are not wall-hugging · **alert propagation** (one shout wakes the same type within 14 m) · **pack roles**: hounds flank, goblins ring you, and bodies push apart · **goblin archers** that kite, strafe and volley · **the Warden**: 340 HP, sleeps in its arena, wakes when you enter, unlocks sweep and slam attacks across three phases |
| **Photo mode** | `P` hides the HUD and hands you a free camera: WASD flies, Space/RMB rise and sink, `H` hides the player, `F9` saves a PNG |
| **Cinematics** | Two camera rails (arena, shrine) that lock input while they play · **Quests**: 46 data-driven quests, some crossing givers (kill / collect / talk) · **prerequisite chains** (`requires`) · **branching pairs** that close each other off · **conditional dialogue** (gated on a quest or on standing) · **faction standing** for the village and the bank, saved with the game · **timed quests** with a countdown and a fail state · **a journal** recording each completed quest with the branch you left undone · **a chain that changes the world** (finish *A Light in the Vale* and the village shrine lights for good) · **tracked quest** pinned in the HUD, on the minimap and by a floating chevron · objectives advance on the event bus · rewards auto-granted |
| **NPCs** | 4 villagers · idle look-around · floating `!` / `?` markers · typewriter dialogue with branching choices |
| **Performance** | The nav BFS runs in a worker · dungeon rooms cull by zone · damage numbers blit from a glyph atlas · static props merge into 32 m chunks so the frustum can cull them · a collider broad phase skips the ground raycast when nothing is near · **Hotbar**: Digits 1–4 use the slot · potions on a 3 s cooldown · **Stash**: A 24-slot chest by the well, saved with the game · **Loot**: three rarity tiers with per-drop stat rolls · tinted bag slots · 14 recipes — a field tonic, a dagger, a hunter charm, a ferryman hook and two oils that swap a blade between fire and frost · equipped gear shows on the model (chest plate, shoulder pads, trinket glow) · 20 slots · stacking · **recipe discovery** · **three equipment slots** · **gear sets** (Trophy Kit, Drowned Regalia) that add a bonus when every piece is worn · potions · **crafting** (5 recipes) · enemies drop loot |
| **Saves** | **3 manual slots** with a picker (thumbnail, level, HP, quests, timestamp, rename, delete, **export / import JSON**) · a "Saved" flash on every write · versioned v3 JSON · quest objective progress persisted · autosave 60 s + on completion · v1 → v2 → v3 migration · corrupt save recovers instead of throwing |
| **Input** | Radial stick deadzone with a response curve · lock-on on the pad · pad buttons rebindable in Settings · controller glyph detection (Xbox / DualSense) · rebindable action map · pointer-lock mouse look · gamepad · **touch stick + four buttons, shown only on coarse-pointer devices** |
| **HUD** | HP / stamina / XP bars · **skill-point pip** · hotbar · quest tracker · **boss health bar** · **fog-of-war minimap** · **scrolling compass** · toasts · damage vignette |
| **Touch** | 78 px thumb targets, 132 px stick lifted clear of the hotbar, safe-area insets |
| **Localisation** | UI strings in `data/strings.json` behind `t()` · **English and Hindi complete** for menus, settings, panels, prompts and toasts · switchable in Settings |
| **Loading** | A painted vale in CSS — sky, ridges, river, trees, cottage · **Onboarding**: five one-shot hints that fire on first attack, block, dodge, pickup and quest · remembered in the save |
| **Accessibility** | Screen-reader labels, live prompt and toast regions · three HUD palettes (default / deuteranopia / protanopia) · reduced-motion mode that stops the decorative loops |
| **Install** | PWA manifest + service worker — installs to the home screen and runs offline after the first load |
| **Audio** | Voice-over seam (`vo` per line, silent when absent) · a stinger on first aggro · recorded CC0 SFX drop-in via `public/audio/sfx.json` · dialogue ducks the mix to 30 % · reverb zones (dungeon tail, open field dry) · HRTF-positioned enemy voices · three adaptive music drones (explore / combat / dungeon) · Howler with synthesised SFX · footsteps by surface · enemy growls, swings and death cries · **ambient beds**: wind, river (rises near the water) and hearth crackle indoors |

---

## Working on it

See **[AGENTS.md](AGENTS.md)** for the build, the data files, and the rules that
each cost a bug — read it before changing anything.

## Quick start

| Command | What it does |
| --- | --- |
| `npm i` | install (three 0.160, howler, vite, typescript) |
| `npm run dev` | dev server at <http://localhost:5173/game/> |
| `npm run build` | `tsc --noEmit && vite build` → publishes into `play/` |
| `npm test` | 27 unit tests (save migration, quests, inventory) |
| `npm run preview` | serve the production build |

Node 20+. `npm run build` writes the game into `play/`, which is what GitHub Pages serves — the repo root is the published site.

### Controls

| Action | Key | | Action | Key |
| --- | --- | --- | --- | --- |
| Move | `W A S D` / arrows | | Light attack | Left mouse |
| Sprint | `Shift` | | Heavy attack | Right mouse |
| Jump | `Space` | | **Block / parry** | Right mouse (hold) |
| **Dodge roll** | `Ctrl` / `C` | | Heavy attack | `Q` |
| Inventory | `I` | | Quest log | `Tab` |
| Dialogue: choose | `1`–`4` / click | | Dialogue: move | `↑` `↓` |
| Skills | `K` | | Photo mode | `P` |
| Pause / settings | `Esc` | | Manual save | `F5` |
| Renderer stats | `F3` | | Camera zoom | Scroll |
| Export frame log | `F2` (needs `?stats=1`) | | Hide player (photo) | `H` |
| Lock-on / cycle | `R` | | Screenshot (photo) | `F9` | | Screenshot (photo) | `F9` |

Click the canvas to lock the pointer. URL flags: `?quality=low|medium|high`, `?perf=1`, `?debug=1`.

---

## Status

| Done | Left |
| --- | --- |
| Engine, fixed 60 Hz step, interpolated render | 60 fps @1080p unverified on real GPU |
| Terrain, village, dungeon, forest LOD, river | Dungeon is open-topped except room B |
| Player controller, camera collision, slope slide, 0.35 m step-up | No mantle onto high ledges |
| Combat, enemies, damage, death | Boss variants share one animation |
| NPCs, dialogue, quests, inventory, XP | No quest chains / prerequisites |
| HUD, menus, settings, rebinding, touch, PWA | Touch verified in an emulated 390×844 viewport, not on hardware |
| Save v3 with 3 slots, picker, delete, objective progress, migration | Cloud/export saves |
| Budgets measured, 64 unit tests behind a coverage gate + a headless E2E smoke in CI, adaptive quality, frame-log harness | Real-device performance |

Full breakdown: **[ROADMAP.md](ROADMAP.md)** · Backlog of 84 items: **[ENHANCEMENTS.md](ENHANCEMENTS.md)** · Build order and gates: **[PLAN.md](PLAN.md)** · Module map: **[documentation/architecture.md](documentation/architecture.md)**

---

## Architecture

```
game/
  index.html                 Vite entry
  src/main.ts                bootstrap, fixed-timestep loop, interaction, save/load
  src/core/                  Engine · AssetManager · InputManager · EventBus · SaveSystem
  src/world/                 Terrain · WorldBuilder · DayNight
  src/entities/              Entity · Player · NPC · Enemy
  src/systems/               CombatSystem · QuestSystem · InventorySystem
  src/ui/                    HUD · Dialogue · Inventory · QuestLog · MainMenu · LoadingScreen
  src/audio/AudioManager.ts  Howler + synthesised WAV data URIs
  src/data/                  items · quests · dialogue · enemies JSON
```

Gameplay runs on a fixed 1/60 s accumulator (max 5 steps per frame); rendering interpolates between the last two simulated positions. Systems never import each other — everything meets on a typed `EventBus`.

---

## Budgets

| Budget | Target | Measured |
| --- | --- | --- |
| Bundle (gzipped) | < 25 MB | **303 KB** |
| Draw calls | ≤ 150 | **~60** |
| Visible triangles | ≤ 300k | **~62k** |
| Terrain | ≤ 65k tris | 32,768 |
| Player | ≤ 15k tris, ≤ 24 bones | ~600 tris, 12 bones |
| NPC / enemy | ≤ 6k / ≤ 8k tris | ~600 tris each |

Measured with the in-game `F3` overlay on the production build.

---

## Tests

```
npm test
```

`node test-node.js` runs the vitest suite and prints the total, which is the number this
section states:

```
node test-node.js
148 passed, 0 failed
```

50 unit tests over the systems that carry state: `SaveSystem` (v1/v2/v3 migration, slot read/write/summary/delete, corrupt-blob recovery), `QuestSystem` (bus-driven objectives, single payout, progress round-trip, counter clamping) and `InventorySystem` (stacking, slot cap, equip, potion use, save round-trip). CI runs them before every build.

## Assets

**Zero external files.** Characters are single-draw-call `SkinnedMesh` rigs with 12 bones and eight procedurally-authored animation clips; terrain, props, sky, water and every sound effect are generated at runtime. See **[assets/CREDITS.md](assets/CREDITS.md)** for the full inventory, licences, and how to drop real CC0 GLBs in through `game/public/assets/manifest.json`.

---

## Licence

Code and generated assets: **PolyForm Noncommercial 1.0.0** — see [LICENSE](LICENSE).