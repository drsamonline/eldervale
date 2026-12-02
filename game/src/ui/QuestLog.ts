import { el, escapeHtml } from './HUD';
import type { QuestSystem } from '../systems/QuestSystem';

/** Quest log modal (Tab): active objectives with live counters, then history. */
export class QuestLogUI {
  private readonly root = el('questlog');
  private readonly list = el('quest-list');
  private readonly closeButton = el<HTMLButtonElement>('quest-close');

  constructor(
    private readonly quests: QuestSystem,
    private readonly onTrack: () => void = () => undefined,
  ) {
    this.closeButton.addEventListener('click', () => this.close());
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    this.root.classList.remove('hidden');
    this.render();
  }

  close(): void {
    this.root.classList.add('hidden');
  }

  render(): void {
    this.list.innerHTML = '';
    const active = this.quests.active;

    if (active.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'quest-card';
      empty.innerHTML =
        '<h4>No active quests</h4><p>Talk to the villagers in Eldervale — the elder has work for a blade.</p>';
      this.list.appendChild(empty);
    }

    for (const quest of active) {
      const tracked = quest.def.id === this.quests.tracked;
      const card = document.createElement('div');
      card.className = tracked ? 'quest-card tracked' : 'quest-card';
      const objectives = quest.def.objectives
        .map((objective, index) => {
          const have = Math.min(objective.count, quest.progress[index] ?? 0);
          const verb =
            objective.type === 'kill' ? 'Slay' : objective.type === 'collect' ? 'Gather' : 'Speak to';
          const target = objective.targetId.replace(/_/g, ' ');
          const done = have >= objective.count ? ' class="done"' : '';
          return `<li${done}>${verb} ${escapeHtml(target)} — ${have}/${objective.count}</li>`;
        })
        .join('');
      const rewards = quest.def.rewards.items.map((i) => `${i.count}× ${i.id.replace(/_/g, ' ')}`).join(', ');
      card.innerHTML = `<h4>${escapeHtml(quest.def.title)}</h4><p>${escapeHtml(quest.def.description)}</p><ul>${objectives}</ul>
        <div class="quest-reward">Reward: ${quest.def.rewards.xp} XP${rewards ? ` · ${rewards}` : ''}</div>`;

      if (tracked) {
        const pinned = document.createElement('small');
        pinned.className = 'tracked-tag';
        pinned.textContent = '★ tracked on the map';
        card.appendChild(pinned);
      } else {
        const track = document.createElement('button');
        track.className = 'small';
        track.textContent = 'Track';
        track.style.marginTop = '8px';
        track.addEventListener('click', () => {
          this.quests.setTracked(quest.def.id);
          this.onTrack();
          this.render();
        });
        card.appendChild(track);
      }

      this.list.appendChild(card);
    }

    const completed = [...this.quests.completed];
    if (completed.length > 0) {
      const heading = document.createElement('h3');
      heading.textContent = 'Completed';
      heading.style.marginTop = '14px';
      this.list.appendChild(heading);
      for (const id of completed) {
        const def = this.quests.getDef(id);
        if (!def) continue;
        const card = document.createElement('div');
        card.className = 'quest-card completed';
        card.innerHTML = `<h4>${escapeHtml(def.title)}</h4><p>${escapeHtml(def.description)}</p>`;
        this.list.appendChild(card);
      }
    }
  }
}
