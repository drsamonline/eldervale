# `enemies.json`

One object per enemy type in `game/src/data/enemies.json`. Spawns live in
`WorldBuilder` and reference these keys.

## Fields

| Field | Type | Meaning |
| --- | --- | --- |
| `name` | string | Boss bar label and kill messages. |
| `hp` | number | Pool. Elites scale this in the spawn table. |
| `damage` | number | Per hit. |
| `speed` | number | Metres per second while chasing. |
| `xp` | number | Granted on death. |
| `attackRange` | number | Melee reach, or firing range when `ranged`. |
| `attackCooldown` | number | Seconds between attacks. |
| `windup` | number | Seconds of telegraph before a hit lands. The ground ring closes over this window. |
| `ranged` | boolean | Fires projectiles instead of swinging. |
| `volley` | number | Projectiles per attack (`ranged` only). |
| `resist` | `{ fire?, frost? }` | Damage multiplier per element. 1.5 = weak, 0.6 = resistant. |

## Resistances in play

| Type | Fire | Frost | Reads as |
| --- | --- | --- | --- |
| `goblin`, `archer` | 1.0 | 1.25 | thin blood, hates cold |
| `hound`, `alpha` | 1.5 | 0.75 | fears flame, thick fur |
| `brute` | 0.8 | 1.3 | shrugs off fire |
| `cultist` | 1.3 | 0.4 | made of cold |
| `warden`, `bog`, `choir` | 0.6–1.4 | 0.5–0.7 | bosses resist both |

## Behaviour

The FSM is `patrol → alert → chase → attack → stagger → dead`. Archers and
cultists hold range and strafe perpendicular to the line of sight, flipping
direction every 1.4–3 s. Bosses wake when the player enters their arena on the
same level (the check is height-gated), play three phases as health drops, and
seal their arena with a portcullis.

## Drops

Drop tables live in `main.ts` under `lootTable`; a killed enemy rolls its type's
entry. Bosses drop a unique item: `bog_heart`, `choir_bell`, `warden_plate`.

## Visuals

`AssetManager` builds each type procedurally: a palette, a bulk factor and a
scale. Add a type by extending `CharacterId`, giving it a palette branch, and
mapping it in `main.ts` where spawn types become character ids.
