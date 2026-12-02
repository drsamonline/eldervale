# Architecture

## Layout

```
index.html                    landing page (static, not built)
play/                         built game — output of `npm run build`
game/
  index.html                  Vite entry
  public/assets/manifest.json loader manifest (empty = procedural everything)
  public/draco/               DRACO decoder drop-in
  public/basis/               KTX2 transcoder drop-in
  src/
    main.ts                   Game class: boot, loop, interaction, save/load
    core/Engine.ts            renderer, composer, resize, quality presets
    core/AssetManager.ts      GLTF/DRACO/KTX2/Meshopt + procedural rig fallback
    core/InputManager.ts      keyboard/mouse/gamepad/touch, rebindable actions
    core/EventBus.ts          typed pub/sub
    core/SaveSystem.ts        v2 schema, migrate(), corruption recovery
    world/Terrain.ts          heightfield, sampling, water shader
    world/WorldBuilder.ts     village, dungeon, forest LOD, colliders, spawns
    world/DayNight.ts         sun orbit, sky shader, fog lerp, lanterns
    entities/Entity.ts        transform, interpolation, disposal
    entities/Player.ts        controller, camera, animation state machine
    entities/NPC.ts           idle routine, quest marker
    entities/Enemy.ts         goblin FSM
    systems/CombatSystem.ts   hit queries, hit-stop, damage numbers
    systems/QuestSystem.ts    objectives, rewards
    systems/InventorySystem.ts
    ui/*.ts                   HUD, Dialogue, Inventory, QuestLog, MainMenu, LoadingScreen
    audio/AudioManager.ts     Howler + synthesised WAV data URIs
    data/*.json               items, quests, dialogue, enemies
```

## Frame

```
requestAnimationFrame
  ├─ input.update()            poll gamepad, fold touch + keyboard into moveAxis
  ├─ engine.resetInfo()        clear draw-call counters (composer renders several passes)
  ├─ accumulator += dt * hitstopScale
  ├─ while (accumulator >= 1/60 && steps < 5) fixedUpdate(1/60)
  │    ├─ player.update()      look → timers → movement → actions → mixer → camera
  │    ├─ enemies.update()     FSM tick, terrain snap, collider push-out
  │    ├─ npcs.update()        idle clip + head look-around
  │    ├─ combat.update()      damage-number pool, hit-stop timer
  │    ├─ world.update()       re-bucket tree LOD when the player moved > 8 m
  │    ├─ dayNight.update()    sun orbit, sky/fog/lantern lerp
  │    ├─ updateInteraction()  nearest NPC / herb / lever within 3.2 m
  │    └─ input.endStep()      clear edge-triggered actions
  ├─ renderScene(alpha)        interpolate entity positions between steps
  └─ engine.render()           RenderPass → Bloom → Vignette → OutputPass → SMAA
```

## Data flow

```
InputManager ──► Player ──► CombatSystem ──► Enemy.takeDamage ──► EventBus "enemy:killed"
                                                     │
                     ┌───────────────────────────────┼──────────────────────┐
                     ▼                               ▼                      ▼
              QuestSystem.advance()            HUD (xp bar)          Game (killedEnemyIds)
                     │
                     ▼
             "quest:completed" ──► rewards ──► InventorySystem ──► HUD hotbar
                              └──► Game.save()  (autosave on completion)
```

No system holds a reference to another system's entities. The only shared mutable
objects are the terrain (read-only sampling) and the world's collider list.

## Key decisions

| Area | Decision | Reason |
| --- | --- | --- |
| Physics | Capsule + raycast ground snap, no engine | Deterministic, ~0 cost, enough for one slope limit |
| Ground rays | 32×32 invisible `collisionProxy` mesh | 2k triangles per ray instead of 32k |
| Collision | Circle-vs-AABB / circle-vs-cylinder push-out in XZ | O(n) with a cheap vertical-span reject; ~500 colliders |
| Animation | `AnimationMixer` over procedurally generated clips | Same API as GLB clips, so a real rig drops in unchanged |
| Characters | One merged `SkinnedMesh`, 12 bones, vertex colours | 1 draw call each, no texture atlas needed |
| Static props | Merged per group (village = 1 mesh, dungeon = 1 mesh) | Draw-call budget with zero batching work at runtime |
| Foliage | 3 `InstancedMesh` tiers, re-bucketed on movement | 3 draw calls for 460 trees; rebuild only every 8 m |
| Camera | Raycast pull-in with snap-in / ease-out | Never clips; never lags through a wall |
| Damage numbers | 24 pre-allocated sprites with their own canvas | Zero allocation on hit |
| Save | Versioned JSON, `migrate()` never throws | Corrupt save → fresh game + toast |
| Assets | Manifest-driven, procedural fallback | Missing file can never break boot |

## Budget enforcement

- `renderer.info.autoReset = false` — the composer renders five passes; auto-reset
  would report only the last fullscreen quad.
- `F3` overlay prints calls / triangles / geometries / textures / enemies.
- Quality presets: `low` (pixelRatio 1, no bloom, no shadows), `medium` (1.35 cap,
  bloom, shadows), `high` (2.0 cap, stronger bloom, shadows).
