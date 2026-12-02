import { el, escapeHtml } from './HUD';
import type { AudioManager } from '../audio/AudioManager';
import type { SkillSystem } from '../systems/SkillSystem';

/** Skill tree panel: three columns, one node per tier, gated by prerequisites. */
export class SkillsUI {
  private readonly root = el('skills');
  private readonly pointsEl = el('skill-points');
  private readonly branchesEl = el('skill-branches');
  private readonly closeButton = el<HTMLButtonElement>('skills-close');
  private readonly respecButton = el<HTMLButtonElement>('skills-respec');

  constructor(
    private readonly skills: SkillSystem,
    private readonly audio: AudioManager,
    private readonly onChange: () => void,
  ) {
    this.closeButton.addEventListener('click', () => this.close());
    this.respecButton.addEventListener('click', () => {
      if (this.skills.spent === 0) return;
      if (!window.confirm('Refund every point and start the tree again?')) return;
      this.skills.respec();
      this.audio.play('ui');
      this.onChange();
      this.render();
    });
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
    this.pointsEl.textContent =
      this.skills.points > 0
        ? `${this.skills.points} point${this.skills.points === 1 ? '' : 's'} to spend`
        : 'no points yet — level up';
    this.respecButton.disabled = this.skills.spent === 0;
    this.branchesEl.innerHTML = '';

    for (const branch of this.skills.allBranches) {
      const column = document.createElement('div');
      column.className = 'skill-branch';

      const heading = document.createElement('h4');
      heading.textContent = branch.name;
      heading.style.color = branch.colour;
      column.appendChild(heading);

      for (const node of this.skills.nodesFor(branch.id)) {
        const unlocked = this.skills.isUnlocked(node.id);
        const available = this.skills.canUnlock(node.id);
        const locked = !unlocked && !available && !(this.skills.points < 1 && (!node.requires || this.skills.isUnlocked(node.requires)));

        const card = document.createElement('button');
        card.className = `skill-node${unlocked ? ' unlocked' : ''}${available ? ' available' : ''}${locked ? ' locked' : ''}`;
        card.disabled = !available;
        card.innerHTML =
          `<b>${escapeHtml(node.name)}</b>` +
          `<small>${escapeHtml(node.desc)}</small>` +
          `<em>${unlocked ? 'learned' : node.requires && !this.skills.isUnlocked(node.requires) ? `needs ${this.skills.getNode(node.requires)?.name ?? node.requires}` : '1 point'}</em>`;
        card.addEventListener('click', () => {
          if (this.skills.unlock(node.id)) {
            this.audio.play('levelup');
            this.onChange();
            this.render();
          }
        });
        column.appendChild(card);
      }

      this.branchesEl.appendChild(column);
    }
  }
}
