# `items.json`

Every item is one object in `game/src/data/items.json`. Items are shared by the
inventory, crafting recipes, quest rewards and enemy drops.

## Fields

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `id` | string | yes | Unique. Referenced by recipes, quests and drop tables. |
| `name` | string | yes | Shown in the bag, tooltips and toasts. |
| `type` | `weapon` \| `armor` \| `trinket` \| `consumable` \| `material` | yes | Decides which slot it can occupy and whether it can be used. |
| `stack` | number | yes | Maximum per inventory slot (1 for gear). |
| `icon` | string | yes | Two-letter glyph drawn in the bag. |
| `desc` | string | yes | Tooltip line. |
| `stats` | object | no | `{ damage, hp, reduction, stamina }`, summed across equipped gear. |
| `damageType` | `physical` \| `fire` \| `frost` | weapons only | Chooses the rider: fire burns 3 dps for 3 s, frost slows to 55 %. |
| `set` | string | no | Set id; see *Gear sets*. |

## Gear sets

`GEAR_SETS` in `game/src/systems/InventorySystem.ts` lists the sets and their
bonus. A piece only counts while it is **equipped**, and the bonus applies only
when every piece is worn.

| Set | Pieces | Bonus |
| --- | --- | --- |
| `trophy` — Trophy Kit | `leather_vest`, `tooth_charm` | +4 damage, +15 % stamina |
| `drowned` — Drowned Regalia | `warden_plate`, `bog_heart` | +25 max HP, +5 % reduction |

`InventorySystem.setProgress()` returns `{ set, worn, complete }` for the UI; the
inventory shows a green "Set complete" row when `complete` is true.

## Resistances

Damage types meet enemy resistances before the hit lands, so the number you see
is the number that was dealt:

```
damage = max(1, round(baseDamage * enemy.damageMultiplier(type)))
```

`physical` is always 1. See [enemies.md](enemies.md) for the per-type table.

## Armour visuals

Equipping armour or a trinket changes the player model: `Player.setGearVisual`
attaches a plate to the `chest` bone (plus shoulder pads for `warden_plate`) and
a glowing bead at the `hips` for trinkets. The mapping lives in `Player.ts`
(`ARMOUR`, `TRINKET`) — add an entry there when you add gear that should show.
