# Structure editor

A plan-view editor for the props the world builder reads from
`game/src/data/structures.json`.

Open `/editor/` on the published site (or `editor/index.html` locally), click the
grid to drop a structure, drag to move it, and edit each part: shape, size,
offset, colour and whether it is solid. **Export JSON** downloads a
`structures.json` that replaces `game/src/data/structures.json`; rebuild and the
new props appear in the game with colliders.

The copy of `structures.json` beside this page is the seed the editor loads on
first open. Refresh it after the game data changes:

```
cp game/src/data/structures.json editor/structures.json
```

Units are metres, matching the world: X and Z are the plan axes, `offset[1]` is
height above the ground sample. Solid parts become axis-aligned colliders sized
to the primitive's footprint.
