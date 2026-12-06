/**
 * Versioned localStorage persistence.
 *
 * v3 is the current schema: quest objective progress is stored per active quest
 * so a half-finished "kill 3 goblins" survives a reload. Older saves are
 * upgraded in place (v1 → v2 → v3) and never throw: an unreadable blob returns
 * null so the caller can start a new game and show "Save unreadable".
 */

export const SAVE_VERSION = 3;
export const SAVE_KEY = 'eldervale.save';
/** Three manual slots. Slot 1 keeps the original key so old saves still load. */
export const SAVE_SLOTS = 3;

export function slotKey(slot: number): string {
  const clamped = Math.min(SAVE_SLOTS, Math.max(1, Math.floor(slot)));
  return clamped === 1 ? SAVE_KEY : `${SAVE_KEY}.slot${clamped}`;
}

export interface SlotSummary {
  name: string;
  thumb: string;
  slot: number;
  empty: boolean;
  level: number;
  hp: number;
  quests: number;
  timestamp: number;
  version: number;
}

export interface SaveSlotItem {
  id: string;
  count: number;
  /** Per-drop stat multiplier; absent means 1. */
  roll?: number;
}

export interface SaveQuest {
  id: string;
  progress: number[];
}

export interface SaveDataV3 {
  version: 3;
  /** Player-chosen label for the slot. */
  name?: string;
  /** 128x72 JPEG of the view when the slot was written. */
  thumb?: string;
  timestamp: number;
  player: {
    pos: [number, number, number];
    hp: number;
    stamina: number;
    level: number;
    xp: number;
    inventory: SaveSlotItem[];
    equipped: string | null;
    armor?: string | null;
    trinket?: string | null;
    gold?: number;
  };
  quests: {
    active: SaveQuest[];
    completed: string[];
    tracked?: string | null;
    journal?: Array<{ id: string; at: number }>;
    reputation?: Array<[string, number]>;
  };
  skills?: { points: number; unlocked: string[] };
  recipes?: string[];
  /** One-shot tutorial hints the player has already seen. */
  hints?: string[];
  /** Village stash contents. */
  stash?: Array<{ id: string; count: number; roll?: number }>;
  world: {
    /** Which layout the run is on. Absent in saves written before seeding. */
    seed?: string;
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
    palette?: string;
    reducedMotion?: boolean;
  /** Screen-shake strength, 0..1. Absent in older saves means full strength. */
  shake?: number;
    language?: string;
    fov?: number;
    brightness?: number;
    hudScale?: number;
  };
}

/** v2 stored active quests as bare ids — progress was lost on reload. */
interface SaveDataV2 {
  version: 2;
  timestamp: number;
  player: SaveDataV3['player'];
  quests: { active: string[]; completed: string[] };
  world: SaveDataV3['world'];
  settings: SaveDataV3['settings'];
}

/** The very first build: no stamina, no world block, no settings. */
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
    armor?: string | null;
    trinket?: string | null;
    gold?: number;
  };
  quests: { active: string[]; completed: string[] };
  timeOfDay: number;
}

export type Palette = 'default' | 'deuteranopia' | 'protanopia';

export interface SettingsSnapshot {
  palette: Palette;
  reducedMotion: boolean;
  shake: number;
  language: string;
  fov: number;
  brightness: number;
  hudScale: number;
  volume: number;
  sensitivity: number;
  invertY: boolean;
  quality: 'low' | 'medium' | 'high';
  bindings: Record<string, string[]>;
}

export const DEFAULT_SETTINGS: SettingsSnapshot = {
  palette: 'default',
  reducedMotion: false,
  shake: 1,
  language: 'en',
  fov: 72,
  brightness: 1,
  hudScale: 1,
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

/** Accepts both shapes: v3 objects `{id, progress}` and v2 bare id strings. */
function asQuestArray(v: unknown): SaveQuest[] {
  if (!Array.isArray(v)) return [];
  const out: SaveQuest[] = [];
  for (const entry of v) {
    if (typeof entry === 'string') {
      out.push({ id: entry, progress: [] });
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.id !== 'string') continue;
    const progress = Array.isArray(rec.progress)
      ? rec.progress.map((n) => (isFiniteNumber(n) ? Math.max(0, Math.floor(n)) : 0))
      : [];
    out.push({ id: rec.id, progress });
  }
  return out;
}

function asSkills(v: unknown): { points: number; unlocked: string[] } | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const rec = v as Record<string, unknown>;
  return {
    points: isFiniteNumber(rec.points) ? Math.max(0, Math.floor(rec.points)) : 0,
    unlocked: asStringArray(rec.unlocked),
  };
}

function asSettings(v: unknown): SaveDataV3['settings'] {
  const rec = (v ?? {}) as Record<string, unknown>;
  const quality = rec.quality;
  const qualityOk: 'low' | 'medium' | 'high' =
    quality === 'low' || quality === 'high' || quality === 'medium' ? quality : 'medium';

  const bindings: Record<string, string[]> = {};
  if (rec.bindings && typeof rec.bindings === 'object') {
    for (const [k, val] of Object.entries(rec.bindings as Record<string, unknown>)) {
      if (Array.isArray(val)) bindings[k] = asStringArray(val);
    }
  }

  return {
    volume: isFiniteNumber(rec.volume) ? rec.volume : DEFAULT_SETTINGS.volume,
    sensitivity: isFiniteNumber(rec.sensitivity) ? rec.sensitivity : DEFAULT_SETTINGS.sensitivity,
    invertY: rec.invertY === true,
    quality: qualityOk,
    bindings,
  };
}

function asWorld(v: unknown): SaveDataV3['world'] {
  const rec = (v ?? {}) as Record<string, unknown>;
  return {
    // Additive: a save written before seeding has no seed, and must still load.
    ...(typeof rec.seed === 'string' ? { seed: rec.seed } : {}),
    timeOfDay: isFiniteNumber(rec.timeOfDay) ? rec.timeOfDay : 0.3,
    enemiesKilled: asStringArray(rec.enemiesKilled),
    herbsCollected: asStringArray(rec.herbsCollected),
  };
}

export class SaveSystem {
  /** Set when load() found data it could not read — the UI surfaces this once. */
  static lastLoadFailed = false;

  static hasSave(): boolean {
    return this.latestSlot() !== null;
  }

  static hasSlot(slot: number): boolean {
    try {
      return localStorage.getItem(slotKey(slot)) !== null;
    } catch {
      return false;
    }
  }

  /** Newest slot with data, or null when every slot is empty. */
  static latestSlot(): number | null {
    let best: number | null = null;
    let bestTime = -1;
    for (let slot = 1; slot <= SAVE_SLOTS; slot++) {
      const summary = this.summary(slot);
      if (!summary || summary.empty) continue;
      if (summary.timestamp > bestTime) {
        bestTime = summary.timestamp;
        best = slot;
      }
    }
    return best;
  }

  /** Cheap header read for the slot picker — never throws. */
  /** Pretty JSON for the player to keep or move between devices. */
  static exportSlot(slot: number): string | null {
    const data = SaveSystem.readSlot(slot);
    if (!data) return null;
    return JSON.stringify({ ...data, exportedAt: new Date().toISOString() }, null, 2);
  }

  /**
   * Writes an exported blob into a slot. Runs it through migrate(), so a v1 or
   * v2 file from an older build still lands as a valid v3 save.
   */
  static importToSlot(slot: number, json: string): boolean {
    let raw: unknown;
    try {
      raw = JSON.parse(json);
    } catch {
      return false;
    }
    const migrated = SaveSystem.migrate(raw);
    if (!migrated) return false;
    return SaveSystem.writeSlot(slot, migrated);
  }

  /** Renames a slot in place; a no-op when the slot is empty. */
  static renameSlot(slot: number, name: string): boolean {
    const data = SaveSystem.readSlot(slot);
    if (!data) return false;
    data.name = name.slice(0, 24);
    return SaveSystem.writeSlot(slot, data);
  }

  static summary(slot: number): SlotSummary {
    const empty: SlotSummary = {
      slot,
      empty: true,
      level: 0,
      hp: 0,
      quests: 0,
      timestamp: 0,
      version: 0,
      name: '',
      thumb: '',
    };
    try {
      const raw = localStorage.getItem(slotKey(slot));
      if (!raw) return empty;
      const rec = JSON.parse(raw) as Record<string, unknown>;
      const player = (rec.player ?? {}) as Record<string, unknown>;
      const quests = (rec.quests ?? {}) as Record<string, unknown>;
      const active = Array.isArray(quests.active) ? quests.active.length : 0;
      return {
        slot,
        empty: false,
        level: isFiniteNumber(player.level) ? player.level : 1,
        hp: isFiniteNumber(player.hp) ? player.hp : 0,
        quests: active,
        timestamp: isFiniteNumber(rec.timestamp) ? rec.timestamp : 0,
        version: isFiniteNumber(rec.version) ? rec.version : 1,
        name: typeof rec.name === 'string' ? rec.name : '',
        thumb: typeof rec.thumb === 'string' && rec.thumb.startsWith('data:image/') ? rec.thumb : '',
      };
    } catch {
      return empty;
    }
  }

  /** The key a slot's previous good value is kept under. */
  private static backupKey(slot: number): string {
    return `${slotKey(slot)}.bak`;
  }

  static writeSlot(slot: number, data: SaveDataV3): boolean {
    try {
      const key = slotKey(slot);
      const payload: SaveDataV3 = { ...data, version: SAVE_VERSION, timestamp: Date.now() };
      const serialised = JSON.stringify(payload);
      // Keep the previous good value before overwriting. A write that dies
      // halfway (quota, a tab closed mid-serialise) then costs one save, not the
      // run, because readSlot falls back to this copy.
      const existing = localStorage.getItem(key);
      if (existing && existing !== serialised) {
        try {
          localStorage.setItem(this.backupKey(slot), existing);
        } catch {
          // Out of room for a backup is not a reason to fail the save itself.
        }
      }
      localStorage.setItem(key, serialised);
      return true;
    } catch (err) {
      console.warn('[SaveSystem] write failed (storage full or blocked)', err);
      return false;
    }
  }

  static clearSlot(slot: number): void {
    try {
      localStorage.removeItem(slotKey(slot));
    } catch {
      /* storage blocked */
    }
  }

  /** Reads a slot's backup, or null when there is none or it is also unreadable. */
  private static readBackup(slot: number): SaveDataV3 | null {
    try {
      const raw = localStorage.getItem(this.backupKey(slot));
      if (!raw) return null;
      const migrated = this.migrate(JSON.parse(raw));
      return migrated ?? null;
    } catch {
      return null;
    }
  }

  /** Legacy entry point: writes slot 1. */
  static write(data: SaveDataV3): boolean {
    return this.writeSlot(1, data);
  }

  /** Legacy entry point: reads the newest slot. */
  static read(): SaveDataV3 | null {
    const slot = this.latestSlot();
    return slot === null ? null : this.readSlot(slot);
  }

  static readSlot(slot: number): SaveDataV3 | null {
    this.lastLoadFailed = false;
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(slotKey(slot));
    } catch {
      this.lastLoadFailed = true;
      return null;
    }
    if (!raw) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // A corrupt slot is not the end of the run: the previous good copy is one
      // key away, and losing one save beats losing the character.
      const backup = this.readBackup(slot);
      if (backup) {
        console.warn('[SaveSystem] slot is corrupt — restored the previous save');
        return backup;
      }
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
   * Brings any older save up to the current schema. Returns null when the blob is
   * too broken to salvage, so callers can fall back to a fresh game.
   */
  static migrate(raw: unknown): SaveDataV3 | null {
    if (!raw || typeof raw !== 'object') return null;
    const rec = raw as Record<string, unknown>;
    const version = isFiniteNumber(rec.version) ? rec.version : 1;

    if (version >= SAVE_VERSION) return this.coerceV3(rec);
    if (version === 2) return this.v2ToV3(rec as unknown as SaveDataV2);
    if (version === 1) return this.v2ToV3(this.v1ToV2(rec as unknown as SaveDataV1));

    console.warn(`[SaveSystem] unknown save version ${String(version)}`);
    return null;
  }

  private static v1ToV2(old: Partial<SaveDataV1>): SaveDataV2 {
    const player = (old.player ?? {}) as Partial<SaveDataV1['player']>;
    const quests = (old.quests ?? {}) as Partial<SaveDataV1['quests']>;
    // v1 had no stamina / world block / settings; synthesise sane defaults.
    return {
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
        gold: isFiniteNumber(player.gold) ? Math.max(0, Math.round(player.gold)) : 0,
      },
      quests: {
        active: asStringArray(quests.active),
        completed: asStringArray(quests.completed),
      },
      world: {
        seed: typeof (old as Record<string, unknown>).world === 'object'
          ? (((old as Record<string, unknown>).world as Record<string, unknown>).seed as string | undefined)
          : undefined,
        timeOfDay: isFiniteNumber(old.timeOfDay) ? old.timeOfDay : 0.3,
        enemiesKilled: [],
        herbsCollected: [],
      },
      settings: { ...DEFAULT_SETTINGS, bindings: {} },
    };
  }

  private static v2ToV3(old: SaveDataV2): SaveDataV3 {
    const player = (old.player ?? {}) as Partial<SaveDataV3['player']>;
    const quests = (old.quests ?? {}) as Record<string, unknown>;
    return {
      version: 3,
      timestamp: isFiniteNumber(old.timestamp) ? old.timestamp : Date.now(),
      player: {
        pos: asVec3(player.pos),
        hp: isFiniteNumber(player.hp) ? player.hp : 100,
        stamina: isFiniteNumber(player.stamina) ? player.stamina : 100,
        level: isFiniteNumber(player.level) ? Math.max(1, Math.floor(player.level)) : 1,
        xp: isFiniteNumber(player.xp) ? Math.max(0, player.xp) : 0,
        inventory: asSlotArray(player.inventory),
        equipped: typeof player.equipped === 'string' ? player.equipped : null,
        gold: isFiniteNumber(player.gold) ? Math.max(0, Math.round(player.gold)) : 0,
        armor: typeof player.armor === 'string' ? player.armor : null,
        trinket: typeof player.trinket === 'string' ? player.trinket : null,
      },
      // v2 active quests were bare ids, so their counters start at zero again.
      quests: {
        active: asQuestArray(quests.active),
        completed: asStringArray(quests.completed),
        tracked: null,
      },
      skills: asSkills((old as { skills?: unknown }).skills),
      world: asWorld(old.world),
      settings: asSettings(old.settings),
    };
  }

  /** Validates an already-v3 blob field by field so a partial write cannot crash the game. */
  private static coerceV3(rec: Record<string, unknown>): SaveDataV3 | null {
    if (!rec.player || typeof rec.player !== 'object') return null;
    const player = rec.player as Record<string, unknown>;
    const quests = (rec.quests ?? {}) as Record<string, unknown>;

    return {
      version: 3,
      timestamp: isFiniteNumber(rec.timestamp) ? rec.timestamp : Date.now(),
      player: {
        pos: asVec3(player.pos),
        hp: isFiniteNumber(player.hp) ? player.hp : 100,
        stamina: isFiniteNumber(player.stamina) ? player.stamina : 100,
        level: isFiniteNumber(player.level) ? Math.max(1, Math.floor(player.level)) : 1,
        xp: isFiniteNumber(player.xp) ? Math.max(0, player.xp) : 0,
        inventory: asSlotArray(player.inventory),
        equipped: typeof player.equipped === 'string' ? player.equipped : null,
        gold: isFiniteNumber(player.gold) ? Math.max(0, Math.round(player.gold)) : 0,
        armor: typeof player.armor === 'string' ? player.armor : null,
        trinket: typeof player.trinket === 'string' ? player.trinket : null,
      },
      quests: {
        active: asQuestArray(quests.active),
        completed: asStringArray(quests.completed),
        tracked: typeof quests.tracked === 'string' ? quests.tracked : null,
        reputation: Array.isArray(quests.reputation)
          ? (quests.reputation as Array<[string, number]>).filter(
              (entry) => typeof entry?.[0] === 'string' && isFiniteNumber(entry?.[1]),
            )
          : [],
        journal: Array.isArray(quests.journal)
          ? (quests.journal as Array<Record<string, unknown>>)
              .filter((entry) => typeof entry?.id === 'string' && isFiniteNumber(entry?.at))
              .map((entry) => ({ id: entry.id as string, at: entry.at as number }))
          : [],
      },
      skills: asSkills(rec.skills),
      recipes: asStringArray(rec.recipes),
      hints: asStringArray(rec.hints),
      stash: Array.isArray(rec.stash)
        ? (rec.stash as Array<Record<string, unknown>>)
            .filter((entry) => typeof entry?.id === 'string' && isFiniteNumber(entry?.count))
            .map((entry) => ({
              id: entry.id as string,
              count: Math.max(1, Math.round(entry.count as number)),
              ...(isFiniteNumber(entry.roll) ? { roll: entry.roll } : {}),
            }))
        : [],
      world: asWorld(rec.world),
      settings: asSettings(rec.settings),
    };
  }
}
