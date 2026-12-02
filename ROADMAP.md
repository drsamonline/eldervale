# Roadmap

Six phases, built in order. A phase is only "done" when its exit criteria are checked, not when the code compiles.

| Phase | Scope | Status | Exit criteria |
| --- | --- | --- | --- |
| **1 — Engine** | Renderer, scene, resize, fixed-timestep loop, input manager, terrain heightfield, player controller, one animated character | ✅ Done | Walks, runs, jumps on a heightfield; camera orbits and collides; `tsc` clean |
| **2 — World** | Asset pipeline (GLTF/DRACO/KTX2/Meshopt + procedural fallback), day/night, village props, camera polish | ✅ Done | Loader falls back without throwing; 6-minute cycle drives sky/fog/lanterns |
| **3 — Combat** | Hitboxes, i-frames, damage numbers, hit-stop, goblin FSM, death | ✅ Done | Enemy can be killed; quest event fires; corpse despawns |
| **4 — Systems** | NPCs, dialogue, quests, inventory, XP/levels | ✅ Done | Talk → accept → objective → reward chain works end to end |
| **5 — Shell** | HUD, menus, settings, rebinding, save/load, audio, touch | ✅ Done | Save survives reload; settings persist; touch controls appear |
| **6 — Performance** | Budget pass, dispose audit, acceptance checklist | 🟡 In progress | Budgets measured ✅ · real-GPU frame time ⬜ · 5-minute soak ⬜ |

## Phase 6 detail

| Task | Status |
| --- | --- |
| Draw calls ≤ 150 (measured 58) | ✅ |
| Visible tris ≤ 300k (measured 58,454) | ✅ |
| Bundle ≤ 25 MB gz (measured 276 KB) | ✅ |
| `renderer.info` overlay on `F3` | ✅ |
| Pooled damage numbers, scratch vectors, no per-frame allocation in hot paths | ✅ |
| Dispose audit across scene changes | ✅ (geometry + non-shared materials; shared rig/prop materials kept) |
| 60 fps @1080p on desktop hardware | ⬜ needs a real GPU |
| 30 fps on mid-range mobile | ⬜ needs hardware |
| 5-minute soak with zero console output | ⬜ needs a longer run |
| Quest objective progress persisted | ⬜ schema change to v3 |

## Releases

| Version | Theme | Contents |
| --- | --- | --- |
| **v0.9.0** (current) | Vertical slice | All six phases except the hardware-dependent checks in phase 6 |
| **v1.0.0** | Ship | Real-GPU profiling pass, save v3 with objective progress, audio mix, mobile pass, CI |
| **v1.1.0** | Depth | Second enemy type, dungeon boss, block/parry, equipment slots |
| **v1.2.0** | World | Second village, fast travel, weather, fishing/mining |

## Known gaps carried into v1.0

- Quest *objective* progress is not saved (v2 schema stores only `active` / `completed`), so a half-finished kill quest restarts its counter on load.
- One enemy type; no ranged enemies, no boss.
- Dungeon has no ceiling except over room B, so the third-person camera stays usable.
- No step-up / ledge mantle: the player can be blocked by a 20 cm lip.
- Touch layout is wired but unverified on hardware.

## Non-goals

Multiplayer · server-side saves · mobile app wrappers · photoreal rendering · a physics engine (capsule + raycast is deliberate).
