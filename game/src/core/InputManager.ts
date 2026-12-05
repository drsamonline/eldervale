/**
 * Keyboard / mouse / gamepad / touch input with a rebindable action map.
 *
 * Gameplay code never reads raw keys — it asks isDown('sprint') etc. Mouse look
 * accumulates deltas that the player controller drains once per frame, so a slow
 * frame cannot lose motion.
 */

import { applyStickDeadzone, type StickOptions } from './stick';

export type ActionName =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'sprint'
  | 'jump'
  | 'attack'
  | 'heavy'
  | 'block'
  | 'dodge'
  | 'interact'
  | 'inventory'
  | 'questlog'
  | 'skills'
  | 'photo'
  | 'pause'
  | 'save'
  | 'stats'
  | 'frameLog'
  | 'hidePlayer'
  | 'screenshot'
  | 'lockOn'
  | 'uiUp'
  | 'uiDown'
  | 'choice1'
  | 'choice2'
  | 'choice3'
  | 'choice4';

export type Bindings = Record<ActionName, string[]>;

export const DEFAULT_BINDINGS: Bindings = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  jump: ['Space'],
  attack: ['Mouse0'],
  heavy: ['KeyQ'],
  block: ['Mouse2'],
  dodge: ['ControlLeft', 'KeyC'],
  interact: ['KeyE', 'Enter'],
  inventory: ['KeyI'],
  questlog: ['Tab'],
  skills: ['KeyK'],
  photo: ['KeyP'],
  pause: ['Escape'],
  save: ['F5'],
  stats: ['F3'],
  frameLog: ['F2'],
  hidePlayer: ['KeyH'],
  screenshot: ['F9'],
  lockOn: ['KeyR'],
  // Menu / dialogue navigation. Not exposed in the rebind list.
  uiUp: ['ArrowUp'],
  uiDown: ['ArrowDown'],
  choice1: ['Digit1'],
  choice2: ['Digit2'],
  choice3: ['Digit3'],
  choice4: ['Digit4'],
};

export const GAMEPAD_ACTIONS: Record<number, ActionName> = {
  0: 'jump',
  2: 'attack',
  1: 'heavy',
  3: 'interact',
  9: 'pause',
};

/** Held buttons (not edge-triggered): right trigger blocks. */
export const GAMEPAD_HELD: Record<number, ActionName> = {
  7: 'block',
};

/** Dodge on the left bumper. */
GAMEPAD_ACTIONS[4] = 'dodge';
/** Lock-on on the right bumper: it was keyboard-only, which left pad players
 *  unable to use one of the five combat verbs. */
GAMEPAD_ACTIONS[5] = 'lockOn';

export class InputManager {
  readonly moveAxis = { x: 0, y: 0 };
  /** Movement axis before the dialogue freeze — the photo camera reads this. */
  readonly rawAxis = { x: 0, y: 0 };
  pointerLocked = false;
  /** Set while a dialogue owns the screen: the player stops reading movement. */
  frozen = false;

  private readonly canvas: HTMLCanvasElement;
  private bindings: Bindings;
  /** Pad button index -> action. Defaults match the standard mapping. */
  private padBindings: Record<number, ActionName> = {
    0: 'jump',
    1: 'dodge',
    2: 'interact',
    3: 'block',
    4: 'lockOn',
    5: 'attack',
    7: 'heavy',
  };
  private readonly down = new Set<ActionName>();
  private readonly pressed = new Set<ActionName>();
  private readonly mouseLook = { x: 0, y: 0 };
  private zoomAccum = 0;
  private sensitivity = 1;
  private invertY = false;

  private readonly touchAxis = { x: 0, y: 0 };
  private readonly touchDown = new Set<ActionName>();
  private readonly gamepadDown = new Set<ActionName>();
  private listeningAction: ActionName | null = null;
  private listeningCb: ((code: string) => void) | null = null;

  private readonly onKeyDown = (e: KeyboardEvent): void => this.handleKeyDown(e);
  private readonly onKeyUp = (e: KeyboardEvent): void => this.handleKeyUp(e);
  private readonly onMouseDown = (e: MouseEvent): void => this.handleMouseDown(e);
  private readonly onMouseUp = (e: MouseEvent): void => this.handleMouseUp(e);
  private readonly onMouseMove = (e: MouseEvent): void => this.handleMouseMove(e);
  private readonly onWheel = (e: WheelEvent): void => {
    this.zoomAccum += Math.sign(e.deltaY);
  };
  private readonly onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.canvas;
    if (!this.pointerLocked) {
      this.down.clear();
      this.pressed.clear();
    }
  };
  private readonly onBlur = (): void => {
    this.down.clear();
    this.pressed.clear();
    this.moveAxis.x = 0;
    this.moveAxis.y = 0;
  };

  constructor(canvas: HTMLCanvasElement, bindings?: Partial<Bindings>) {
    this.canvas = canvas;
    this.bindings = { ...DEFAULT_BINDINGS };
    if (bindings) this.applyBindings(bindings);

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    this.canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: true });
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    window.addEventListener('blur', this.onBlur);
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ---------------------------------------------------------------- bindings
  /**
   * Which glyph set the UI should show. Pads report their id, so an Xbox pad and
   * a DualSense can be told apart; keyboard wins when no pad is connected.
   */
  glyphSet(): 'keyboard' | 'xbox' | 'playstation' {
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const id = pad.id.toLowerCase();
      if (id.includes('dualsense') || id.includes('dualshock') || id.includes('playstation') || id.includes('054c')) {
        return 'playstation';
      }
      return 'xbox';
    }
    return 'keyboard';
  }

  /** Reassigns one pad button; the previous owner of that action is cleared. */
  setPadBinding(action: ActionName, button: number): void {
    for (const [index, bound] of Object.entries(this.padBindings)) {
      if (bound === action) delete this.padBindings[Number(index)];
    }
    this.padBindings[button] = action;
  }

  /** Current pad map, for the settings panel. */
  getPadBindings(): Record<number, ActionName> {
    return { ...this.padBindings };
  }

  applyPadBindings(map: Record<number, string>): void {
    const next: Record<number, ActionName> = {};
    for (const [index, action] of Object.entries(map)) {
      if (typeof action === 'string') next[Number(index)] = action as ActionName;
    }
    if (Object.keys(next).length > 0) this.padBindings = next;
  }

  resetPadBindings(): void {
    this.padBindings = { 0: 'jump', 1: 'dodge', 2: 'interact', 3: 'block', 4: 'lockOn', 5: 'attack', 7: 'heavy' };
  }

  /** Drops every custom binding and returns to the shipped defaults. */
  resetBindings(): void {
    this.bindings = { ...DEFAULT_BINDINGS };
  }

  applyBindings(partial: Partial<Bindings>): void {
    for (const key of Object.keys(partial) as ActionName[]) {
      const value = partial[key];
      if (Array.isArray(value) && value.length > 0) this.bindings[key] = [...value];
    }
  }

  getBindings(): Bindings {
    return JSON.parse(JSON.stringify(this.bindings)) as Bindings;
  }

  /** Human-readable label for the first key bound to an action, for the UI. */
  label(action: ActionName): string {
    const codes = this.bindings[action];
    if (!codes || codes.length === 0) return '—';
    return codes.map(prettyKey).join(' / ');
  }

  /** Swaps the UI into "press a key" mode. The next keydown is bound instead of acted on. */
  listenForRebind(action: ActionName, cb: (code: string) => void): void {
    this.listeningAction = action;
    this.listeningCb = cb;
  }

  cancelRebind(): void {
    this.listeningAction = null;
    this.listeningCb = null;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (this.listeningAction) {
      e.preventDefault();
      const action = this.listeningAction;
      const cb = this.listeningCb;
      this.listeningAction = null;
      this.listeningCb = null;
      // Replace the primary binding, keep any secondary.
      const existing = this.bindings[action];
      this.bindings[action] = [e.code, ...existing.slice(1)];
      if (cb) cb(e.code);
      return;
    }

    // Tab and F-keys would otherwise move focus / open devtools helpers.
    if (['Tab', 'F2', 'F3', 'F5', 'F9'].includes(e.code)) e.preventDefault();

    for (const action of this.actionsFor(e.code)) {
      if (!this.down.has(action)) this.pressed.add(action);
      this.down.add(action);
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    for (const action of this.actionsFor(e.code)) this.down.delete(action);
  }

  private actionsFor(code: string): ActionName[] {
    const out: ActionName[] = [];
    for (const key of Object.keys(this.bindings) as ActionName[]) {
      if (this.bindings[key].includes(code)) out.push(key);
    }
    return out;
  }

  private handleMouseDown(e: MouseEvent): void {
    const action: ActionName | null =
      e.button === 0 ? 'attack' : e.button === 2 ? 'block' : e.button === 1 ? 'interact' : null;
    if (!action) return;
    if (this.bindings[action].includes(`Mouse${e.button}`) || action === 'interact') {
      if (!this.down.has(action)) this.pressed.add(action);
      this.down.add(action);
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (e.button === 0) this.down.delete('attack');
    if (e.button === 2) this.down.delete('block');
    if (e.button === 1) this.down.delete('interact');
  }

  private handleMouseMove(e: MouseEvent): void {
    if (!this.pointerLocked) return;
    this.mouseLook.x += e.movementX * 0.0022 * this.sensitivity;
    this.mouseLook.y += e.movementY * 0.0022 * this.sensitivity * (this.invertY ? -1 : 1);
  }

  // ---------------------------------------------------------------- pointer
  requestPointerLock(): void {
    if (document.pointerLockElement !== this.canvas) {
      const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => undefined);
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  // ---------------------------------------------------------------- settings
  setSensitivity(v: number): void {
    this.sensitivity = v;
  }

  setInvertY(v: boolean): void {
    this.invertY = v;
  }

  // ---------------------------------------------------------------- touch
  setTouchAxis(x: number, y: number): void {
    this.touchAxis.x = x;
    this.touchAxis.y = y;
  }

  setTouchAction(action: ActionName, on: boolean): void {
    if (on) {
      if (!this.touchDown.has(action)) this.pressed.add(action);
      this.touchDown.add(action);
    } else {
      this.touchDown.delete(action);
    }
  }

  // ---------------------------------------------------------------- polling
  /** Call once per rendered frame, before gameplay steps. */
  update(): void {
    this.pollGamepad();
    let x = 0;
    let y = 0;
    if (this.isDown('forward')) y += 1;
    if (this.isDown('back')) y -= 1;
    if (this.isDown('right')) x += 1;
    if (this.isDown('left')) x -= 1;
    x += this.touchAxis.x + this.padAxisX;
    y += this.touchAxis.y + this.padAxisY;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    this.rawAxis.x = x;
    this.rawAxis.y = y;
    this.moveAxis.x = this.frozen ? 0 : x;
    this.moveAxis.y = this.frozen ? 0 : y;
  }

  /** Deadzone and curve for both sticks; the settings panel writes this. */
  stickOptions: StickOptions = { deadzone: 0.18, curve: 1.2 };
  private padAxisX = 0;
  private padAxisY = 0;

  private pollGamepad(): void {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads && pads[0];
    if (!pad) {
      this.padAxisX = 0;
      this.padAxisY = 0;
      if (this.gamepadDown.size) this.gamepadDown.clear();
      return;
    }
    // Radial deadzone with a rescale and a response curve: a per-axis check
    // clips diagonals and snaps movement to the eight directions.
    const left = applyStickDeadzone(pad.axes[0] ?? 0, pad.axes[1] ?? 0, this.stickOptions);
    this.padAxisX = left.x;
    this.padAxisY = -left.y;

    // Right stick drives the camera at roughly mouse-like speed.
    const right = applyStickDeadzone(pad.axes[2] ?? 0, pad.axes[3] ?? 0, this.stickOptions);
    if (right.x !== 0) this.mouseLook.x += right.x * 0.045 * this.sensitivity;
    if (right.y !== 0) this.mouseLook.y += right.y * 0.045 * this.sensitivity * (this.invertY ? -1 : 1);

    const nowDown = new Set<ActionName>();
    pad.buttons.forEach((btn, index) => {
      // The player's map wins; the shipped table is the fallback.
      const action = this.padBindings[index] ?? GAMEPAD_ACTIONS[index];
      if (action && btn.pressed) nowDown.add(action);
      const held = GAMEPAD_HELD[index];
      if (held && btn.pressed) this.down.add(held);
      else if (held) this.down.delete(held);
    });
    for (const action of nowDown) {
      if (!this.gamepadDown.has(action)) this.pressed.add(action);
    }
    this.gamepadDown.clear();
    for (const action of nowDown) this.gamepadDown.add(action);

    // Sprint on left trigger.
    if ((pad.buttons[6]?.value ?? 0) > 0.4) this.down.add('sprint');
    else this.down.delete('sprint');
  }

  isDown(action: ActionName): boolean {
    return this.down.has(action) || this.touchDown.has(action) || this.gamepadDown.has(action);
  }

  /** True for exactly one fixed step. */
  wasPressed(action: ActionName): boolean {
    return this.pressed.has(action);
  }

  consumeLook(out: { x: number; y: number }): void {
    out.x = this.mouseLook.x;
    out.y = this.mouseLook.y;
    this.mouseLook.x = 0;
    this.mouseLook.y = 0;
  }

  consumeZoom(): number {
    const z = this.zoomAccum;
    this.zoomAccum = 0;
    return z;
  }

  /** Clears edge-triggered state; called by the game loop after each fixed step. */
  endStep(): void {
    this.pressed.clear();
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.removeEventListener('wheel', this.onWheel);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    window.removeEventListener('blur', this.onBlur);
  }
}

function prettyKey(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Mouse')) return ['LMB', 'MMB', 'RMB'][Number(code.slice(5))] ?? code;
  const map: Record<string, string> = {
    Space: 'Space',
    ShiftLeft: 'Shift',
    ShiftRight: 'Shift',
    KeyQ: 'Q',
    KeyC: 'C',
    KeyH: 'H',
    ControlRight: 'Ctrl',
    ControlLeft: 'Ctrl',
    Escape: 'Esc',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Tab: 'Tab',
    Enter: 'Enter',
  };
  return map[code] ?? code;
}
