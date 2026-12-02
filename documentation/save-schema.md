# Save schema

Three slots in `localStorage` under `eldervale:save:<slot>`. The schema is **v3**
and additive changes stay at v3 — new optional fields are read with a fallback.

## Shape

```ts
{
  version: 3,
  name?: string,            // slot label, set by Rename
  timestamp: number,
  player: {
    pos: [x, y, z], hp, stamina, level, xp,
    inventory: [{ id, count }],
    equipped: string | null,  // weapon
    armor?: string | null,
    trinket?: string | null
  },
  quests: {
    active: [{ id, progress: number[] }],
    completed: string[],
    tracked?: string | null,
    journal?: [{ id, at }]     // at = epoch ms
  },
  skills?: { points, unlocked: string[] },
  recipes?: string[],          // discovered recipe ids
  world: { timeOfDay, enemiesKilled: string[], herbsCollected: string[] },
  settings: {
    volume, sensitivity, invertY, quality,
    bindings: Record<string, string[]>,
    palette?: string, reducedMotion?: boolean
  }
}
```

## Rules

- **Never bump the version for an additive field.** Add it optional, read it with
  a fallback, and `migrate()` keeps producing v3.
- **Clamp on load.** Quest progress is clamped to each objective's `count`;
  numbers are checked with `isFiniteNumber` before use.
- **Old files upgrade.** `migrate()` accepts v1 and v2 payloads and produces v3:
  v1 quest ids become `{ id, progress: [] }`, missing blocks are filled from
  `DEFAULT_SETTINGS`.

## Export and import

The slot picker offers **Export** (downloads `<slot>.json`) and **Import** on an
empty slot. Import runs the file through `migrate()` first, so a save from an
older build lands as a valid v3 record. Junk is rejected without touching the
slot.

## Testing

`tests/save-system.test.ts` covers the round trip, an old-file import and junk
rejection. The E2E smoke test saves, opens a fresh page and continues, asserting
hp, inventory and position survive.
