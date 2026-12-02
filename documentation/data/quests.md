# `quests.json`

Every quest is one object in `game/src/data/quests.json`. Quests are offered by
an NPC, advanced by bus events, and closed when every objective counter reaches
its target.

## Fields

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `id` | string | yes | Unique. Used by saves, dialogue `action: "accept"` and `"turnin"`. |
| `title` | string | yes | Shown in the tracker and the quest log. |
| `description` | string | yes | One paragraph, shown in the log and the offer dialogue. |
| `giver` | string | yes | Dialogue id of the NPC (`elder`, `villager_a` … `villager_d`). |
| `requires` | string[] | no | Quest ids that must be **completed** before this one is offered. |
| `excludes` | string[] | no | Mutually exclusive quests. Accepting this one closes the others for good. |
| `objectives` | array | yes | See below. Progress is per-objective, clamped to `count`. |
| `rewards` | object | yes | `{ xp: number, items: [{ id, count }] }`, granted on completion. |
| `journalNote` | string | no | The line written into the journal when the quest closes. |

## Objectives

```json
{ "type": "kill", "targetId": "goblin", "count": 3 }
```

| `type` | `targetId` means | Advanced by |
| --- | --- | --- |
| `kill` | enemy type from `enemies.json` | `enemy:killed` |
| `collect` | item id from `items.json` | `item:collected` |
| `talk` | NPC dialogue id | `npc:talked` |

Counters are saved per quest and clamped on load, so a hand-edited save cannot
complete a quest by claiming 999 kills.

## Branching

A pair of quests that list each other in `excludes` is a branch:

```json
{ "id": "q_nest_burn", "excludes": ["q_nest_spare"], "journalNote": "You burned the nest out…" }
```

Taking one sets the other unavailable (`QuestSystem.isAvailable` returns false
once the sibling is active or completed). The dialogue action `accept` returns
`false` for the closed side and the game toasts "You already chose the other
path". When the taken quest completes, the journal records the sibling it left
undone under *Left undone*.

## Completion

1. `completed` gains the id.
2. A journal entry is pushed: `{ id, at: Date.now(), note, skipped }`.
3. `quest:completed` fires (the shrine lights on `q_vale`).
4. XP and items are granted through the deps passed to `QuestSystem`.

## Related

- Dialogue offers: `game/src/data/dialogue.json`, `action: "accept" | "turnin"`.
- Tracking: one quest is pinned in the HUD and on the minimap; it persists in
  the save as `quests.tracked`.
