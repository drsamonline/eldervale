import { el } from './HUD';
import type { EventBus } from '../core/EventBus';
import type { AudioManager } from '../audio/AudioManager';

export interface DialogueChoice {
  text: string;
  next?: string;
  action?: 'accept' | 'turnin' | 'close';
  quest?: string;
}

export interface DialogueNode {
  text: string;
  choices?: DialogueChoice[];
}

export interface DialogueNpc {
  name: string;
  nodes: Record<string, DialogueNode>;
}

export interface DialogueData {
  npcs: Record<string, DialogueNpc>;
}

const CHARS_PER_SECOND = 55;

/**
 * Dialogue box with a typewriter reveal and branching choices.
 * E completes the reveal, then confirms the highlighted choice; 1–4 or a click
 * select a branch directly.
 */
export class Dialogue {
  private readonly root = el('dialogue');
  private readonly nameEl = el('dlg-name');
  private readonly textEl = el('dlg-text');
  private readonly choicesEl = el('dlg-choices');
  private readonly hintEl = el('dlg-hint');

  private fullText = '';
  private revealed = 0;
  private typing = false;
  private node: DialogueNode | null = null;
  private npcId: string | null = null;
  private onChoice: ((index: number, choice: DialogueChoice) => void) | null = null;
  private blipTimer = 0;

  constructor(
    private readonly data: DialogueData,
    private readonly bus: EventBus,
    private readonly audio: AudioManager,
  ) {}

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  open(npcId: string, nodeId: string, onChoice: (index: number, choice: DialogueChoice) => void): boolean {
    const npc = this.data.npcs[npcId];
    if (!npc) {
      console.warn(`[Dialogue] no dialogue for "${npcId}"`);
      return false;
    }
    const node = npc.nodes[nodeId] ?? npc.nodes.root;
    if (!node) return false;

    this.npcId = npcId;
    this.node = node;
    this.onChoice = onChoice;
    this.nameEl.textContent = npc.name;
    this.root.classList.remove('hidden');
    this.setText(node.text);
    this.bus.emit('npc:talked', { id: npcId });
    return true;
  }

  private setText(text: string): void {
    this.fullText = text;
    this.revealed = 0;
    this.typing = true;
    this.textEl.textContent = '';
    this.choicesEl.innerHTML = '';
    this.hintEl.textContent = '[E] continue';
  }

  update(dt: number): void {
    if (!this.typing) return;
    this.revealed = Math.min(this.fullText.length, this.revealed + CHARS_PER_SECOND * dt);
    const count = Math.floor(this.revealed);
    // A soft blip every few characters rather than per frame.
    this.blipTimer += dt;
    if (this.blipTimer > 0.055) {
      this.blipTimer = 0;
      this.audio.play('talk');
    }
    this.textEl.textContent = this.fullText.slice(0, count);
    if (count >= this.fullText.length) this.finishTyping();
  }

  private finishTyping(): void {
    this.typing = false;
    this.textEl.textContent = this.fullText;
    this.renderChoices();
  }

  private renderChoices(): void {
    this.choicesEl.innerHTML = '';
    const choices = this.node?.choices;
    if (!choices || choices.length === 0) {
      this.hintEl.textContent = '[E] close';
      return;
    }
    this.hintEl.textContent = 'Choose [1-4] or click';
    choices.forEach((choice, index) => {
      const button = document.createElement('button');
      button.textContent = `${index + 1}. ${choice.text}`;
      button.addEventListener('click', () => this.pick(index));
      this.choicesEl.appendChild(button);
    });
  }

  /** Called on E / interact. Returns true when the dialogue consumed the input. */
  advance(): boolean {
    if (!this.isOpen) return false;
    if (this.typing) {
      this.revealed = this.fullText.length;
      this.finishTyping();
      return true;
    }
    const choices = this.node?.choices;
    if (!choices || choices.length === 0) {
      this.close();
      return true;
    }
    this.pick(0);
    return true;
  }

  pickNumber(n: number): void {
    if (!this.isOpen || this.typing) return;
    const choices = this.node?.choices;
    if (!choices) return;
    if (n >= 0 && n < choices.length) this.pick(n);
  }

  private pick(index: number): void {
    const choice = this.node?.choices?.[index];
    if (!choice) return;
    this.audio.play('ui');

    const callback = this.onChoice;
    const npcId = this.npcId;
    // The game handles quest side effects before we navigate away.
    if (callback) callback(index, choice);

    const wantsNext = Boolean(choice.next) && choice.action !== 'close';
    if (wantsNext && npcId) {
      const nextNode = this.data.npcs[npcId]?.nodes[choice.next as string];
      if (nextNode) {
        this.node = nextNode;
        this.setText(nextNode.text);
        return;
      }
    }
    this.close();
  }

  close(): void {
    this.root.classList.add('hidden');
    this.node = null;
    this.npcId = null;
    this.onChoice = null;
    this.typing = false;
    this.textEl.textContent = '';
    this.choicesEl.innerHTML = '';
  }
}
