# Documentation

Reference for the systems that carry state. Each page documents a data file or a
runtime contract, with the fields that actually exist in the code — not an
aspiration.

| Page | Covers |
| --- | --- |
| [architecture.md](architecture.md) | Module layout, the fixed-step loop, render pipeline |
| [data/quests.md](data/quests.md) | `quests.json` — objectives, gating, branching, journal |
| [data/items.md](data/items.md) | `items.json` — types, stats, damage types, gear sets |
| [data/enemies.md](data/enemies.md) | `enemies.json` — stats, ranged behaviour, resistances |
| [data/structures.md](data/structures.md) | `structures.json` — the prop format and the editor |
| [save-schema.md](save-schema.md) | Save v3, migration, export/import |
| [performance.md](performance.md) | How to measure the game on your own hardware |
| [localisation.md](localisation.md) | The string table, `t()`, and adding a locale |

## Editing content

All gameplay content is data. Change a JSON file, run `npm run build`, and commit
`play/` with the change — CI fails if `play/` is stale.

```bash
npm test          # 50 unit tests
npm run test:e2e  # headless Chrome: boot → play → save → continue
npm run build     # rebuild play/
```

Validate a data file by loading the game: a malformed entry throws at boot and the
E2E smoke test catches it before Pages publishes.
