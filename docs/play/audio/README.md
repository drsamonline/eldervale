# Recorded sound effects

The game synthesises every sound, so it ships with no audio files and no licence
obligations. This folder is the seam for real audio.

1. Put a CC0 `.ogg` file here (OGG, ≤128 kbps, ≤6 MB — the same budget as the
   rest of the project).
2. Add an entry to `sfx.json`:

```json
{
  "files": [
    { "name": "hit", "url": "audio/hit.ogg", "source": "freesound.org/people/x/sounds/123", "licence": "CC0 1.0" }
  ]
}
```

`name` must match one of the sound names in `game/src/audio/AudioManager.ts`
(`swing`, `hit`, `miss`, `hurt`, `jump`, `pickup`, `ui`, `quest`, `levelup`,
`death`, `door`, `talk`, `parry`, `thunder`, `growl`, `death_cry`, `step_wet`).

An entry without a `source` and a `licence` is skipped on purpose: nothing ships
without provenance. Anything not listed, or listed but missing, keeps its
synthesised version — the game never depends on a file it cannot serve.

Verify the licence yourself before shipping. Do not add a URL you have not
fetched and checked.
