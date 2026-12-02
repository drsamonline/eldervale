/**
 * Versioned localStorage persistence.
 *
 * v2 is the current schema. migrate() upgrades v1 saves in place and never
 * throws: an unreadable blob returns null so the caller can start a new game
 * and show "Save unreadable".
 */

export const SAVE_VERSION = 2;
export const SAVE_KEY = 'eldervale.save';

export interface SaveSlotItem {
  id: string;
  count: number;
}

export interface SaveDataV2 {
  version: 2;
  timestamp: number;
  player: {
    pos: [number, number, number];
    hp: number;
    stamina: number;
    level: number;
    xp: number;
    inventory: SaveSlotItem[];
    equipped: string | null;
  };
  quests: {
    active: string[];
    completed: string[];
  };
  world: {
    timeOfDay: number;
    enemiesKilled: string[];
    herbsCollected: string[];
  };
  settings: {
    volume: number;
    sensitivity: number;
    invertY: boolean;
    quality: 'low' | 'medium' | 'high';
    bindings: Record<string, string[]>;
  };
}

/** Shape written by the very first build of the game. */
interface SaveDataV1 {
  version: 1;
  timestamp: number;
  player: {
    pos: [number, number, number];
    hp: number;
    level: number;
    xp: number;
    inventory: SaveSlotItem[];
    equipped: string | null;
  };
  quests: { active: string[]; completed: string[] };
  timeOfDay: number;
}

export interface SettingsSnapshot {
  volume: number;
  sensitivity: number;
  invertY: boolean;
  quality: 'low' | 'medium' | 'high';
  bindings: Record<string, string[]>;
}

export const DEFAULT_SETTINGS: SettingsSnapshot = {
  volume: 0.7,
  sensitivity: 1,
  invertY: false,
  quality: 'medium',
  bindings: {},
};

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function asSlotArray(v: unknown): SaveSlotItem[] {
  if (!Array.isArray(v)) return [];
  const out: SaveSlotItem[] = [];
  for (const entry of v) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.id !== 'string') continue;
    const count = isFiniteNumber(rec.count) ? Math.max(1, Math.floor(rec.count)) : 1;
    out.push({ id: rec.id, count });
  }
  return out;
}

function asVec3(v: unknown): [number, number, number] {
  if (Array.isArray(v) && v.length >= 3) {
    const [x, y, z] = v;
    if (isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(z)) return [x, y, z];
  }
  return [0, 0, 0];
}

export class SaveSystem {
  /** Set when load() found data it could not read — the UI surfaces this once. */
  static lastLoadFailed = false;

  static hasSave(): boolean {
    try {
      return localStorage.getItem(SAVE_KEY) !== null;
    } catch {
      return false;
    }
  }

  static write(data: SaveDataV2): boolean {
    try {
      const payload: SaveDataV2 = { ...data, version: SAVE_VERSION, timestamp: Date.now() };
      localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
      return true;
    } catch (err) {
      console.warn('[SaveSystem] write failed (storage full or blocked)', err);
      return false;
    }
  }

  static read(): SaveDataV2 | null {
    this.lastLoadFailed = false;
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(SAVE_KEY);
    } catch {
      this.lastLoadFailed = true;
      return null;
    }
    if (!raw) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.lastLoadFailed = true;
      console.warn('[SaveSystem] save is not valid JSON — ignoring it');
      return null;
    }

    try {
      const migrated = this.migrate(parsed);
      if (!migrated) this.lastLoadFailed = true;
      return migrated;
    } catch (err) {
      this.lastLoadFailed = true;
      console.warn('[SaveSystem] migration failed', err);
      return null;
    }
  }

  static clear(): void {
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch {
      /* storage blocked — nothing to clear */
    }
  }

  /**
   * Bring any older save up to the current schema. Returns null when the blob is
   * too broken to salvage, so callers can fall back to a fresh game.
   */
  static migrate(raw: unknown): SaveDataV2 | null {
    if (!raw || typeof raw !== 'object') return null;
    const rec = raw as Record<string, unknown>;
    const version = isFiniteNumber(rec.version) ? rec.version : 1;

    if (version >= SAVE_VERSION) {
      return this.coerceV2(rec);
    }

    if (version === 1) {
      const old = rec as unknown as Partial<SaveDataV1>;
      const player = (old.player ?? {}) as Partial<SaveDataV1['player']>;
      const quests = (old.quests ?? {}) as Partial<SaveDataV1['quests']>;
      // v1 had no stamina / world block / settings; synthesise sane defaults.
      const migrated: SaveDataV2 = {
        version: 2,
        timestamp: isFiniteNumber(old.timestamp) ? old.timestamp : Date.now(),
        player: {
          pos: asVec3(player.pos),
          hp: isFiniteNumber(player.hp) ? player.hp : 100,
          stamina: 100,
          level: isFiniteNumber(player.level) ? Math.max(1, Math.floor(player.level)) : 1,
          xp: isFiniteNumber(player.xp) ? Math.max(0, player.xp) : 0,
          inventory: asSlotArray(player.inventory),
          equipped: typeof player.equipped === 'string' ? player.equipped : null,
        },
        quests: {
          active: asStringArray(quests.active),
          completed: asStringArray(quests.completed),
        },
        world: {
          timeOfDay: isFiniteNumber(old.timeOfDay) ? old.timeOfDay : 0.3,
          enemiesKilled: [],
          herbsCollected: [],
        },
        settings: { ...DEFAULT_SETTINGS, bindings: {} },
      };
      console.info('[SaveSystem] migrated save v1 → v2');
      return migrated;
    }

    console.warn(`[SaveSystem] unknown save version ${String(version)}`);
    return null;
  }

  /** Validates an already-v2 blob field by field so a partial write cannot crash the game. */
  private static coerceV2(rec: Record<string, unknown>): SaveDataV2 | null {
    const player = (rec.player ?? {}) as Record<string, unknown>;
    const quests = (rec.quests ?? {}) as Record<string, unknown>;
    const world = (rec.world ?? {}) as Record<string, unknown>;
    const settings = (rec.settings ?? {}) as Record<string, unknown>;
    if (!rec.player || typeof rec.player !== 'object') return null;

    const quality = settings.quality;
    const qualityOk: 'low' | 'medium' | 'high' =
      quality === 'low' || quality === 'high' || quality === 'medium' ? quality : 'medium';

    const bindings: Record<string, string[]> = {};
    if (settings.bindings && typeof settings.bindings === 'object') {
      for (const [k, v] of Object.entries(settings.bindings as Record<string, unknown>)) {
        if (Array.isArray(v)) bindings[k] = asStringArray(v);
      }
    }

    return {
      version: 2,
      timestamp: isFiniteNumber(rec.timestamp) ? rec.timestamp : Date.now(),
      player: {
        pos: asVec3(player.pos),
        hp: isFiniteNumber(player.hp) ? player.hp : 100,
        stamina: isFiniteNumber(player.stamina) ? player.stamina : 100,
        level: isFiniteNumber(player.level) ? Math.max(1, Math.floor(player.level)) : 1,
        xp: isFiniteNumber(player.xp) ? Math.max(0, player.xp) : 0,
        inventory: asSlotArray(player.inventory),
        equipped: typeof player.equipped === 'string' ? player.equipped : null,
      },
      quests: {
        active: asStringArray(quests.active),
        completed: asStringArray(quests.completed),
      },
      world: {
        timeOfDay: isFiniteNumber(world.timeOfDay) ? world.timeOfDay : 0.3,
        enemiesKilled: asStringArray(world.enemiesKilled),
        herbsCollected: asStringArray(world.herbsCollected),
      },
      settings: {
        volume: isFiniteNumber(settings.volume) ? settings.volume : DEFAULT_SETTINGS.volume,
        sensitivity: isFiniteNumber(settings.sensitivity)
          ? settings.sensitivity
          : DEFAULT_SETTINGS.sensitivity,
        invertY: settings.invertY === true,
        quality: qualityOk,
        bindings,
      },
    };
  }
}
