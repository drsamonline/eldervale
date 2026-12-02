// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../game/src/core/EventBus';
import { Dialogue, type DialogueChoice, type DialogueData } from '../game/src/ui/Dialogue';
import type { AudioManager } from '../game/src/audio/AudioManager';

/**
 * Dialogue interaction tests.
 *
 * These exist because of a shipped bug: hovering a choice re-rendered the button
 * list, so the element under the pointer vanished between mousedown and mouseup
 * and clicking a choice did nothing. The tests hold the DOM node identity across
 * a highlight change and then click it.
 */

const DATA: DialogueData = {
  npcs: {
    elder: {
      name: 'Elder Maro',
      nodes: {
        root: {
          text: 'You came back.',
          choices: [
            { text: 'Accept', action: 'accept', quest: 'q_goblins', next: 'accepted' },
            { text: 'Ask', next: 'lore' },
            { text: 'Leave', action: 'close' },
          ],
        },
        lore: { text: 'Ash fell for three days.', choices: [{ text: 'Back', next: 'root' }] },
        accepted: { text: 'Three will do.', choices: [{ text: 'On it', action: 'close' }] },
      },
    },
  },
};

const audioStub = { play: vi.fn() } as unknown as AudioManager;

function mount(): void {
  document.body.innerHTML = `
    <div id="dialogue" class="hidden">
      <div class="box">
        <div id="dlg-name"></div>
        <div id="dlg-text"></div>
        <div id="dlg-choices"></div>
        <div id="dlg-hint"></div>
      </div>
    </div>`;
}

function openDialogue() {
  const bus = new EventBus();
  const dialogue = new Dialogue(DATA, bus, audioStub);
  const onChoice = vi.fn<(i: number, c: DialogueChoice) => void>();
  dialogue.open('elder', 'root', onChoice);
  dialogue.advance(); // finish the typewriter so the choices render
  return { dialogue, onChoice, bus };
}

const buttons = (): HTMLButtonElement[] =>
  [...document.querySelectorAll<HTMLButtonElement>('#dlg-choices button')];

describe('Dialogue', () => {
  beforeEach(() => mount());

  it('opens, reveals the text and renders one button per choice', () => {
    const { dialogue } = openDialogue();
    expect(dialogue.isOpen).toBe(true);
    expect(document.getElementById('dlg-name')!.textContent).toBe('Elder Maro');
    expect(document.getElementById('dlg-text')!.textContent).toBe('You came back.');
    expect(buttons()).toHaveLength(3);
  });

  it('keeps the same button nodes when the highlight moves', () => {
    const { dialogue } = openDialogue();
    const first = buttons()[0]!;
    dialogue.moveHighlight(1);
    // The node must survive: a rebuilt list is what broke clicking.
    expect(buttons()[0]).toBe(first);
    expect(buttons()[1]!.classList.contains('selected')).toBe(true);
    expect(buttons()[0]!.classList.contains('selected')).toBe(false);
  });

  it('selects a choice on a real mouse click after hovering it', () => {
    const { dialogue, onChoice } = openDialogue();
    const target = buttons()[2]!;
    target.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    // Same node still in the document, so mousedown/mouseup land on it.
    expect(document.contains(target)).toBe(true);
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(onChoice).toHaveBeenCalledTimes(1);
    expect(onChoice.mock.calls[0]![0]).toBe(2);
    expect(dialogue.isOpen).toBe(false);
  });

  it('wraps the highlight and picks with the keyboard', () => {
    const { dialogue, onChoice } = openDialogue();
    dialogue.moveHighlight(-1);
    expect(buttons()[2]!.classList.contains('selected')).toBe(true);
    dialogue.advance(); // confirms the highlighted choice (index 2 = Leave)
    expect(onChoice.mock.calls[0]![0]).toBe(2);
  });

  it('picks by number and follows the branch', () => {
    const { dialogue, onChoice } = openDialogue();
    dialogue.pickNumber(1); // "Ask" -> lore
    expect(onChoice.mock.calls[0]![0]).toBe(1);
    expect(dialogue.isOpen).toBe(true);
    // The next node starts revealing, so finish it before reading the text.
    dialogue.advance();
    expect(document.getElementById('dlg-text')!.textContent).toContain('Ash fell');
  });

  it('ignores number keys while the text is still revealing', () => {
    const bus = new EventBus();
    const dialogue = new Dialogue(DATA, bus, audioStub);
    const onChoice = vi.fn();
    dialogue.open('elder', 'root', onChoice);
    dialogue.pickNumber(0); // still typing
    expect(onChoice).not.toHaveBeenCalled();
  });
});
