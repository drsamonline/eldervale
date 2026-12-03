import { el } from './HUD';
import type { EventBus } from '../core/EventBus';
import type { InventorySystem } from '../systems/InventorySystem';
import { applyI18n } from '../core/i18n';

export interface ShopStock {
  id: string;
  price: number;
  /** Faction whose standing discounts this line, and how much per point. */
  faction?: string;
}

/**
 * The village trader. Standing with the seller's faction lowers the price by 5 %
 * per point, capped at 30 % — the reason to do quests for one side.
 */
export class ShopUI {
  private readonly panel = el('shop');
  private readonly list = el('shop-list');
  private readonly goldEl = el('shop-gold');
  private readonly closeButton = el('shop-close');

  isOpen = false;

  readonly stock: ShopStock[] = [
    { id: 'health_potion', price: 25, faction: 'village' },
    { id: 'herb', price: 8, faction: 'village' },
    { id: 'iron_sword', price: 70, faction: 'village' },
    { id: 'leather_vest', price: 45, faction: 'village' },
    { id: 'frost_edge', price: 140, faction: 'village' },
    { id: 'ferryman_hook', price: 160, faction: 'bank' },
  ];

  constructor(
    private readonly inventory: InventorySystem,
    private readonly bus: EventBus,
    private readonly standingOf: (faction: string) => number,
    private readonly onChange: () => void,
  ) {
    this.closeButton.addEventListener('click', () => this.close());
  }

  /** Price after the seller's opinion of you. */
  priceOf(line: ShopStock): number {
    const standing = line.faction ? this.standingOf(line.faction) : 0;
    const discount = Math.min(0.3, standing * 0.05);
    return Math.max(1, Math.round(line.price * (1 - discount)));
  }

  open(): void {
    this.isOpen = true;
    applyI18n(this.panel);
    this.panel.classList.remove('hidden');
    this.render();
  }

  close(): void {
    this.isOpen = false;
    this.panel.classList.add('hidden');
  }

  private buy(line: ShopStock): void {
    const price = this.priceOf(line);
    if (!this.inventory.spendGold(price)) {
      this.bus.emit('toast', { text: 'Not enough coin', kind: 'bad' });
      return;
    }
    this.inventory.add(line.id, 1);
    this.bus.emit('toast', { text: `Bought ${this.inventory.getDef(line.id)?.name ?? line.id}`, kind: 'good' });
    this.onChange();
    this.render();
  }

  private render(): void {
    this.goldEl.textContent = `${this.inventory.gold} coin`;
    this.list.innerHTML = '';
    for (const line of this.stock) {
      const def = this.inventory.getDef(line.id);
      if (!def) continue;
      const price = this.priceOf(line);
      const discounted = price < line.price;

      const row = document.createElement('div');
      row.className = 'shop-row';
      row.innerHTML =
        `<b>${def.name}</b>` +
        `<span class="price${discounted ? ' discounted' : ''}">` +
        (discounted ? `<s>${line.price}</s> ${price}` : `${price}`) +
        `</span>`;

      const button = document.createElement('button');
      button.className = 'small';
      button.textContent = 'Buy';
      button.disabled = this.inventory.gold < price;
      button.addEventListener('click', () => this.buy(line));
      row.appendChild(button);
      this.list.appendChild(row);
    }
  }
}
