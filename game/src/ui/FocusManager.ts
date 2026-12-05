/**
 * Keyboard and gamepad focus for every screen.
 *
 * Browsers give a mouse user hover and a touch user tap, and nothing at all to a
 * player on a d-pad. Without this, opening the bag or the settings panel leaves
 * focus on the page body: the arrow keys do nothing, Enter does nothing, and the
 * only way out is the mouse. The rule is simple and absolute — a screen that
 * opens puts focus inside itself, and closes by returning it where it came from.
 *
 * A MutationObserver rather than a call in each panel, so a modal added later
 * gets this for free and cannot forget.
 */

const FOCUSABLE = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Panels that take focus when they appear. */
const PANEL_SELECTOR = '.modal, #menu, #slots, #dialogue';

/**
 * Visible enough to take focus. `offsetParent` is the usual test but it is null
 * for every element without layout (jsdom, and any hidden panel), so the check
 * is computed style plus the `hidden` attribute instead.
 */
function isVisible(node: HTMLElement): boolean {
  if (node.hasAttribute('hidden')) return false;
  const style = window.getComputedStyle(node);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(isVisible);
}

export class FocusManager {
  private readonly previous = new WeakMap<HTMLElement, HTMLElement | null>();
  private observer: MutationObserver | null = null;
  private bodyObserver: MutationObserver | null = null;
  private keyHandler: ((event: KeyboardEvent) => void) | null = null;

  start(): void {
    if (this.observer) return;
    this.observer = new MutationObserver((records) => {
      for (const record of records) {
        const target = record.target as HTMLElement;
        if (!target.matches?.(PANEL_SELECTOR)) continue;
        const open = !target.classList.contains('hidden');
        if (open && record.oldValue?.includes('hidden') !== false) this.onOpen(target);
        else if (!open) this.onClose(target);
      }
    });
    for (const panel of document.querySelectorAll<HTMLElement>(PANEL_SELECTOR)) {
      this.observer.observe(panel, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
    }
    // Panels created after boot (the shop, the stash) are picked up too.
    this.bodyObserver = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          for (const panel of node.matches(PANEL_SELECTOR) ? [node] : node.querySelectorAll(PANEL_SELECTOR)) {
            this.observer?.observe(panel, {
              attributes: true,
              attributeFilter: ['class'],
              attributeOldValue: true,
            });
          }
        }
      }
    });
    this.bodyObserver.observe(document.body, { childList: true, subtree: true });

    if (!this.keyHandler) {
      this.keyHandler = (event) => this.onKey(event);
      document.addEventListener('keydown', this.keyHandler, true);
    }
  }

  /** Detaches everything. Without it a second manager double-handles every key. */
  stop(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.bodyObserver?.disconnect();
    this.bodyObserver = null;
    if (this.keyHandler) {
      document.removeEventListener('keydown', this.keyHandler, true);
      this.keyHandler = null;
    }
  }

  private onOpen(panel: HTMLElement): void {
    if (panel.classList.contains('hidden')) return;
    // Nested panels (a confirmation over a list) take focus from the outer one.
    this.previous.set(panel, document.activeElement as HTMLElement | null);
    const first = focusableIn(panel)[0];
    if (first) {
      // A frame later: the panel is often still `display: none` at this point.
      requestAnimationFrame(() => first.focus({ preventScroll: true }));
    }
  }

  private onClose(panel: HTMLElement): void {
    const back = this.previous.get(panel) ?? null;
    this.previous.delete(panel);
    if (back && document.contains(back)) back.focus({ preventScroll: true });
  }

  /** The topmost visible panel, which is the one that owns the keys. */
  private activePanel(): HTMLElement | null {
    const open = [...document.querySelectorAll<HTMLElement>(PANEL_SELECTOR)].filter(
      (panel) => !panel.classList.contains('hidden'),
    );
    return open.length > 0 ? (open[open.length - 1] ?? null) : null;
  }

  private onKey(event: KeyboardEvent): void {
    const panel = this.activePanel();
    if (!panel) return;
    const items = focusableIn(panel);
    if (items.length === 0) return;

    // A text field owns its own arrows and Enter.
    const active = document.activeElement as HTMLElement | null;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) {
      if (active.getAttribute('type') === 'range' || active.tagName === 'SELECT') {
        // Sliders and selects keep their own arrow behaviour.
        return;
      }
      if (active.tagName === 'INPUT' && (active as HTMLInputElement).type !== 'checkbox') return;
    }

    const current = active ? items.indexOf(active) : -1;
    let next = -1;

    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowRight':
      case 's':
      case 'S':
        next = current < 0 ? 0 : (current + 1) % items.length;
        break;
      case 'ArrowUp':
      case 'ArrowLeft':
      case 'w':
      case 'W':
        next = current <= 0 ? items.length - 1 : current - 1;
        break;
      case 'Tab':
        // Let the browser handle Tab; it already cycles inside the document.
        return;
      default:
        return;
    }

    event.preventDefault();
    event.stopPropagation();
    items[next]?.focus({ preventScroll: false });
  }
}
