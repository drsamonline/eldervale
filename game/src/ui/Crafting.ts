import { el, escapeHtml } from './HUD';
import type { EventBus } from '../core/EventBus';
import type { AudioManager } from '../audio/AudioManager';
import type { InventorySystem, Recipe } from '../systems/InventorySystem';

/**
 * Crafting panel, opened from the inventory.
 *
 * Recipes are plain data; the panel only renders availability and asks the
 * inventory to do the swap, so a failed craft can never eat the materials.
 */
export class CraftingUI {
  private readonly root = el('crafting');
  private readonly list = el('crafting-list');
  private readonly closeButton = el<HTMLButtonElement>('crafting-close');

  constructor(
    private readonly inventory: InventorySystem,
    private readonly recipes: Recipe[],
    private readonly bus: EventBus,
    private readonly audio: AudioManager,
    private readonly known: Set<string> = new Set(),
  ) {
    this.closeButton.addEventListener('click', () => this.close());
    this.bus.on('inventory:changed', () => {
      if (this.isOpen) this.render();
    });
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  open(): void {
    this.root.classList.remove('hidden');
    this.render();
  }

  close(): void {
    this.root.classList.add('hidden');
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  private render(): void {
    this.list.innerHTML = '';
    for (const recipe of this.recipes) {
      const row = document.createElement('div');
      row.className = 'recipe';

      const discovered = this.known.has(recipe.id);
      const meta = document.createElement('div');
      meta.className = discovered ? 'meta' : 'meta locked';
      const inputs = recipe.inputs
        .map((input) => {
          const have = this.inventory.countOf(input.id);
          const enough = have >= input.count;
          const label = (this.inventory.getDef(input.id)?.name ?? input.id).toLowerCase();
          return `<span class="${enough ? 'ok' : 'short'}">${have}/${input.count} ${escapeHtml(label)}</span>`;
        })
        .join(' + ');
      const outName = this.inventory.getDef(recipe.output.id)?.name ?? recipe.output.id;
      meta.innerHTML = discovered
        ? `<b>${escapeHtml(recipe.name)}</b>` +
          `<span class="flow">${inputs} → <span class="ok">${recipe.output.count}× ${escapeHtml(outName)}</span></span>` +
          `<small>${escapeHtml(recipe.desc)}</small>`
        : `<b>Undiscovered</b>` +
          `<span class="flow">${inputs} → <span class="short">???</span></span>` +
          `<small>Hold every ingredient at once to learn this recipe.</small>`;

      const button = document.createElement('button');
      button.className = 'small primary';
      button.textContent = 'Craft';
      button.disabled = !discovered || !this.inventory.canCraft(recipe);
      button.addEventListener('click', () => {
        if (this.inventory.craft(recipe)) {
          this.audio.play('pickup');
          this.bus.emit('toast', { text: `Crafted ${outName}`, kind: 'good' });
        } else {
          this.audio.play('ui');
        }
        this.render();
      });

      row.append(meta, button);
      this.list.appendChild(row);
    }
  }
}
