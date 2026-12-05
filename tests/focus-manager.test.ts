// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FocusManager } from '../game/src/ui/FocusManager';

/**
 * A screen that opens must put focus inside itself.
 *
 * Without this, a d-pad or keyboard player opens the bag and the arrow keys do
 * nothing — the browser leaves focus on the body. The manager watches the panels
 * rather than being called by each one, so a panel added later cannot forget.
 */

function buildDom(): void {
  document.body.innerHTML = `
    <div id="menu" class="hidden">
      <button id="btn-new">New game</button>
      <button id="btn-continue">Continue</button>
      <button id="btn-settings">Settings</button>
    </div>
    <div id="inventory" class="modal hidden">
      <button id="inv-close">Close</button>
      <button id="inv-sort">Sort</button>
    </div>
  `;
}

/** Lets the MutationObserver and the focus frame run. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('focus manager', () => {
  let manager: FocusManager;

  beforeEach(() => {
    buildDom();
    manager = new FocusManager();
    manager.start();
  });

  // Each manager attaches a document listener; leaking one double-handles keys.
  afterEach(() => {
    manager.stop();
  });

  it('focuses the first control when a panel opens', async () => {
    document.getElementById('menu')!.classList.remove('hidden');
    await settle();
    expect(document.activeElement?.id).toBe('btn-new');
  });

  it('moves focus with the arrow keys', async () => {
    document.getElementById('menu')!.classList.remove('hidden');
    await settle();
    expect(document.activeElement?.id).toBe('btn-new');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement?.id).toBe('btn-continue');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(document.activeElement?.id).toBe('btn-new');
  });

  it('wraps around at both ends', async () => {
    document.getElementById('menu')!.classList.remove('hidden');
    await settle();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    // Up from the first item lands on the last.
    expect(document.activeElement?.id).toBe('btn-settings');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement?.id).toBe('btn-new');
  });

  it('returns focus to where it came from when the panel closes', async () => {
    const outside = document.createElement('button');
    outside.id = 'outside';
    document.body.appendChild(outside);
    outside.focus();
    expect(document.activeElement?.id).toBe('outside');

    const inventory = document.getElementById('inventory')!;
    inventory.classList.remove('hidden');
    await settle();
    expect(inventory.contains(document.activeElement)).toBe(true);

    inventory.classList.add('hidden');
    await settle();
    expect(document.activeElement?.id).toBe('outside');
  });

  it('gives the keys to the topmost panel only', async () => {
    document.getElementById('menu')!.classList.remove('hidden');
    await settle();
    const inventory = document.getElementById('inventory')!;
    inventory.classList.remove('hidden');
    await settle();
    // Focus is in the bag now; arrows must move inside the bag, not the menu.
    expect(inventory.contains(document.activeElement)).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement?.id).toBe('inv-sort');
  });

  it('leaves a text field alone so typing works', async () => {
    const panel = document.getElementById('inventory')!;
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'name-field';
    panel.appendChild(input);
    panel.classList.remove('hidden');
    await settle();
    input.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    // Still in the text field: its caret needed that arrow.
    expect(document.activeElement?.id).toBe('name-field');
  });
});
