// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { InputManager } from '../game/src/core/InputManager';

/**
 * The keyboard camera, checked where it lives: the key-to-action surface.
 *
 * The four cam keys must behave like any other binding — press, hold, release,
 * rebind — and must never leak into movement. The direction the yaw and pitch
 * actually turn is Player maths driven by the E2E smoke; what this file pins
 * down is that the input layer reports the right actions for J / L / U / O.
 */

const CAMERA_KEYS: Array<{ action: 'camLeft' | 'camRight' | 'camUp' | 'camDown'; code: string }> = [
  { action: 'camLeft', code: 'KeyJ' },
  { action: 'camRight', code: 'KeyL' },
  { action: 'camUp', code: 'KeyU' },
  { action: 'camDown', code: 'KeyO' },
];

let input: InputManager | null = null;

function make(): InputManager {
  input = new InputManager(document.createElement('canvas'));
  return input;
}

function key(type: 'keydown' | 'keyup', code: string): void {
  window.dispatchEvent(new KeyboardEvent(type, { code }));
}

afterEach(() => {
  input?.dispose();
  input = null;
});

describe('keyboard camera keys', () => {
  it.each(CAMERA_KEYS)('binds $code to $action and nothing else', ({ action, code }) => {
    const mgr = make();
    key('keydown', code);
    expect(mgr.isDown(action)).toBe(true);
    expect(mgr.wasPressed(action)).toBe(true);
    for (const other of CAMERA_KEYS) {
      if (other.action !== action) expect(mgr.isDown(other.action)).toBe(false);
    }
    key('keyup', code);
    expect(mgr.isDown(action)).toBe(false);
  });

  it.each(CAMERA_KEYS)('never moves the player: $code is not a movement key', ({ code }) => {
    const mgr = make();
    key('keydown', code);
    expect(mgr.isDown('forward')).toBe(false);
    expect(mgr.isDown('back')).toBe(false);
    expect(mgr.isDown('left')).toBe(false);
    expect(mgr.isDown('right')).toBe(false);
    expect(mgr.moveAxis.x).toBe(0);
    expect(mgr.moveAxis.y).toBe(0);
  });

  it('holds the key down until keyup, and blur drops it', () => {
    const mgr = make();
    key('keydown', 'KeyU');
    // A second keydown (OS auto-repeat) must not double-report a press.
    key('keydown', 'KeyU');
    expect(mgr.wasPressed('camUp')).toBe(true);
    window.dispatchEvent(new window.Event('blur'));
    expect(mgr.isDown('camUp')).toBe(false);
  });

  it('rebinds through the settings flow and resets to the shipped default', () => {
    const mgr = make();
    let captured = '';
    mgr.listenForRebind('camLeft', (code) => {
      captured = code;
    });
    key('keydown', 'KeyN');
    expect(captured).toBe('KeyN');
    // The capture itself must not press the action; the next press must.
    expect(mgr.isDown('camLeft')).toBe(false);
    key('keydown', 'KeyN');
    expect(mgr.isDown('camLeft')).toBe(true);
    // The old primary is gone: J no longer rotates the camera.
    key('keyup', 'KeyN');
    key('keydown', 'KeyJ');
    expect(mgr.isDown('camLeft')).toBe(false);

    mgr.resetBindings();
    key('keyup', 'KeyJ');
    key('keydown', 'KeyJ');
    expect(mgr.isDown('camLeft')).toBe(true);
  });

  it('restores a saved binding through the constructor', () => {
    input = new InputManager(document.createElement('canvas'), { camDown: ['Digit3'] });
    key('keydown', 'Digit3');
    expect(input.isDown('camDown')).toBe(true);
    key('keyup', 'Digit3');
    key('keydown', 'KeyO');
    expect(input.isDown('camDown')).toBe(false);
  });
});
