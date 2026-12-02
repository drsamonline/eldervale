# Asset credits

## What ships in this build

Every visual and audio asset in this repository is **generated procedurally at
runtime**. No binary asset files are bundled, which is why the download is about
280 KB gzipped instead of tens of megabytes.

That is a deliberate, documented fallback: this build was produced in an
environment with no outbound access to the CC0 asset hosts listed below, and the
brief's rule is explicit — *if a CC0 asset can't be fetched, use the procedural
fallback and say so, never invent a URL*.

| Asset group | What it is | Where it comes from | Licence |
| --- | --- | --- | --- |
| Player, villagers, goblins | Single-draw-call `SkinnedMesh`, 12 bones, vertex-coloured boxes, merged per character (`src/core/AssetManager.ts`) | Generated in code | Original work, CC0 |
| Animation clips | `idle`, `walk`, `run`, `jump`, `attack1`, `attack2`, `hit`, `death` as procedural `QuaternionKeyframeTrack` data | Generated in code | Original work, CC0 |
| Terrain | 128×128 heightfield from value-noise fBm, vertex colours, 1024² detail mask drawn on a canvas | Generated in code | Original work, CC0 |
| Village, dungeon, fences, well, lanterns | Merged `BoxGeometry` / `ConeGeometry` / `CylinderGeometry` sets | Generated in code | Original work, CC0 |
| Trees, rocks, bushes | Three LOD tiers of merged geometry, drawn as `InstancedMesh` | Generated in code | Original work, CC0 |
| Sky, water | GLSL shaders written for this project | Generated in code | Original work, CC0 |
| Environment lighting | `RoomEnvironment` from three.js examples, pre-filtered with `PMREMGenerator` | three.js repository (`three/examples/jsm/environments/RoomEnvironment.js`) | MIT |
| UI icons, quest markers, damage numbers | Canvas2D drawing | Generated in code | Original work, CC0 |
| All sound effects | Synthesised 22 kHz 16-bit WAV data URIs handed to Howler.js | Generated in code | Original work, CC0 |
| Fonts | System UI stack (`ui-sans-serif`, `system-ui`, …) | Operating system | n/a |

## Drop-in path for real CC0 assets

`public/assets/manifest.json` is the only place the game looks for external
files. Add an entry and the loader will use it instead of the procedural
stand-in:

```json
{
  "items": [
    { "id": "player", "kind": "model", "url": "/assets/models/player.glb" },
    { "id": "goblin", "kind": "model", "url": "/assets/models/goblin.glb" }
  ]
}
```

Valid `id`s are `player`, `villager_a`, `villager_b`, `villager_c`, `elder`,
`goblin`. Any model that fails to download logs a warning and falls back to the
procedural character, so a bad manifest can never hard-fail the game.

Put GLB files in `public/assets/models/`. DRACO decoder files go in
`public/draco/`, KTX2/Basis transcoders in `public/basis/` (both directories are
present and empty).

### CC0 sources the manifest expects (official sites, not per-asset links)

- **Quaternius** — https://quaternius.com — low-poly characters and creatures, CC0.
- **Kenney** — https://kenney.nl — props, UI packs, audio, CC0.
- **Poly Haven** — https://polyhaven.com — HDRIs and PBR textures, CC0.
- **OpenGameArt (CC0 filter)** — https://opengameart.org — music and SFX, CC0.

Record each file you add here with its exact source URL and licence before
committing it.
