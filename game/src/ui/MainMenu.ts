import { el } from './HUD';
import { DEFAULT_SETTINGS, SaveSystem, SAVE_SLOTS } from '../core/SaveSystem';
import { applyI18n, setLocale } from '../core/i18n';
import type { ActionName, InputManager } from '../core/InputManager';
import type { AudioManager } from '../audio/AudioManager';
import type { Quality } from '../core/Engine';

export interface GameSettings {
  volume: number;
  sensitivity: number;
  invertY: boolean;
  quality: Quality;
  palette: 'default' | 'deuteranopia' | 'protanopia';
  reducedMotion: boolean;
  language: string;
  fov: number;
  brightness: number;
  hudScale: number;
  /** Screen-shake strength 0..1; the accessibility slider writes this. */
  shake: number;
}

export interface MainMenuOptions {
  settings: GameSettings;
  input: InputManager;
  audio: AudioManager;
  /** Fresh run in the chosen slot (overwrites it). */
  onNewGame: (slot: number) => void;
  /** Load the chosen slot. */
  onContinue: (slot: number) => void;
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
  { action: 'block', label: 'Block / parry' },
  { action: 'interact', label: 'Interact' },
  { action: 'inventory', label: 'Inventory' },
  { action: 'questlog', label: 'Quest log' },
  { action: 'skills', label: 'Skills' },
  { action: 'photo', label: 'Photo mode' },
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
  private readonly reseedButton = el<HTMLButtonElement>('btn-reseed');
  private readonly layoutPreview = el<HTMLCanvasElement>('layout-preview');
  private readonly layoutSeed = el<HTMLElement>('layout-seed');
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
  private readonly paletteSelect = el<HTMLSelectElement>('set-palette');
  private readonly motionCheck = el<HTMLInputElement>('set-motion');
  private readonly shakeRange = el<HTMLInputElement>('set-shake');
  private readonly resetButton = el<HTMLButtonElement>('set-reset');
  private readonly languageSelect = el<HTMLSelectElement>('set-language');
  private readonly padBinds = el('pad-binds');
  private armedAction: ActionName | null = null;
  private readonly fovInput = el<HTMLInputElement>('set-fov');
  private readonly brightnessInput = el<HTMLInputElement>('set-brightness');
  private readonly hudScaleInput = el<HTMLInputElement>('set-hud');
  private readonly bindsRoot = el('binds');
  private readonly settingsClose = el<HTMLButtonElement>('settings-close');

  private readonly slotsRoot = el('slots');
  private readonly slotsTitle = el('slots-title');
  private readonly slotsList = el('slots-list');
  private readonly slotsClose = el<HTMLButtonElement>('slots-close');
  private slotMode: 'load' | 'new' = 'load';

  private readonly opts: MainMenuOptions;
  private readonly settings: GameSettings;
  private listeningAction: ActionName | null = null;

  constructor(opts: MainMenuOptions) {
    this.opts = opts;
    this.settings = opts.settings;

    this.newButton.addEventListener('click', () => {
      this.opts.audio.play('ui');
      this.openSlots('new');
    });
    this.continueButton.addEventListener('click', () => {
      this.opts.audio.play('ui');
      this.openSlots('load');
    });
    this.slotsClose.addEventListener('click', () => this.closeSlots());
    // A new layout: the seed drives both dungeon interiors, so this is the
    // difference between a second run and the same run again.
    this.reseedButton.addEventListener('click', () => {
      const seed = Math.random().toString(36).slice(2, 8);
      const url = new URL(window.location.href);
      url.searchParams.set('seed', seed);
      window.location.replace(url.toString());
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
    this.paletteSelect.addEventListener('change', () => {
      const value = this.paletteSelect.value;
      this.settings.palette =
        value === 'deuteranopia' || value === 'protanopia' ? value : 'default';
      this.opts.onSettingsChanged(this.settings);
    });

    // Shake strength: 0 turns it off without touching anything else.
    this.shakeRange.addEventListener('input', () => {
      this.settings.shake = Number(this.shakeRange.value) / 100;
      this.opts.onSettingsChanged(this.settings);
    });
    this.motionCheck.addEventListener('change', () => {
      this.settings.reducedMotion = this.motionCheck.checked;
      this.opts.onSettingsChanged(this.settings);
    });

    this.fovInput.addEventListener('input', () => {
      this.settings.fov = Number(this.fovInput.value) || 72;
      this.opts.onSettingsChanged(this.settings);
    });
    this.brightnessInput.addEventListener('input', () => {
      this.settings.brightness = (Number(this.brightnessInput.value) || 100) / 100;
      this.opts.onSettingsChanged(this.settings);
    });
    this.hudScaleInput.addEventListener('input', () => {
      this.settings.hudScale = (Number(this.hudScaleInput.value) || 100) / 100;
      this.opts.onSettingsChanged(this.settings);
    });

    this.languageSelect.addEventListener('change', () => {
      this.settings.language = this.languageSelect.value === 'hi' ? 'hi' : 'en';
      setLocale(this.settings.language);
      applyI18n();
      this.opts.onSettingsChanged(this.settings);
    });

    this.resetButton.addEventListener('click', () => {
      this.settings.volume = DEFAULT_SETTINGS.volume;
      this.settings.sensitivity = DEFAULT_SETTINGS.sensitivity;
      this.settings.invertY = DEFAULT_SETTINGS.invertY;
      this.settings.quality = DEFAULT_SETTINGS.quality;
      this.settings.palette = DEFAULT_SETTINGS.palette;
      this.settings.reducedMotion = DEFAULT_SETTINGS.reducedMotion;
      this.settings.language = DEFAULT_SETTINGS.language;
      this.settings.fov = DEFAULT_SETTINGS.fov;
      this.settings.brightness = DEFAULT_SETTINGS.brightness;
      this.settings.hudScale = DEFAULT_SETTINGS.hudScale;
      setLocale(this.settings.language);
      applyI18n();
      this.opts.input.resetBindings();
      this.syncInputs();
      this.opts.onSettingsChanged(this.settings);
      this.renderBinds();
    this.renderPadBinds();
    });

    this.qualitySelect.addEventListener('change', () => {
      const value = this.qualitySelect.value;
      this.settings.quality = value === 'low' || value === 'high' ? value : 'medium';
      this.opts.onSettingsChanged(this.settings);
    });

    this.syncInputs();
    this.renderBinds();
    this.renderPadBinds();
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
    this.motionCheck.checked = this.settings.reducedMotion;
    this.shakeRange.value = String(Math.round(this.settings.shake * 100));
  }

  showMenu(canContinue: boolean): void {
    this.menuRoot.classList.remove('hidden');
    this.continueButton.disabled = !canContinue;
    this.closeSlots();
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

  /**
   * Draws this run's pillar layout, so the seed is something you can see rather
   * than a string in the URL. Called once when the menu is shown.
   */
  setLayout(seed: string, pillars: Array<{ x: number; z: number }>, centre: { x: number; z: number }, half: number): void {
    this.layoutSeed.textContent = `layout ${seed}`;
    const ctx = this.layoutPreview.getContext('2d');
    if (!ctx) return;
    const size = this.layoutPreview.width;
    ctx.clearRect(0, 0, size, size);
    // The room, then a dot per pillar, mapped from world space to the square.
    ctx.strokeStyle = 'rgba(232, 192, 122, 0.25)';
    ctx.strokeRect(4, 4, size - 8, size - 8);
    ctx.fillStyle = 'rgba(232, 192, 122, 0.9)';
    for (const pillar of pillars) {
      const px = 4 + ((pillar.x - (centre.x - half)) / (half * 2)) * (size - 8);
      const pz = 4 + ((pillar.z - (centre.z - half)) / (half * 2)) * (size - 8);
      ctx.beginPath();
      ctx.arc(px, pz, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  openSettings(): void {
    this.settingsRoot.classList.remove('hidden');
    this.syncInputs();
    this.renderBinds();
    this.renderPadBinds();
  }

  closeSettings(): void {
    this.settingsRoot.classList.add('hidden');
    this.listeningAction = null;
    this.opts.input.cancelRebind();
    this.renderBinds();
    this.renderPadBinds();
  }

  get isSettingsOpen(): boolean {
    return !this.settingsRoot.classList.contains('hidden');
  }

  // ---------------------------------------------------------------- slots
  get isSlotsOpen(): boolean {
    return !this.slotsRoot.classList.contains('hidden');
  }

  openSlots(mode: 'load' | 'new'): void {
    this.slotMode = mode;
    this.slotsTitle.textContent = mode === 'load' ? 'Load game' : 'New game — choose a slot';
    this.renderSlots();
    this.slotsRoot.classList.remove('hidden');
  }

  closeSlots(): void {
    this.slotsRoot.classList.add('hidden');
  }

  private downloadSlot(slot: number): void {
    const json = SaveSystem.exportSlot(slot);
    if (!json) return;
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `eldervale-slot${slot}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  private importSlot(slot: number): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.addEventListener('load', () => {
        const ok = SaveSystem.importToSlot(slot, String(reader.result ?? ''));
        if (ok) this.opts.audio.play('quest');
        else window.alert('That file is not a readable Eldervale save.');
        this.renderSlots();
      });
      reader.readAsText(file);
    });
    input.click();
  }

  private renderSlots(): void {
    this.slotsList.innerHTML = '';
    for (let slot = 1; slot <= SAVE_SLOTS; slot++) {
      const summary = SaveSystem.summary(slot);
      const row = document.createElement('div');
      row.className = summary.empty ? 'slot-row empty' : 'slot-row';

      const meta = document.createElement('div');
      meta.className = 'meta';
      if (summary.empty) {
        meta.innerHTML = `<b>Slot ${slot}</b>Empty`;
      } else {
        const when = summary.timestamp ? new Date(summary.timestamp).toLocaleString() : 'unknown';
        const label = summary.name ? `Slot ${slot} · ${summary.name}` : `Slot ${slot}`;
        meta.innerHTML =
          (summary.thumb ? `<img class="slot-thumb" src="${summary.thumb}" alt="" />` : '') +
          `<b>${label}</b>Level ${summary.level} · ${summary.hp} HP · ` +
          `${summary.quests} active quest${summary.quests === 1 ? '' : 's'}<br />${when}`;
      }

      const actions = document.createElement('div');
      actions.style.display = 'flex';
      actions.style.gap = '6px';

      const button = document.createElement('button');
      button.className = summary.empty ? 'small' : 'small primary';
      if (this.slotMode === 'load') {
        button.textContent = summary.empty ? 'Empty' : 'Load';
        button.disabled = summary.empty;
        button.addEventListener('click', () => {
          if (summary.empty) return;
          this.opts.audio.play('ui');
          this.closeSlots();
          this.opts.onContinue(slot);
        });
      } else {
        button.textContent = summary.empty ? 'Start' : 'Overwrite';
        button.addEventListener('click', () => {
          if (!summary.empty && !window.confirm(`Overwrite slot ${slot}? This cannot be undone.`)) return;
          this.opts.audio.play('ui');
          this.closeSlots();
          this.opts.onNewGame(slot);
        });
      }

      actions.appendChild(button);
      if (!summary.empty) {
        const rename = document.createElement('button');
        rename.className = 'small';
        rename.textContent = 'Rename';
        rename.addEventListener('click', () => {
          const name = window.prompt(`Name for slot ${slot}?`, summary.name);
          if (name === null) return;
          SaveSystem.renameSlot(slot, name);
          this.renderSlots();
        });
        actions.appendChild(rename);

        const exportButton = document.createElement('button');
        exportButton.className = 'small';
        exportButton.textContent = 'Export';
        exportButton.addEventListener('click', () => this.downloadSlot(slot));
        actions.appendChild(exportButton);
      } else {
        const importButton = document.createElement('button');
        importButton.className = 'small';
        importButton.textContent = 'Import';
        importButton.addEventListener('click', () => this.importSlot(slot));
        actions.appendChild(importButton);
      }
      // Destructive action last so the primary button stays left-most.
      if (!summary.empty) {
        const del = document.createElement('button');
        del.className = 'small';
        del.textContent = 'Delete';
        del.addEventListener('click', () => {
          if (!window.confirm(`Delete slot ${slot}? This cannot be undone.`)) return;
          SaveSystem.clearSlot(slot);
          this.opts.audio.play('ui');
          this.renderSlots();
        });
        actions.appendChild(del);
      }
      row.append(meta, actions);
      this.slotsList.appendChild(row);
    }
  }

  /** Pad buttons, rebindable by arming a row and pressing a button. */
  private renderPadBinds(): void {
    const actions: ActionName[] = ['attack', 'heavy', 'block', 'dodge', 'interact', 'jump'];
    this.padBinds.innerHTML = '';
    for (const action of actions) {
      const map = this.opts.input.getPadBindings();
      const button = Object.entries(map).find(([, bound]) => bound === action)?.[0];
      const label = document.createElement('span');
      label.textContent = action;
      const control = document.createElement('button');
      control.className = this.armedAction === action ? 'small armed' : 'small';
      control.textContent = this.armedAction === action ? 'press a button…' : button === undefined ? 'unbound' : `Pad ${button}`;
      control.addEventListener('click', () => {
        this.armedAction = this.armedAction === action ? null : action;
        this.renderPadBinds();
      });
      this.padBinds.append(label, control);
    }
  }

  /** Called from the game loop while the settings panel is open. */
  pollPadRebind(): void {
    if (!this.armedAction) return;
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad) continue;
      const index = pad.buttons.findIndex((b) => b.pressed);
      if (index < 0) continue;
      this.opts.input.setPadBinding(this.armedAction, index);
      this.armedAction = null;
      this.renderPadBinds();
      this.opts.onSettingsChanged(this.settings);
      return;
    }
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
    this.renderPadBinds();
        });
        this.renderBinds();
    this.renderPadBinds();
      });
      row.append(label, button);
      this.bindsRoot.appendChild(row);
    }
  }
}
