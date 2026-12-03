/**
 * A-06: recorded sound effects, when they exist.
 *
 * Every sound in the game is synthesised today, which keeps the bundle small and
 * the licensing trivial but leaves the hits sounding like a synth. This module is
 * the seam for real audio: drop CC0 files into `game/public/audio/`, list them in
 * `game/src/data/sfx.json`, and the loader swaps them in. Anything not listed —
 * or listed but missing — keeps its synthesised version, so the game never
 * depends on a file it cannot ship.
 *
 * CC0 sources that fit this game (verify the licence before shipping):
 *   - freesound.org, filtered to CC0
 *   - opengameart.org, filtered to CC0
 *   - sonniss.com GDC game audio bundles (royalty free, check the terms)
 *
 * Do not invent a URL. If a file cannot be fetched, the fallback is the point.
 */

export interface SfxFile {
  /** Matches an SfxName in AudioManager. */
  name: string;
  /** Path under the site root, e.g. "audio/hit.ogg". */
  url: string;
  /** Where it came from and under what licence. Required, on purpose. */
  source: string;
  licence: string;
}

export interface SfxManifest {
  files: SfxFile[];
}

const MANIFEST_URL = 'audio/sfx.json';

/**
 * Fetches the manifest and reports which names have a recorded file. A missing
 * manifest is normal — it means "synthesise everything".
 */
export async function loadSfxManifest(
  base = '',
): Promise<{ files: Map<string, SfxFile>; available: boolean }> {
  const files = new Map<string, SfxFile>();
  try {
    const response = await fetch(`${base}${MANIFEST_URL}`, { cache: 'no-cache' });
    if (!response.ok) return { files, available: false };
    const data = (await response.json()) as SfxManifest;
    for (const file of data.files ?? []) {
      // A file without provenance is not shippable; skip it rather than guess.
      if (!file?.name || !file?.url || !file?.licence || !file?.source) continue;
      files.set(file.name, file);
    }
    return { files, available: files.size > 0 };
  } catch {
    return { files, available: false };
  }
}
