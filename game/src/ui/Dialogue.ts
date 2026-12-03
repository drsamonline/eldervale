import { el } from './HUD';
import type { EventBus } from '../core/EventBus';
import type { AudioManager } from '../audio/AudioManager';

export interface DialogueChoice {
  text: string;
  /** Shown only when this holds; evaluated by the game, not the UI. */
  requires?: {
    questActive?: string;
    questDone?: string;
    hasItem?: string;
    /** "faction:standing", e.g. "village:3". */
    repAtLeast?: string;
  };
  next?: string;
  action?: 'accept' | 'turnin' | 'close';
  quest?: string;
}

export interface DialogueNode {
  text: string;
  /** Q-08: id of a recorded line, e.g. "elder_root_01". */
  vo?: string;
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
  private highlight = 0;

  constructor(
    private readonly data: DialogueData,
    private readonly bus: EventBus,
    private readonly audio: AudioManager,
  ) {}

  /** Used to pick a quest-specific turn-in node when one exists. */
  hasNode(npcId: string, nodeId: string): boolean {
    return Boolean(this.data.npcs[npcId]?.nodes[nodeId]);
  }

  /** Id of the node currently displayed; empty when closed. */
  currentNodeId = '';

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
    // Recorded so callers (and tests) can tell a requested node from the
    // silent fallback to root.
    this.currentNodeId = npc.nodes[nodeId] ? nodeId : 'root';

    this.npcId = npcId;
    this.node = node;
    this.onChoice = onChoice;
    this.nameEl.textContent = npc.name;
    this.root.classList.remove('hidden');
    this.setText(node.text);
    this.playVoice();
    this.bus.emit('npc:talked', { id: npcId });
    return true;
  }

  private setText(text: string): void {
    this.fullText = text;
    this.revealed = 0;
    this.highlight = 0;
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

  /** Q-08: line id -> recorded file. Absent ids simply stay silent. */
  private voiceLines = new Map<string, string>();
  private voiceBase = '';

  /** Called by the game once the voice manifest has loaded. */
  setVoiceLines(lines: Map<string, string>, base = ''): void {
    this.voiceLines = lines;
    this.voiceBase = base;
  }

  /** Set by the game: decides whether a conditional choice is offered. */
  private canShow: (choice: DialogueChoice) => boolean = () => true;

  setChoiceFilter(filter: (choice: DialogueChoice) => boolean): void {
    this.canShow = filter;
  }

  /** Choices currently offered, in order — the index pick() uses. */
  private visibleChoices(): DialogueChoice[] {
    const choices = this.node?.choices ?? [];
    return choices.filter((choice) => !choice.requires || this.canShow(choice));
  }

  /** Plays a recorded line if one exists for this node; silence otherwise. */
  private playVoice(): void {
    const id = this.node?.vo;
    if (!id) return;
    const url = this.voiceLines.get(id);
    if (!url) return;
    try {
      const audio = new Audio(`${this.voiceBase}${url}`);
      audio.volume = 0.9;
      void audio.play().catch(() => undefined);
    } catch {
      // No recorded line, or the browser refused to play it: stay silent.
    }
  }

  private renderChoices(): void {
    this.choicesEl.innerHTML = '';
    const choices = this.visibleChoices();
    if (choices.length === 0) {
      this.hintEl.textContent = '[E] close';
      return;
    }
    this.hintEl.textContent = '↑↓ move · 1-4 or click · [E] select';
    choices.forEach((choice, index) => {
      const button = document.createElement('button');
      button.textContent = `${index + 1}. ${choice.text}`;
      if (index === this.highlight) button.classList.add('selected');
      button.addEventListener('click', () => this.pick(index));
      // Hover only moves the highlight — never rebuild the list, or the node the
      // pointer is over disappears before mouseup and the click never fires.
      button.addEventListener('mouseenter', () => {
        this.highlight = index;
        this.updateHighlight();
      });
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
    this.pick(this.highlight);
    return true;
  }

  /** Repaints the selection without touching the DOM structure. */
  private updateHighlight(): void {
    const buttons = this.choicesEl.querySelectorAll('button');
    buttons.forEach((button, index) => {
      button.classList.toggle('selected', index === this.highlight);
    });
  }

  /** Arrow keys: completes the reveal first, then walks the choice list. */
  moveHighlight(delta: number): void {
    if (!this.isOpen) return;
    if (this.typing) {
      this.revealed = this.fullText.length;
      this.finishTyping();
      return;
    }
    const choices = this.node?.choices;
    if (!choices || choices.length === 0) return;
    this.highlight = (this.highlight + delta + choices.length) % choices.length;
    this.updateHighlight();
    this.audio.play('ui');
  }

  pickNumber(n: number): void {
    if (!this.isOpen || this.typing) return;
    const choices = this.node?.choices;
    if (!choices) return;
    if (n >= 0 && n < choices.length) this.pick(n);
  }

  private pick(index: number): void {
    const choice = this.visibleChoices()[index];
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
    // Lets the game restore the mix that was ducked while talking.
    if (this.node) this.bus.emit('dialogue:closed', {});
    this.root.classList.add('hidden');
    this.node = null;
    this.npcId = null;
    this.onChoice = null;
    this.typing = false;
    this.textEl.textContent = '';
    this.choicesEl.innerHTML = '';
  }
}
