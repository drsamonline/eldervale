/**
 * Typed publish/subscribe bus.
 *
 * Every gameplay system talks through this instead of holding references to each
 * other. QuestSystem, for example, never imports Enemy — it only listens for
 * "enemy:killed". Handlers are stored per event key so dispatch is O(listeners).
 */

export interface GameEventMap {
  'enemy:killed': { id: string; type: string; xp: number };
  'enemy:spawned': { id: string; type: string };
  'item:collected': { id: string; count: number };
  'item:used': { id: string };
  'npc:talked': { id: string };
  'quest:accepted': { id: string; title: string };
  'quest:updated': { id: string };
  'quest:completed': { id: string; title: string };
  'inventory:changed': {
    slots: Array<{ id: string; count: number }>;
    equipped: string | null;
    armor: string | null;
    trinket: string | null;
  };
  'player:damaged': { amount: number; hp: number; maxHp: number };
  /** Verbs the tutorial hints listen for. */
  'player:attacked': { heavy: boolean };
  'enemy:bark': { id: string; type: string; text: string };
  'enemy:alerted': { id: string; type: string; x: number; z: number };
  'quest:failed': { id: string; title: string };
  'reputation:changed': { faction: string; value: number };
  'player:blocked': { parried: boolean };
  'player:riposte': Record<string, never>;
  'player:locked': Record<string, never>;
  'player:dodged': Record<string, never>;
  'player:exhausted': Record<string, never>;
  'dialogue:closed': Record<string, never>;
  'player:healed': { amount: number };
  'player:died': { reason: string };
  'player:stats': {
    hp: number;
    maxHp: number;
    stamina: number;
    maxStamina: number;
    xp: number;
    xpNext: number;
    level: number;
  };
  'xp:gained': { amount: number; total: number };
  'level:up': { level: number };
  'skills:changed': { points: number };
  'toast': { text: string; kind: 'info' | 'good' | 'bad' };
  'settings:changed': { volume: number };
  'game:paused': { paused: boolean };
  'game:saved': { at: number };
  'world:time': { timeOfDay: number };
}

export type EventKey = keyof GameEventMap;
type Handler<K extends EventKey> = (payload: GameEventMap[K]) => void;

interface Subscription {
  fn: (payload: unknown) => void;
  once: boolean;
}

export class EventBus {
  private readonly map = new Map<EventKey, Subscription[]>();

  on<K extends EventKey>(key: K, fn: Handler<K>): () => void {
    return this.add(key, fn as (payload: unknown) => void, false);
  }

  once<K extends EventKey>(key: K, fn: Handler<K>): () => void {
    return this.add(key, fn as (payload: unknown) => void, true);
  }

  private add(key: EventKey, fn: (payload: unknown) => void, once: boolean): () => void {
    let list = this.map.get(key);
    if (!list) {
      list = [];
      this.map.set(key, list);
    }
    const sub: Subscription = { fn, once };
    list.push(sub);
    return () => this.off(key, fn);
  }

  off<K extends EventKey>(key: K, fn: Handler<K>): void {
    const list = this.map.get(key);
    if (!list) return;
    const i = list.findIndex((s) => s.fn === (fn as unknown));
    if (i >= 0) list.splice(i, 1);
  }

  emit<K extends EventKey>(key: K, payload: GameEventMap[K]): void {
    const list = this.map.get(key);
    if (!list || list.length === 0) return;
    // Copy so a handler that unsubscribes mid-dispatch cannot skip its neighbour.
    const snapshot = list.slice();
    for (const sub of snapshot) {
      try {
        sub.fn(payload);
      } catch (err) {
        console.error(`[EventBus] handler for "${key}" threw`, err);
      }
      if (sub.once) {
        const idx = list.indexOf(sub);
        if (idx >= 0) list.splice(idx, 1);
      }
    }
  }

  clear(): void {
    this.map.clear();
  }
}

export const bus = new EventBus();
