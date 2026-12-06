# Working on this repo

Notes for whoever picks this up next — human or agent. The README says what the
game is; this says how to change it without breaking it.

## The shape

```
game/            Vite root: index.html (all overlay markup + CSS), src/
  src/core/      Engine, input, save, i18n, smoothing, stick shaping
  src/entities/  Player, Enemy
  src/systems/   Combat, inventory, quests, skills, feel, difficulty curve
  src/world/     Terrain, WorldBuilder, nav, perception, seeded placement
  src/ui/        HUD, menus, modals, focus manager, dialogue routing
  src/data/      Eleven JSON files — see "Data is the content" below
play/            Built output, committed. Pages serves the repo root.
tests/           18 vitest files + e2e/smoke.mjs
tools/           build_docs, package_itch
documentation/   Long-form docs + the built docs site
```

## Build, test, ship

```bash
npm install
npm run typecheck      # tsc --noEmit, strict
npm test               # vitest, 148 tests
npm run test:e2e       # headless Chrome, 12 checks (needs CHROME_PATH)
npm run build          # tsc + vite → play/
npm run docs:build     # documentation/site/index.html
npm run package:itch   # eldervale-itch.zip
```

CI runs typecheck → coverage-gated tests → build → gzip budget → `play/` is
fresh → docs are fresh → the E2E. **A commit that only changes `game/src` without
rebuilding `play/` will fail the freshness check.** Always `npm run build` before
committing, and commit `play/` with it.

## Data is the content

Nothing that decides *where something is* or *what it does* lives in code:

| File | Owns | Read by |
| --- | --- | --- |
| `spawns.json` | 10 enemy zones + 5 bosses | WorldBuilder, quest-feasibility test |
| `world.json` | herb sites, NPCs, terrain pads, patrol routes | Terrain, WorldBuilder, tests |
| `structures.json` | buildings, walls, the barrow | WorldBuilder |
| `quests.json` | 46 quests with requires/excludes | game, tests |
| `dialogue.json` | every line, every branch | DialogueUI, tests |
| `enemies.json` | stats, resists, ranged behaviour | game, balance test |
| `items.json` | weapons, armour, trinkets, weapon classes | inventory |
| `recipes.json` · `skills.json` · `barks.json` · `strings.json` | crafting, skill tree, enemy barks, i18n | their systems |

If you add a placement table to a `.ts` file, a test cannot see it and it will
drift. Put it in one of these.

## The rules that cost us a bug each

These are not style preferences. Each one is a bug that shipped.

- **Never bind a quest objective to a name the world does not spawn.** The
  feasibility test reads `spawns.json` and `world.json`; if you add a quest, run
  `npm test` and let it tell you.
- **Turn-in nodes are `turnin_<id without q_>`.** The lookup strips the prefix.
  Getting this wrong is silent: it falls back to a generic node, and a giver with
  no generic node cannot be talked to at all.
- **A generator must never touch a global RNG.** Seeded placement comes from
  `world/seeded.ts` only, or the same seed gives a different room on reload.
- **The seed travels with the run** — URL, then localStorage, then a default.
  Any new persistent state that affects the layout must go in the save too.
- **Camera follow is `1 - exp(-rate * dt)`.** A fixed `lerp(a, b, rate * dt)` is
  frame-rate dependent; the test at `tests/camera-smoothing.test.ts` proves it.
- **Sticks use a radial deadzone with a rescale.** Per-axis checks clip diagonals
  and snap movement to eight directions.
- **One owner for shake and hit-stop**: `systems/Feel.ts`. Combat reports a tier;
  it does not keep its own timer. Shake decays in *real* time.
- **Every panel must take focus when it opens.** `ui/FocusManager.ts` watches the
  panels; do not add a modal outside `.modal` or it will be keyboard-hostile.
- **Balance bands are tests.** `tests/balance.test.ts` asserts normal enemies die
  in 2–4 hits, the player survives 5–14, a boss takes 25–60, a mini-boss 8–24.
  Retune the data, not the bands, unless you mean to move a tier.

## Testing notes

- **Never pipe vitest into `grep`** — the pipe's exit status masks failures.
  `npx vitest run > /tmp/vt.log 2>&1; echo $?` instead.
- The E2E must not open a second page or reload a live WebGL page: two contexts
  under SwiftShader crash or hang Chromium. It uses one page and calls the game's
  own `loadSlot` to exercise the Continue path.
- The E2E's checks assert *what the player sees*, not that a function ran — e.g.
  "every giver opens a turn-in" checks the dialogue opened on a `turnin_*` node,
  not merely that it opened.
- A test that has never failed is not evidence. When you fix a bug, restore the
  bug, watch the test fail, then fix it again.

## Deploy

Push to `main`. CI must pass; Pages builds from the repo root and serves
`index.html` (landing) and `/play/` (game). The Pages queue is occasionally slow
and has once reported a zero-duration failure — re-run the job rather than
changing code.

## Licensing

PolyForm Noncommercial 1.0.0. All audio is synthesised at runtime; no
third-party assets ship. If you add one, it must be CC0 with provenance recorded
in `game/public/audio/README.md`.
