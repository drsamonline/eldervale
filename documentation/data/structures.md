# `structures.json`

Props the world builder reads at boot. One structure is a position plus a list of
primitives; the builder merges the parts into **one mesh** (one draw call) and
adds a collider per solid part.

## Shape

```json
{
  "id": "watchtower",
  "x": -44,
  "z": 104,
  "parts": [
    { "shape": "cyl", "size": [2.2, 2.8, 7.5, 8], "offset": [0, 3.75, 0], "colour": 8669507, "solid": true }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `id` | Mesh name in the scene graph — handy when debugging in `?debug=1`. |
| `x`, `z` | World position; the mesh sits on the terrain height at that point. |
| `parts[].shape` | `box`, `cyl` or `cone`. |
| `parts[].size` | `box`: `[w, h, d]` · `cyl`: `[radiusTop, radiusBottom, height, segments]` · `cone`: `[radius, height, segments]`. |
| `parts[].offset` | `[x, y, z]` from the structure origin, in metres. |
| `parts[].colour` | Integer RGB (`0x8a7256` = `9079160`). |
| `parts[].solid` | `true` adds an axis-aligned collider sized to the primitive's footprint. |

## Colliders

Solid parts produce a box collider spanning the part's footprint and from one
metre below the ground to `offset[1] + height`. Steps stay walkable because the
player's step-up tolerance is 0.35 m.

## Editing

Open `/editor/` — a plan-view tool that loads this file, lets you place, drag and
edit parts, and exports the same JSON. Copy the download over
`game/src/data/structures.json`, rebuild, commit.

The editor keeps its own seed copy at `editor/structures.json`; refresh it with
`cp game/src/data/structures.json editor/structures.json` after changing the data.

## Where structures differ from interiors

Cottage interiors are not in this file: they are built procedurally in
`WorldBuilder.buildInteriors` because they need doorway colliders and a per-room
light. Use `structures.json` for open-air props.
