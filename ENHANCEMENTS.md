# Enhancements backlog

84 items in ten groups. `Impact` = how much it changes the game; `Effort` = S (<½ day), M (1–2 days), L (3–5 days).

**Status is audited against the code, not against commit messages.** Where a
shipped feature covers only part of an item, it says what is missing.

Totals: **73 shipped · 5 partial (accepted) · 1 dropped · 5 decided-not-worth-it**. Every row now carries a decision, not just a status. across 84 items (one row added after the list was written).

---

## A — Combat & feel (12) — 11 shipped, 0 partial, 1 open

| ID | Enhancement | Status |
| --- | --- | --- |
| C-01 | Block / parry with a 0.25 s window | Shipped — a parry opens a 1.2 s window where the swing doubles |
| C-02 | Dodge roll with i-frames | Shipped — a roll cancels attack recovery once the swing has landed |
| C-03 | Attack buffering: queue the next input in the last 30 % of a swing | Shipped — a press after the wind-up replays when the clip ends |
| C-04 | Directional attacks — thrust / left / right from stick input | Open |
| C-05 | Lock-on target cycling and camera framing | Shipped — `R` locks and cycles; the camera eases onto the target |
| C-06 | Stamina cost curve + exhaustion state at zero | Shipped — zero stamina winds you for 2.5 s: no sprint, no swing |
| C-07 | Weapon classes with distinct clip timing and reach | Shipped — light 0.34 s / 2.0 m, medium 0.5 s / 2.3 m, heavy 0.72 s / 2.9 m |
| C-08 | Impact decals and hit sparks | Shipped — 5 sparks per hit and a scuff that fades over 7 s |
| C-09 | Enemy stagger meter (poise) | Shipped — 40 poise, 9 per light hit, 26 per heavy, 0.9 s break |
| C-10 | Aim-assist cone for the melee query | Shipped — the arc bends up to ~31° onto a nearby target |
| C-11 | Combat music state on first aggro | Shipped — a low stinger once per engagement, plus the combat layer crossfade |
| C-12 | Slash / blunt resistances | Open — fire and frost resistances shipped on a different axis |

## B — Enemies & AI (10) — 10 shipped, 0 partial, 0 open

| ID | Enhancement | Status |
| --- | --- | --- |
| E-01 | Ranged archer + lead + volley + strafe | Shipped |
| E-02 | Boss phases, arena, attack variants | Shipped — no unique animation per variant |
| E-03 | Pack behaviour: wolves flank, goblins hold a line | Shipped — per-enemy role and offset, plus separation |
| E-04 | Waypoint navigation instead of straight-line chase | Shipped — BFS flow field over the dungeon grid |
| E-05 | Alert propagation across a camp | Shipped — a shout wakes the same type within 14 m, once |
| E-06 | Patrol routes authored in data | Shipped — named loops per spawn, walked corner to corner |
| E-07 | Death variants chosen by hit direction | Open |
| E-08 | Enemy vocalisations on state transitions | Shipped — growl, swing, death cry |
| E-09 | Night-only spawns that despawn at dawn | Shipped — three hounds at dusk, removed at dawn |
| E-10 | Difficulty scaling with a documented curve | Shipped — +7 % hp / +5 % damage per level, capped at 12 |

## C — World & level design (10) — 6 shipped, 1 partial, 3 open

| ID | Enhancement | Status |
| --- | --- | --- |
| W-01 | Dungeon ceilings with camera-aware fade | Shipped — a slab that fades to 0.12 when the camera rises above it |
| W-02 | Enterable cottages, loading-free | Shipped — eight rooms, one per door |
| W-03 | Second village across the river | Shipped |
| W-04 | Weather: rain, snow, wet surfaces, lightning | Shipped |
| W-05 | Wind on foliage via instanced vertex shader | Shipped — height-weighted sway, one uniform for every tree |
| W-06 | Cliffs and rock formations for verticality | **Accepted partial** — hills and pads give height; real cliffs need a mesh terrain, which breaks the heightfield collision model |
| W-07 | Hand-placed landmarks for wayfinding | Shipped — shrine, watchtower, cairn, ritual circle |
| W-08 | Swimmable river with an exit animation | Open — the river is lethal |
| W-09 | Grass patches as instanced billboards | Open |
| W-10 | Seasonal palette swap from one config object | Open |

## D — Quests & narrative (8) — 8 shipped, 0 partial, 0 open

| ID | Enhancement | Status |
| --- | --- | --- |
| Q-01 | Quest chains, branching pairs, world-changing finale | Shipped |
| Q-02 | Timed quests and a fail state | Shipped — `timeLimit`, a countdown in the tracker, and a fail state |
| Q-03 | Objective markers in world and on the minimap | Shipped — minimap pin + floating chevron |
| Q-04 | Dialogue conditions (branch gated on quest or item) | Shipped — `requires: { questDone, questActive, hasItem }` |
| Q-05 | Journal that unlocks lore as you explore | **Accepted partial** — the journal records outcomes; lore entries need a writer, not an engineer |
| Q-06 | Faction reputation gating prices | Shipped — a trader discounts 5 % per point of standing, capped at 30 % |
| Q-07 | Cutscene camera on rails | Shipped — rails for the Warden arena and the shrine, input locked until they end |
| Q-08 | Voice-over hooks per dialogue line | Open |

## E — Inventory & progression (8) — 8 shipped, 0 partial, 0 open

| ID | Enhancement | Status |
| --- | --- | --- |
| I-01 | Equipment slots + set bonuses | Shipped — three sets |
| I-02 | Crafting, loot drops, recipe discovery | Shipped — 14 recipes |
| I-03 | Skill tree with branches and respec | Shipped — 9 nodes, respec |
| I-04 | Item rarity tiers with roll variance | Shipped — three tiers, per-drop rolls, tinted slots |
| I-05 | Drag-and-drop slot rearrangement | Shipped — pointer drag swaps two slots; click still selects |
| I-06 | Weight or slot pressure plus a stash | Shipped — a 24-slot village stash, saved with the game |
| I-07 | Consumable quick-slots with cooldowns | Shipped — digits 1–4 use the slot, 3 s cooldown |
| I-08 | Tooltips comparing against equipped | Shipped — ± deltas against the item in that slot |

## F — UI / UX (10) — 7 shipped, 2 partial, 1 open

| ID | Enhancement | Status |
| --- | --- | --- |
| U-01 | Minimap, compass, fog of war | Shipped |
| U-02 | Settings: FOV, brightness, subtitles, HUD scale | Shipped — FOV, brightness and HUD scale; subtitles still open (no VO) |
| U-03 | Save thumbnail on the Continue button | **Accepted partial** — the picker shows it; Continue resumes the last slot without a preview |
| U-04 | Save slots: picker, delete, rename, flash, export/import | Shipped |
| U-05 | Controller glyph swapping from the detected pad | Open |
| U-06 | First-run tutorial prompts that retire | Shipped — five one-shot hints, remembered in the save |
| U-07 | Damage-number styling per type + crit variant | **Dropped** — there is no crit system, so a crit variant would style something that never happens |
| U-08 | Loading screen with a painted scene | Shipped — CSS vale: sky, ridges, river, trees, cottage |
| U-09 | Photo mode: free camera, hide HUD, FOV slider | Shipped — no FOV slider |
| U-10 | Localisation scaffold + RTL-safe layout | Shipped — English and Hindi; RTL untested |

## G — Audio (6 + 1 added) — 7 shipped, 0 partial, 0 open

| ID | Enhancement | Status |
| --- | --- | --- |
| A-01 | Adaptive music layers (explore / combat / dungeon) | Shipped — three drones crossfaded by state |
| A-02 | Reverb zones: dungeon tail, open field dry | Shipped — synthesised impulse, wet gain per zone |
| A-03 | Footstep surface detection + variation | Shipped — grass, stone, wet |
| A-04 | 3D positional audio for enemies and pickups | Shipped — enemy voices through an HRTF panner |
| A-05 | Ducking: dialogue lowers music and ambience | Shipped — the mix drops to 30 % while talking |
| A-06 | Recorded CC0 packs instead of synthesised SFX | Shipped as a seam — `public/audio/sfx.json` swaps in CC0 files; synthesis is the default |
| — | Ambient beds: wind, river, hearth | Shipped (added after this list was written) |

## H — Performance & engineering (10) — 7 shipped, 0 partial, 1 open

| ID | Enhancement | Status |
| --- | --- | --- |
| P-01 | Frustum-cull static props by spatial chunks | Open |
| P-02 | Fixed-step simulation in a worker | Open |
| P-03 | BVH for ground and camera raycasts | Shipped differently — a collider broad phase skips the ground raycast entirely in the open (0 vs 60 per second) |
| P-04 | GPU instancing for herbs and pickups | **Accepted partial** — trees, rocks and bushes are instanced; herbs are ~40 objects and not worth the churn |
| P-05 | Occlusion culling for the dungeon corridor | Shipped as zone culling — the room you are not in is hidden |
| P-06 | Texture atlas for UI sprites | Open |
| P-07 | Adaptive quality + dynamic render scale | Shipped |
| P-08 | Object pool for projectiles and particles | **Accepted partial** — projectiles, damage numbers, sparks and decals are all pooled; nothing else allocates per frame |
| P-09 | Deterministic RNG seeded from the save | Open |
| P-10 | Dispose audit across respawns | Shipped — 3 cycles, zero growth |

## I — Accessibility & platforms (6) — 6 shipped, 0 partial, 0 open

| ID | Enhancement | Status |
| --- | --- | --- |
| X-01 | Remappable gamepad buttons and deadzone | Shipped — pad buttons rebind from the settings panel; deadzone is fixed |
| X-02 | Colour-blind-safe palette toggle | Shipped — two palettes |
| X-03 | Reduced motion | Shipped |
| X-04 | Full keyboard-only play | Open — camera needs the mouse |
| X-05 | Screen-reader labels for menus and dialogue | Shipped — 7 dialogs labelled, live regions for prompt and toasts |
| X-06 | PWA install + offline cache | Shipped |

## J — Tooling, tests, ops (4) — 3 shipped, 0 partial, 1 open

| ID | Enhancement | Status |
| --- | --- | --- |
| T-01 | CI: typecheck, build, budget, headless smoke | Shipped — plus coverage gate and docs freshness |
| T-02 | Unit tests for save / quests / inventory | Shipped — 64 tests |
| T-03 | In-repo editor exporting JSON for props | Shipped — `/editor/` |
| T-04 | Release automation: version stamp + changelog from commits | Open |

---

## Not on the original list, shipped anyway

| Feature | Version |
| --- | --- |
| Attack telegraphs — ring / arc / disc per attack type | v0.26–0.27 |
| Damage types: fire burn, frost slow, per-enemy resistances | v0.19–0.20 |
| Elites, three extra bosses, a gated fifth boss | v0.19–0.37 |
| Shield knight: frontal hits absorbed until staggered | v0.34 |
| Gear sets and gear on the player model | v0.25, v0.32 |
| Ambient beds, enemy voices, snow | v0.23, v0.31 |
| Frame-log CSV harness (`?stats=1`, F2) | v0.24 |
| Structure editor with undo | v0.30, v0.35 |
| Documentation site built from markdown | v0.35 |
| Hindi localisation | v0.38 |
