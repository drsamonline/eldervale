// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DEFAULT_BINDINGS, GAMEPAD_ACTIONS, GAMEPAD_HELD } from '../game/src/core/InputManager';

/**
 * The binding audit the input-systems reference asks for, as a test.
 *
 * Three things it catches that a player would otherwise discover the hard way:
 * an action with no gamepad button (unplayable on a pad), two actions on one key
 * (one of them silently dead), and a movement key bound to two directions.
 */

type Bindings = Record<string, string[]>;

const bindings = DEFAULT_BINDINGS as unknown as Bindings;

/** Actions that are deliberately keyboard-only. */
const KEYBOARD_ONLY = new Set([
  'save',
  'stats',
  'frameLog',
  'hidePlayer',
  'screenshot',
  'photo',
  'inventory',
  'questlog',
  'skills',
  'uiUp',
  'uiDown',
  'choice1',
  'choice2',
  'choice3',
  'choice4',
]);

/**
 * Movement is driven by the left stick's axes, not by buttons, so it needs no
 * pad entry. Listing it here rather than weakening the rule keeps the audit
 * honest for everything else.
 */
const STICK_DRIVEN = new Set(['forward', 'back', 'left', 'right']);

/** Driven by an analog trigger rather than a button, so it has no pad entry. */
const ANALOG_DRIVEN = new Set(['sprint']);

/**
 * Keys that legitimately do two jobs. The arrows move the player and move the
 * cursor in menus; they are never live at the same time because a menu pauses
 * the game. Pairs are stored sorted, so the lookup normalises.
 */
const SHARED_OK = new Set(['forward|uiUp', 'back|uiDown', 'left|uiLeft', 'right|uiRight']);

describe('bindings', () => {
  it('binds every gameplay action to a key', () => {
    const empty = Object.entries(bindings)
      .filter(([, keys]) => keys.length === 0)
      .map(([action]) => action);
    expect(empty).toEqual([]);
  });

  it('gives every gameplay action a gamepad button', () => {
    const padActions = new Set<string>([
      ...Object.values(GAMEPAD_ACTIONS),
      ...Object.values(GAMEPAD_HELD),
    ]);
    const missing = Object.keys(bindings)
      .filter((action) => !KEYBOARD_ONLY.has(action))
      .filter((action) => !STICK_DRIVEN.has(action))
      .filter((action) => !ANALOG_DRIVEN.has(action))
      .filter((action) => !padActions.has(action));
    expect(missing).toEqual([]);
  });

  it('never binds one key to two live actions', () => {
    const seen = new Map<string, string>();
    const conflicts: string[] = [];
    for (const [action, keys] of Object.entries(bindings)) {
      for (const key of keys) {
        const other = seen.get(key);
        if (other && other !== action) {
          const pair = [other, action].sort().join('|');
          if (!SHARED_OK.has(pair)) {
            conflicts.push(`${key}: ${other} and ${action}`);
          }
        }
        seen.set(key, action);
      }
    }
    expect(conflicts).toEqual([]);
  });

  it('never binds one pad button to two actions', () => {
    const seen = new Map<number, string>();
    const conflicts: string[] = [];
    const merged: Array<[number, string]> = [
      ...Object.entries(GAMEPAD_ACTIONS).map(([b, a]) => [Number(b), a] as [number, string]),
      ...Object.entries(GAMEPAD_HELD).map(([b, a]) => [Number(b), a] as [number, string]),
    ];
    for (const [button, action] of merged) {
      const other = seen.get(button);
      if (other && other !== action) conflicts.push(`button ${button}: ${other} and ${action}`);
      seen.set(button, action);
    }
    expect(conflicts).toEqual([]);
  });

  it('keeps a way back to the pause menu', () => {
    // If pause can be unbound, a player can strand themselves in a menu.
    expect(bindings.pause?.length ?? 0).toBeGreaterThan(0);
  });
});
