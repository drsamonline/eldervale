import { el } from './HUD';
import type { ActionName, InputManager } from '../core/InputManager';
import type { AudioManager } from '../audio/AudioManager';
import type { Quality } from '../core/Engine';

export interface GameSettings {
  volume: number;
  sensitivity: number;
  invertY: boolean;
  quality: Quality;
}

export interface MainMenuOptions {
  settings: GameSettings;
  input: InputManager;
  audio: AudioManager;
  onNewGame: () => void;
  onContinue: () => void;
  onSettingsChanged: (settings: GameSettings) => void;
  onBindingsChanged: () => void;
}

const REBINDABLE: Array<{ action: ActionName; label: string }> = [
  { action: 'forward', label: 'Move forward' },
  { action: 'back', label: 'Move back' },
  { action: 'left', label: 'Move left' },
  { action: 'right', label: 'Move right' },
  { action: 'sprint', label: 'Sprint' },
  { action: 'jump', label: 'Jump' },
  { action: 'attack', label: 'Light attack' },
  { action: 'heavy', label: 'Heavy attack' },
  { action: 'interact', label: 'Interact' },
  { action: 'inventory', label: 'Inventory' },
  { action: 'questlog', label: 'Quest log' },
];

/**
 * Main menu, pause menu and the settings panel (volume, sensitivity, invert-Y,
 * quality preset, key rebinding).
 */
export class MainMenu {
  private readonly menuRoot = el('menu');
  private readonly pauseRoot = el('pause');
  private readonly settingsRoot = el('settings');

  private readonly newButton = el<HTMLButtonElement>('btn-new');
  private readonly continueButton = el<HTMLButtonElement>('btn-continue');
  private readonly menuSettingsButton = el<HTMLButtonElement>('btn-settings-menu');

  private readonly resumeButton = el<HTMLButtonElement>('pause-resume');
  private readonly saveButton = el<HTMLButtonElement>('pause-save');
  private readonly pauseSettingsButton = el<HTMLButtonElement>('pause-settings');
  private readonly quitButton = el<HTMLButtonElement>('pause-quit');

  private readonly volumeInput = el<HTMLInputElement>('set-volume');
  private readonly sensInput = el<HTMLInputElement>('set-sens');
  private readonly invertInput = el<HTMLInputElement>('set-invert');
  private readonly qualitySelect = el<HTMLSelectElement>('set-quality');
  private readonly bindsRoot = el('binds');
  private readonly settingsClose = el<HTMLButtonElement>('settings-close');

  private readonly opts: MainMenuOptions;
  private readonly settings: GameSettings;
  private listeningAction: ActionName | null = null;

  constructor(opts: MainMenuOptions) {
    this.opts = opts;
    this.settings = opts.settings;

    this.newButton.addEventListener('click', () => {
      this.opts.audio.play('ui');
      this.opts.onNewGame();
    });
    this.continueButton.addEventListener('click', () => {
      this.opts.audio.play('ui');
      this.opts.onContinue();
    });
    this.menuSettingsButton.addEventListener('click', () => this.openSettings());
    this.settingsClose.addEventListener('click', () => this.closeSettings());
    this.pauseSettingsButton.addEventListener('click', () => this.openSettings());
    // Resume / Save / Quit are wired by setPauseHandlers() once the game exists.

    this.volumeInput.addEventListener('input', () => {
      this.settings.volume = Number(this.volumeInput.value) / 100;
      this.opts.onSettingsChanged(this.settings);
    });
    this.sensInput.addEventListener('input', () => {
      this.settings.sensitivity = Number(this.sensInput.value) / 100;
      this.opts.onSettingsChanged(this.settings);
    });
    this.invertInput.addEventListener('change', () => {
      this.settings.invertY = this.invertInput.checked;
      this.opts.onSettingsChanged(this.settings);
    });
    this.qualitySelect.addEventListener('change', () => {
      const value = this.qualitySelect.value;
      this.settings.quality = value === 'low' || value === 'high' ? value : 'medium';
      this.opts.onSettingsChanged(this.settings);
    });

    this.syncInputs();
    this.renderBinds();
  }

  /** Wire the pause menu's own actions once the game exists. */
  setPauseHandlers(handlers: { onResume: () => void; onSave: () => void; onQuit: () => void }): void {
    this.resumeButton.onclick = () => handlers.onResume();
    this.saveButton.onclick = () => handlers.onSave();
    this.quitButton.onclick = () => handlers.onQuit();
  }

  private syncInputs(): void {
    this.volumeInput.value = String(Math.round(this.settings.volume * 100));
    this.sensInput.value = String(Math.round(this.settings.sensitivity * 100));
    this.invertInput.checked = this.settings.invertY;
    this.qualitySelect.value = this.settings.quality;
  }

  showMenu(canContinue: boolean): void {
    this.menuRoot.classList.remove('hidden');
    this.continueButton.disabled = !canContinue;
    this.syncInputs();
  }

  hideMenu(): void {
    this.menuRoot.classList.add('hidden');
  }

  get isMenuOpen(): boolean {
    return !this.menuRoot.classList.contains('hidden');
  }

  showPause(): void {
    this.pauseRoot.classList.remove('hidden');
  }

  hidePause(): void {
    this.pauseRoot.classList.add('hidden');
  }

  get isPauseOpen(): boolean {
    return !this.pauseRoot.classList.contains('hidden');
  }

  openSettings(): void {
    this.settingsRoot.classList.remove('hidden');
    this.syncInputs();
    this.renderBinds();
  }

  closeSettings(): void {
    this.settingsRoot.classList.add('hidden');
    this.listeningAction = null;
    this.opts.input.cancelRebind();
    this.renderBinds();
  }

  get isSettingsOpen(): boolean {
    return !this.settingsRoot.classList.contains('hidden');
  }

  private renderBinds(): void {
    this.bindsRoot.innerHTML = '';
    for (const entry of REBINDABLE) {
      const row = document.createElement('div');
      row.className = 'set-row';
      const label = document.createElement('label');
      label.textContent = entry.label;
      const button = document.createElement('button');
      button.className = 'bind-btn';
      const listening = this.listeningAction === entry.action;
      button.textContent = listening ? 'press a key…' : this.opts.input.label(entry.action);
      if (listening) button.classList.add('listening');
      button.addEventListener('click', () => {
        this.listeningAction = entry.action;
        this.opts.input.listenForRebind(entry.action, () => {
          this.listeningAction = null;
          this.opts.onBindingsChanged();
          this.renderBinds();
        });
        this.renderBinds();
      });
      row.append(label, button);
      this.bindsRoot.appendChild(row);
    }
  }
}
