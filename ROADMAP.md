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
| Unit tests for save / quests / inventory | ✅ 27 tests |
| Adaptive quality stepping | ✅ |
| PWA install + offline shell | ✅ |
| Quest objective progress persisted (save v3) | ✅ |
| Ranged enemy + projectile pool | ✅ |
| Boss phases (3) + arena wake + variants | ✅ |
| Multi-slot saves + picker | ✅ |

## Releases

| Version | Theme | Contents |
| --- | --- | --- |
| **v0.9.0** | Vertical slice | All six phases except the hardware-dependent checks in phase 6 |
| **v0.10.0** | Depth pass | Save v3 (objective progress) · 0.35 m step-up · hound + Warden boss · 4th quest |
| **v0.11.0** | Combat depth | Ranged archers + projectile pool · Warden 3-phase scaling · 3 save slots with a picker |
| **v0.12.0** | Boss & polish | Shot leading · Warden arena trigger + sweep/slam variants · slot delete |
| **v0.13.0** | Ship hardening | 27 unit tests in CI · PWA install + offline shell · footsteps by surface |
| **v0.14.0** | Combat & orientation | Block / parry / guard break · minimap + compass · adaptive quality |
| **v0.15.0** | Verbs & world | Dodge roll · crafting + loot drops · rain with wet surfaces |
| **v0.15.1** | Control fixes | Talking no longer pauses · dialogue keys + clicks · picker stacking |
| **v0.16.0** | Progression | Equipment slots · quest chain prerequisites · lightning + thunder |
| **v0.17.0** | Depth | Skill tree (9 nodes) · far-bank village + bridge · photo mode |
| **v0.18.0** | Polish | Respec + skill pip · fog-of-war minimap · archer volleys |
| **v0.19.0** | Content | Cottage interiors · fire/frost weapons · two elites |
| **v0.20.0** | Breadth | Second boss · elemental resistances · touch controls wired |
| **v0.21.0** | Fit and finish | Adaptive render scale · boss health bar · recipe discovery |
| **v0.22.0** | Navigation | Autosave flash · slot rename · quest tracking + map pin · landing gallery |
| **v0.23.0** | Direction and mood | Waypoint chevron · snow · enemy voices |
| **v0.24.0** | Tools and space | Frame-log harness · save export/import · dungeon upper floor |
| **v0.25.0** | Consequences | Arena portcullis · gear sets · branching quest pair |
| **v0.26.0** | Readability | Attack telegraphs · hearth crafting · free photo camera |
| **v0.27.0** | Payoff | Telegraph shapes per attack · arena chest · photo shutter |
| **v0.28.0** | Reach | World-changing quest chain · archer strafe · accessibility settings |
| **v0.29.0** | Assurance | Dispose audit + leak test · E2E smoke in CI · frost cultist |
| **v0.30.0** | Authoring | Third boss + closing arc · JSON structures · mobile tuning |
| **v0.31.0** | Home and air | Eight cottage interiors · ambient beds · structure editor page |
| **v0.32.0** | Visible and recorded | Gear on the model · quest journal · data documentation |
| **v0.33.0** | Guardrails | Coverage gate · split chunks · snow ritual |
| **v0.34.0** | Resistance | Shield knight · settings reset · save thumbnails |
| **v0.35.0** | Depth | Far-bank quest chain · editor undo · documentation site |
| **v0.36.0** | Range and options | Hybrid boss · six more recipes · hardware handoff |
| **v0.37.0** | Payoff and reach | Gated fifth boss · River set · localisation scaffold |
| **v0.38.0** | Two languages | Menus and settings localised · full Hindi bundle |
| **v0.39.0** | Feel and onboarding | Attack buffering · conditional dialogue · first-run hints |
| **v0.40.0** | Targeting and display | Lock-on · alert propagation · FOV / brightness / HUD scale |
| **v0.41.0** | Contact and company | Hit sparks and decals · pack behaviour · adaptive music |
| **v0.42.0** | Paths and pressure | Dungeon navigation · positional audio · timed quests |
| **v0.43.0** | Loot and rooms | Rarity rolls · reverb zones · controller glyphs |
| **v0.44.0** | Space and stance | Village stash · dungeon ceiling · poise meter |
| **v0.45.0** | Breath and first impressions | Exhaustion · quick-slots · painted loading scene |
| **v0.46.0** | Night and standing | Night spawns · faction reputation · ground broad phase |
| **v0.47.0** | Trade and aim | Trader with standing prices · aim assist · comparison tooltips |
| **v0.48.0** | Routes and feel | Authored patrols · pad rebinding · weapon classes |
| **v0.49.0** | Riposte and reach | Riposte · attack-cancel · ducking · screen-reader labels |
| **v0.50.0** | Weather, curve, audio seam | Foliage wind · difficulty curve · recorded-SFX pipeline |
| **v0.51.0** | Falls, stings and chunks | Directional deaths · aggro stinger · chunked props |
| **v0.52.0** | Kinds, glyphs, voices | Slash/blunt resistances · glyph atlas · voice-over seam |
| **v0.53.0** | Rails, drags, rooms | Cutscene camera · drag-and-drop · dungeon zone culling |
| **v0.54.0** | Off the main thread | Nav BFS in a worker · decisions recorded for every partial |
| **v0.55.0** | Content pass | Three quests for Bram and Tavin · 18 total |
| **v0.56.0** | Sena and Odo | Six more quests and a branch · 24 total · turn-in node fix |
| **v0.57.0** | Maro, and a test with teeth | Five elder quests · 29 total · E2E proves every giver can be turned in to |
| **v0.58.0** | Rules with a home | Dialogue routing extracted and unit-tested · cross-giver chains · 32 quests |
| **v0.59.0** | The ridge | Fourth settlement, trader and giver · save tests for the new fields |
| **v0.60.0** | The barrow | A data-authored dungeon above the hamlet · its keeper · a quest |
| **v0.61.0** | Behind the seal | Deep barrow room · keeper-gated door · three more for Odo |
| **v0.62.0** | Playtest fixes | No spawns in town · ranged enemies are closable · exhaustion no longer blocks attacks |
| **v0.63.0** | Nothing starves | Herbs regrow · enemies return · two impossible quests fixed · feasibility tests |
| **v0.64.0** | Teach the guard | Boss hint on first aggro · under-levelled warning · progression audited |
| **v0.65.0** | Learn by doing | Practice dummy · block/parry/riposte objectives · three drill quests |
| **v0.66.0** | Five verbs | Dodge and lock-on drills · three more for Sena · E2E crash fixed |
| **v0.67.0** | Feel | Trauma shake · tiered hit-stop · shake slider · save no longer blocks |
| **v0.68.0** | Camera, mix, focus | Frame-rate-independent follow · dB ducking · focus on every screen |
| **v0.69.0** | Sight, saves, stuck | Line-of-sight perception · corrupt-save recovery · wedged-player recovery |
| **v0.70.0** | Walls, voices, a build | Shots stop at walls · barks · itch.io package and page copy |
| **v0.71.0** | Sticks and bindings | Radial deadzone · lock-on on the pad · a binding audit |
| **v0.72.0** | Seeds and headroom | Seeded barrow interior · master limiter |
| **v0.73.0** | The RPG table | Per-level player growth · balance bands as tests · hound and archer retuned |
| **v0.74.0** | Bosses that are bosses | HP into the 25–60 band · a test that guarding wins and trading loses |
| **v0.75.0** | A keeper worth the bar | Its own enemy type at 420 HP · a mini-boss band · the quest retargeted |
| **v0.76.0** | Spawns as data | Every enemy spawn in one file · the feasibility table reads it |
| **v0.77.0** | Both dungeons vary | Seeded dungeon interior · herbs and NPCs as data · a talk-target test |
| **v0.78.0** | Everything placed is data | Pads and patrol routes in world.json · a New Layout button |
| **v0.79.0** | The seed travels with the run | Seed saved, stored and restored · reload once on a mismatched save |
| **v0.80.0** | The seed is always persisted | Boot writes the effective seed · the E2E checks a seeded save |
| **v0.81.0** (current) | Written down, and visible | AGENTS.md · the menu draws the run layout |
| **v1.0.0** | Ship | Real-GPU profiling pass, audio mix, mobile pass, E2E smoke in CI |
| **v1.1.0** | Combat depth | Block/parry, dodge roll, equipment slots, boss arena trigger |
| **v1.2.0** | World | Second village, fast travel, weather, fishing/mining |

## Known gaps carried into v1.0

- The Warden has three attack variants (slash/sweep/slam) but they share one swing animation; only reach, timing and damage differ.
- Dungeon has no ceiling except over room B, so the third-person camera stays usable.
- No mantle onto ledges higher than 0.35 m.
- Touch layout is wired but unverified on hardware.

## Non-goals

Multiplayer · server-side saves · mobile app wrappers · photoreal rendering · a physics engine (capsule + raycast is deliberate).
