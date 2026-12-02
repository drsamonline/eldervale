# Enhancements backlog

84 items. `Impact` = how much it changes the game; `Effort` = S (<½ day), M (1–2 days), L (3–5 days).

## A — Combat & feel (12)

| ID | Enhancement | Impact | Effort |
| --- | --- | --- | --- |
| C-01 | ~~Block / parry with 0.25 s window~~ shipped; **remaining:** riposte follow-up | High | S |
| C-02 | ~~Dodge roll with i-frames~~ shipped; **remaining:** cancel out of attack recovery | High | S |
| C-03 | Attack buffering: queue the next input during the last 30 % of a swing | High | S |
| C-04 | Directional attacks — thrust, left slash, right slash chosen from stick input | Med | M |
| C-05 | Lock-on target cycling with `Tab`-less modifier and camera framing | High | M |
| C-06 | Stamina cost curve + exhaustion state when it hits zero | Med | S |
| C-07 | Weapon classes (fast dagger, heavy axe) with distinct clip timing and reach | Med | M |
| C-08 | Impact decals and hit sparks from the particle pool | Med | S |
| C-09 | Enemy stagger meter — heavy hits break poise, light hits only chip | Med | M |
| C-10 | Aim-assist cone for the melee query so swings feel forgiving on gamepad | Med | S |
| C-11 | Combat music state that crossfades on first aggro | Low | S |
| C-12 | Damage-type resistances (slash / blunt) with a small weakness table | Low | M |

## B — Enemies & AI (10)

| ID | Enhancement | Impact | Effort |
| --- | --- | --- | --- |
| E-01 | ~~Ranged goblin archer + projectile pool + lead prediction~~ shipped | High | — |
| E-02 | ~~Dungeon boss + 3 phases + arena + 3 variants~~ shipped; **remaining:** unique animation per variant | High | S |
| E-03 | Pack behaviour: wolves flank, goblins hold a line | High | L |
| E-04 | Navigation: waypoint graph through the dungeon instead of straight-line chase | High | L |
| E-05 | Alert propagation — one goblin spotting you pulls the camp | Med | M |
| E-06 | Patrol routes authored in data, not random points | Med | S |
| E-07 | Death variants (fall forward / backward) chosen by hit direction | Low | S |
| E-08 | Enemy vocalisations triggered by state transitions | Med | S |
| E-09 | Night-only spawns that despawn at dawn | Med | S |
| E-10 | Difficulty scaling by player level with a documented curve | Med | M |

## C — World & level design (10)

| ID | Enhancement | Impact | Effort |
| --- | --- | --- | --- |
| W-01 | Dungeon ceilings with camera-aware fade instead of an open top | High | M |
| W-02 | Interior cells: enterable cottages with a loading-free swap | High | L |
| W-03 | Second village across the river, unlocked by a bridge quest | High | L |
| W-04 | ~~Weather: rain, wet surfaces, lightning + thunder~~ shipped; **remaining:** snow | Med | S |
| W-05 | Wind on foliage via instanced vertex shader | Med | S |
| W-06 | Cliff and rock formations from the heightfield for verticality | Med | M |
| W-07 | Hand-placed landmarks (ruins, shrine) for wayfinding | Med | S |
| W-08 | Water depth fade and a swimmable river with an exit animation | Low | M |
| W-09 | Grass patches as instanced billboards with distance fade | Low | M |
| W-10 | Seasonal palette swap driven by one config object | Low | S |

## D — Quests & narrative (8)

| ID | Enhancement | Impact | Effort |
| --- | --- | --- | --- |
| Q-01 | ~~Quest chains with prerequisites~~ shipped; **remaining:** branching chain outcomes | High | S |
| Q-02 | Timed quests and a fail state with a recovery path | Med | M |
| Q-03 | Objective markers in the world (beam of light) and on a minimap | High | M |
| Q-04 | Dialogue conditions (show a branch only if a quest is complete / item held) | High | S |
| Q-05 | Journal entries that unlock lore text as you explore | Med | S |
| Q-06 | Faction reputation tracked in the save and gating prices | Med | L |
| Q-07 | Cutscene camera on rails for quest beats | Low | M |
| Q-08 | Voice-over hooks: per-line audio ids with graceful silence | Low | M |

## E — Inventory & progression (8)

| ID | Enhancement | Impact | Effort |
| --- | --- | --- | --- |
| I-01 | ~~Equipment slots with stat aggregation~~ shipped; **remaining:** set bonuses | High | S |
| I-02 | ~~Crafting: recipes + loot drops~~ shipped; **remaining:** recipe discovery/UI gating | High | S |
| I-03 | Skill tree with three branches and respec | High | L |
| I-04 | Item rarity tiers with coloured borders and roll variance | Med | S |
| I-05 | Drag-and-drop slot rearrangement with a swap animation | Med | M |
| I-06 | Weight or slot-limit pressure plus a stash chest in the village | Med | M |
| I-07 | Consumable quick-slots on the hotbar with cooldowns | Med | S |
| I-08 | Item tooltips comparing against the equipped item | Low | S |

## F — UI / UX (10)

| ID | Enhancement | Impact | Effort |
| --- | --- | --- | --- |
| U-01 | ~~Minimap + compass strip~~ shipped; **remaining:** fog-of-war | High | S |
| U-02 | Settings: FOV, brightness, subtitles, HUD scale | Med | S |
| U-03 | Pause menu screenshot thumbnail on the Continue button | Low | S |
| U-04 | ~~Multiple save slots + picker + delete~~ shipped | High | — |
| U-05 | Controller glyph swapping (Xbox / DualSense) from the detected pad | Med | S |
| U-06 | First-run tutorial prompts that retire once each action is used | High | S |
| U-07 | Damage-number styling per damage type and a crit variant | Low | S |
| U-08 | Loading screen with a rotating painted scene instead of a bar | Low | M |
| U-09 | Photo mode: free camera, hide HUD, FOV slider | Med | M |
| U-10 | Localisation scaffolding (string table + RTL-safe layout) | Med | M |

## G — Audio (6)

| ID | Enhancement | Impact | Effort |
| --- | --- | --- | --- |
| A-01 | Adaptive music layers (explore / combat / dungeon) | High | M |
| A-02 | Reverb zones: dungeon tail, open-field dry | Med | M |
| A-03 | ~~Footstep surface detection + variation~~ shipped (wood still unused) | High | — |
| A-04 | 3D positional audio for enemies and pickups via Howler spatial | Med | S |
| A-05 | Ducking: dialogue lowers music and ambience | Med | S |
| A-06 | Replace synthesised SFX with recorded CC0 packs once fetched | Med | S |

## H — Performance & engineering (10)

| ID | Enhancement | Impact | Effort |
| --- | --- | --- | --- |
| P-01 | Frustum-cull static props by splitting merged meshes into spatial chunks | High | M |
| P-02 | Move the fixed-step simulation into a worker with a transferable snapshot | Med | L |
| P-03 | BVH (three-mesh-bvh) for ground and camera raycasts | High | M |
| P-04 | GPU instancing for herbs and pickups instead of per-object meshes | Med | S |
| P-05 | Occlusion culling pass for the dungeon corridor | Med | L |
| P-06 | Texture atlas for UI sprites and damage numbers | Low | S |
| P-07 | ~~Adaptive quality by measured frame time~~ shipped | High | — |
| P-08 | Object pool for projectiles and particles (blocks E-01) | High | M |
| P-09 | Deterministic RNG seeded from the save for reproducible runs | Med | S |
| P-10 | Dispose audit test that asserts scene graph size after N respawns | Med | S |

## I — Accessibility & platforms (6)

| ID | Enhancement | Impact | Effort |
| --- | --- | --- | --- |
| X-01 | Remappable gamepad buttons and deadzone slider | High | S |
| X-02 | Colour-blind-safe palette toggle for HP/stamina and markers | High | S |
| X-03 | Reduced motion: disable camera shake, hit-stop and bloom | High | S |
| X-04 | Full keyboard-only play (camera on arrow keys) | Med | S |
| X-05 | Screen-reader labels for menu and dialogue elements | Med | M |
| X-06 | ~~PWA install + offline cache~~ shipped | High | — |

## J — Tooling, tests, ops (4)

| ID | Enhancement | Impact | Effort |
| --- | --- | --- | --- |
| T-01 | CI: `tsc --noEmit`, `vite build`, budget assertion, headless smoke run | High | S |
| T-02 | ~~Unit tests for save / quests / inventory~~ shipped — 27 tests | High | — |
| T-03 | In-repo level editor (a debug page that exports JSON for props and spawns) | Med | L |
| T-04 | Release automation: version stamp in the bundle + changelog from commits | Med | S |

---

**Suggested order:** `T-01` → `P-07` → `U-04` → `C-01` → `E-01` → `W-01` → `A-03` → `Q-01`.
Cheap wins first (`S` effort, high impact): `T-01`, `A-03`, `U-06`, `X-06`, `C-03`, `X-03`.
