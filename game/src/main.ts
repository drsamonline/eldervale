import * as THREE from 'three';
import { Engine, type Quality } from './core/Engine';
import { EventBus } from './core/EventBus';
import { InputManager, type ActionName } from './core/InputManager';
import { AssetManager, type CharacterId } from './core/AssetManager';
import { SaveSystem, DEFAULT_SETTINGS, type SaveDataV3 } from './core/SaveSystem';
import { Terrain } from './world/Terrain';
import { applyI18n, setLocale, t } from './core/i18n';
import { WorldBuilder, type EnemySpawn, type EnemySpawnType, type HerbSpawn } from './world/WorldBuilder';
import { DayNight } from './world/DayNight';
import { Weather } from './world/Weather';
import { Player } from './entities/Player';
import { NPC } from './entities/NPC';
import { Enemy, type EnemyStats } from './entities/Enemy';
import { CombatSystem } from './systems/CombatSystem';
import { QuestSystem, type QuestsFile } from './systems/QuestSystem';
import { InventorySystem, type Recipe } from './systems/InventorySystem';
import { SkillSystem, type SkillsFile } from './systems/SkillSystem';
import { AudioManager } from './audio/AudioManager';
import { HUD, el, type TrackerEntry } from './ui/HUD';
import { Dialogue, type DialogueChoice, type DialogueData } from './ui/Dialogue';
import { InventoryUI } from './ui/Inventory';
import { CraftingUI } from './ui/Crafting';
import { SkillsUI } from './ui/Skills';
import { QuestLogUI } from './ui/QuestLog';
import { StashUI } from './ui/Stash';
import { ShopUI } from './ui/Shop';
import { chooseStartNode } from './ui/dialogueRouting';
import { FocusManager } from './ui/FocusManager';
import { Feel, type FeelTier } from './systems/Feel';
import { difficultyAt } from './systems/difficulty';
import { StuckDetector } from './world/perception';
import type { BarkTable } from './entities/Enemy';
import { hashSeed } from './world/seeded';
import { MainMenu, type GameSettings } from './ui/MainMenu';
import { LoadingScreen } from './ui/LoadingScreen';
import { Minimap } from './ui/Minimap';

import itemsJson from './data/items.json';
import questsJson from './data/quests.json';
import dialogueJson from './data/dialogue.json';
import enemiesJson from './data/enemies.json';
import barksJson from './data/barks.json';
import recipesJson from './data/recipes.json';
import skillsJson from './data/skills.json';

const STEP = 1 / 60;
const AUTOSAVE_INTERVAL = 60;
const INTERACT_RANGE = 3.2;

interface ItemsFile {
  items: Array<{
    id: string;
    name: string;
    type: 'weapon' | 'consumable' | 'material';
    damage?: number;
    heal?: number;
    stack?: number;
    icon: string;
    desc: string;
  }>;
}

type EnemyFile = Record<string, EnemyStats & { name: string; ranged?: boolean; elite?: boolean }>;

/** Loot handed straight to the inventory when an enemy dies. */
const DROPS: Record<string, Array<{ id: string; count: number }>> = {
  goblin: [{ id: 'goblin_ear', count: 1 }],
  archer: [{ id: 'goblin_ear', count: 1 }, { id: 'health_potion', count: 1 }],
  hound: [],
  warden: [
    { id: 'goblin_ear', count: 3 },
    { id: 'health_potion', count: 2 },
    { id: 'warden_plate', count: 1 },
  ],
  brute: [{ id: 'goblin_ear', count: 2 }, { id: 'health_potion', count: 1 }],
  bog: [{ id: 'bog_heart', count: 1 }, { id: 'health_potion', count: 3 }],
  cultist: [{ id: 'herb', count: 2 }, { id: 'health_potion', count: 1 }],
  choir: [{ id: 'choir_bell', count: 1 }, { id: 'health_potion', count: 4 }],
  knight: [{ id: 'health_potion', count: 2 }, { id: 'goblin_ear', count: 1 }],
  ferryman: [{ id: 'ferryman_hook', count: 1 }, { id: 'health_potion', count: 3 }],
  debt: [{ id: 'debt_scale', count: 1 }, { id: 'health_potion', count: 4 }],
  alpha: [{ id: 'herb', count: 2 }, { id: 'health_potion', count: 1 }],
};

type InteractTarget =
  | { kind: 'npc'; npc: NPC }
  | { kind: 'herb'; herb: HerbSpawn }
  | { kind: 'lever' }
  | { kind: 'door'; door: WorldBuilder['doors'][number] }
  | { kind: 'exit' }
  | { kind: 'hearth' }
  | { kind: 'chest' }
  | { kind: 'stash' }
  | { kind: 'shop' }
  | null;

type GameState = 'boot' | 'menu' | 'playing' | 'paused';

/** `?quality=low|medium|high` pins a preset (low-end devices, automated tests). */
function readQualityOverride(): Quality | null {
  try {
    const value = new URLSearchParams(window.location.search).get('quality');
    if (value === 'low' || value === 'medium' || value === 'high') return value;
  } catch {
    /* no location available */
  }
  return null;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Game orchestration: boot sequence, the fixed-timestep loop, interaction
 * dispatch and save/load wiring. Systems stay unaware of each other; everything
 * meets here or on the event bus.
 */
/** The seed this browser last played, so a reload rebuilds the same world. */
function readStoredSeed(): string | null {
  try {
    return localStorage.getItem('eldervale.seed');
  } catch {
    return null;
  }
}

function writeStoredSeed(seed: string): void {
  try {
    localStorage.setItem('eldervale.seed', seed);
  } catch {
    // Private mode: the URL seed still applies for this session.
  }
}

class Game {
  private readonly bus = new EventBus();
  private readonly canvas: HTMLCanvasElement;
  private engine!: Engine;
  private input!: InputManager;
  private assets!: AssetManager;
  private audio!: AudioManager;
  private terrain!: Terrain;
  private world!: WorldBuilder;
  private dayNight!: DayNight;
  private weather!: Weather;
  private combat!: CombatSystem;
  private quests!: QuestSystem;
  private inventory!: InventorySystem;
  private skills!: SkillSystem;

  private hud!: HUD;
  private dialogueUI!: Dialogue;
  private inventoryUI!: InventoryUI;
  private craftingUI!: CraftingUI;
  private skillsUI!: SkillsUI;
  private photoMode = false;
  private readonly bossBar = el('boss-bar');
  private readonly bossName = el('boss-name');
  private readonly bossFill = el('boss-fill');
  /** Recipes the player has held every ingredient for at least once. */
  private readonly knownRecipes = new Set<string>();
  /** Tutorial hints already shown, so each one fires once ever. */
  private readonly seenHints = new Set<string>();
  private waypointArrow: THREE.Mesh | null = null;
  private telegraphs: Record<'slash' | 'sweep' | 'slam', THREE.Mesh> | null = null;
  private waypointPhase = 0;
  /** C-05: the enemy the camera is locked onto, if any. */
  private lockTarget: Enemy | null = null;
  private timerTick = 0;
  private stashUI!: StashUI;
  private shopUI!: ShopUI;
  /** Seconds of cooldown left per hotbar slot. */
  private readonly hotbarCooldown = [0, 0, 0, 0];
  /** E-09: three hounds walk the village after dark and leave at dawn. */
  private nightSpawned = false;
  /** Herbs regrow: the collect quests need far more than the map holds at once. */
  private readonly herbRegrowth = new Map<string, number>();
  /** Killed enemies come back, away from the player, so kill quests stay possible. */
  private readonly enemyRespawns = new Map<string, { at: number; spawn: EnemySpawn }>();
  /** C-11: tracks the fight state so the stinger fires once per engagement. */
  private inCombat = false;
  /** Q-07: seconds left of the current cutscene, 0 when none. */
  private cutsceneTime = 0;
  private wardenSeen = false;
  /** Screen shake and hit-stop, driven by one tier table. */
  private readonly feel = new Feel();
  /**
   * A safety net for the player: if they are trying to move and getting nowhere
   * for six seconds, they are wedged on geometry and no amount of walking will
   * help. Teleport them to the last position they stood on safely.
   */
  private readonly playerStuck = new StuckDetector();
  private stuckTimer = 0;
  private lastSafe = new THREE.Vector3(0, 0.9, 12);
  /** The seed this run is playing, so it can be saved and restored. */
  private seedKey = 'eldervale';
  /** Set once a load has triggered a seed reload, so it cannot loop. */
  private seedReloaded = false;
  /** Boss id we have already warned about, so the toast fires once. */
  private warnedBoss = '';
  private lockRing: THREE.Mesh | null = null;
  /** Snow ritual: three cultists at the north cairn, once per session. */
  private ritual: { started: boolean; done: boolean; ids: Set<string> } = {
    started: false,
    done: false,
    ids: new Set(),
  };
  private questLogUI!: QuestLogUI;
  private menu!: MainMenu;
  private loading!: LoadingScreen;
  private minimap!: Minimap;
  private minimapTick = 0;

  private player: Player | null = null;
  private enemies: Enemy[] = [];
  private npcs: NPC[] = [];

  private state: GameState = 'boot';
  private accumulator = 0;
  private lastTime = 0;
  private autosaveTimer = 0;
  private menuOrbit = 0;
  private frameCount = 0;
  private fpsAccum = 0;
  private fps = 0;
  private statsVisible = false;
  /** Auto quality steps the preset down/up from measured frame time. */
  private autoQuality = readQualityOverride() === null;
  private reducedMotion = false;
  private frameTimeAvg = 16.7;
  private qualityCooldown = 0;
  private sessionTime = 0;
  private currentTarget: InteractTarget = null;
  /** Where the interior exit should put the player back. */
  private lastDoor: { x: number; z: number; yaw: number; index: number } | null = null;
  private activeSlot = 1;
  private killedEnemyIds = new Set<string>();
  private collectedHerbIds = new Set<string>();
  private hadPointerLock = false;
  /** Set when we drop pointer lock on purpose (dialogue, menus). */
  private expectUnlock = false;

  private readonly menuFocus = new THREE.Vector3(0, 0, 0);
  private readonly perfEnabled = new URLSearchParams(window.location.search).has('perf');
  /** ?stats=1 records frame times and lets F2 export them as CSV. */
  private readonly statsCapture = new URLSearchParams(window.location.search).has('stats');
  private readonly frameLog: Array<{ ms: number; calls: number; tris: number; scale: number; quality: string }> = [];
  private perfUpdate = 0;
  private perfRender = 0;
  private perfFrames = 0;

  private readonly settings: GameSettings = {
    volume: DEFAULT_SETTINGS.volume,
    sensitivity: DEFAULT_SETTINGS.sensitivity,
    invertY: DEFAULT_SETTINGS.invertY,
    quality: readQualityOverride() ?? DEFAULT_SETTINGS.quality,
    fov: DEFAULT_SETTINGS.fov,
    brightness: DEFAULT_SETTINGS.brightness,
    hudScale: DEFAULT_SETTINGS.hudScale,
    palette: DEFAULT_SETTINGS.palette,
    reducedMotion: DEFAULT_SETTINGS.reducedMotion,
    shake: DEFAULT_SETTINGS.shake,
    language: DEFAULT_SETTINGS.language,
  };

  private readonly questDefs: QuestsFile['quests'];
  private readonly enemyDefs: EnemyFile;

  constructor() {
    const canvas = document.getElementById('canvas');
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error('missing #canvas');
    this.canvas = canvas;
    this.questDefs = (questsJson as unknown as QuestsFile).quests;
    this.enemyDefs = enemiesJson as unknown as EnemyFile;
  }

  // ------------------------------------------------------------- bootstrap
  async boot(): Promise<void> {
    this.loading = new LoadingScreen();
    this.loading.show();
    this.loading.setProgress(0.05, 'renderer');
    await nextFrame();

    this.engine = new Engine(this.canvas);
    this.input = new InputManager(this.canvas);
    this.audio = new AudioManager();
    this.assets = new AssetManager();
    this.assets.attachRenderer(this.engine.renderer);

    this.loading.setProgress(0.15, 'terrain');
    await nextFrame();

    this.terrain = new Terrain(320, 128);
    this.engine.scene.add(this.terrain.mesh);
    this.engine.scene.add(this.terrain.water);

    this.loading.setProgress(0.3, 'sky');
    await nextFrame();

    this.dayNight = new DayNight(this.engine.scene, 2048);
    this.weather = new Weather(
      this.engine.scene,
      this.terrain,
      (raining) => this.hud.toast(raining ? 'Rain moves in' : 'The rain clears', 'info'),
      () => {
        // Thunder lands a beat after the flash.
        window.setTimeout(() => this.audio.play('thunder'), 320 + Math.random() * 500);
      },
    );

    this.loading.setProgress(0.38, 'assets');
    await this.assets.loadAll((fraction, label) => {
      this.loading.setProgress(0.38 + fraction * 0.32, label);
    });

    this.loading.setProgress(0.72, 'world');
    await nextFrame();

    this.world = new WorldBuilder();
    // A run's seed, in order of authority: the URL, the seed this browser last
    // played, then a stable default. Without the middle step a save made on one
    // layout rebuilt a different world when you pressed Continue — pillars and
    // keepers would move, and could land inside a wall.
    const seedParam = new URLSearchParams(window.location.search).get('seed');
    const storedSeed = readStoredSeed();
    this.seedKey = seedParam ?? storedSeed ?? 'eldervale';
    // Always persist the effective seed, so a later reload with no parameter
    // rebuilds this layout rather than falling back to the default.
    if (seedParam || !storedSeed) writeStoredSeed(this.seedKey);
    this.world.worldSeed = hashSeed(this.seedKey);
    this.world.build(this.terrain, this.dayNight);
    this.buildWaypoint();
    this.buildTelegraph();
    this.buildLockRing();
    this.engine.scene.add(this.world.group);

    this.loading.setProgress(0.86, 'systems');
    await nextFrame();

    this.buildSystemsAndUI();

    this.loading.setProgress(1, 'ready');
    await nextFrame();
    this.loading.hide();

    this.state = 'menu';
    this.menu.showMenu(SaveSystem.hasSave());
    this.showLayoutPreview();
    this.setupMenuCamera();

    this.lastTime = performance.now();
    requestAnimationFrame(this.frame);
  }

  private buildSystemsAndUI(): void {
    this.combat = new CombatSystem(this.engine.scene, this.bus, this.audio);
    // One owner for shake and hit-stop.
    this.combat.onImpact = (tier) => this.feel.impact(tier);
    this.combat.setColliders(this.world.colliders);

    this.inventory = new InventorySystem(this.bus, itemsJson as unknown as ItemsFile, (heal) => {
      this.player?.heal(heal);
    });

    this.quests = new QuestSystem(
      this.bus,
      { quests: this.questDefs },
      {
        giveXp: (amount) => this.player?.addXp(amount),
        giveItem: (id, count) => {
          const added = this.inventory.add(id, count);
          if (added > 0) this.bus.emit('item:collected', { id, count: added });
        },
      },
    );

    this.skills = new SkillSystem(this.bus, skillsJson as unknown as SkillsFile);
    this.bus.on('skills:changed', () => {
      this.player?.setSkillModifiers(this.skills.modifiers());
    });

    this.bus.on('dialogue:closed', () => this.audio.setDucking(false));
    this.setupAlertPropagation();
    this.setupHints();
    // Every panel takes focus when it opens, so a d-pad player is never stranded.
    new FocusManager().start();
    this.setupTouchControls();
    this.hud = new HUD(this.bus);
    this.minimap = new Minimap(
      document.getElementById('minimap') as HTMLCanvasElement,
      document.getElementById('compass') as HTMLCanvasElement,
    );
    this.dialogueUI = new Dialogue(dialogueJson as unknown as DialogueData, this.bus, this.audio);
    // Q-04: a choice can be gated on quest state or a held item.
    this.dialogueUI.setChoiceFilter((choice) => {
      const need = choice.requires;
      if (!need) return true;
      if (need.questDone && !this.quests.isCompleted(need.questDone)) return false;
      if (need.questActive && !this.quests.active.some((q) => q.def.id === need.questActive)) return false;
      if (need.hasItem && this.inventory.countOf(need.hasItem) <= 0) return false;
      if (need.repAtLeast) {
        const [faction, value] = need.repAtLeast.split(':');
        if (!faction || this.quests.standing(faction) < Number(value ?? 0)) return false;
      }
      return true;
    });
    this.shopUI = new ShopUI(
      this.inventory,
      this.bus,
      (faction) => this.quests.standing(faction),
      () => this.hud.setHotbar(this.inventory.toSave(), this.inventory.equipped),
    );
    this.stashUI = new StashUI(this.inventory, this.bus, () => {
      this.hud.setHotbar(this.inventory.toSave(), this.inventory.equipped);
    });
    this.inventoryUI = new InventoryUI(
      this.inventory,
      this.bus,
      this.audio,
      (itemId) => {
        this.player?.setEquipped(itemId);
        this.player?.setBonuses(this.inventory.bonuses());
      },
      () => this.craftingUI.open(),
    );
    this.craftingUI = new CraftingUI(
      this.inventory,
      (recipesJson as unknown as { recipes: Recipe[] }).recipes,
      this.bus,
      this.audio,
      this.knownRecipes,
    );
    this.skillsUI = new SkillsUI(this.skills, this.audio, () => {
      this.player?.setSkillModifiers(this.skills.modifiers());
    });
    this.questLogUI = new QuestLogUI(this.quests, () => this.refreshQuestTracker());

    this.menu = new MainMenu({
      settings: this.settings,
      input: this.input,
      audio: this.audio,
      onNewGame: (slot) => void this.startGame(null, slot),
      onContinue: (slot) => void this.loadSlot(slot),
      onSettingsChanged: (settings) => {
        // A deliberate pick wins over the automatic stepping.
        if (settings.quality !== this.settings.quality) this.autoQuality = false;
        this.applySettings(settings);
      },
      onBindingsChanged: () => this.save(),
    });
    this.menu.setPauseHandlers({
      onResume: () => this.setPaused(false),
      onSave: () => {
        this.save();
        this.hud.toast('Game saved', 'good');
      },
      onQuit: () => this.quitToMenu(),
    });

    this.applySettings(this.settings);

    this.bus.on('inventory:changed', () => {
      this.player?.setBonuses(this.inventory.bonuses());
      this.player?.setWeaponType(this.weaponDamageType());
      this.player?.setWeaponDamage(this.inventory.weaponDamage());
      this.player?.setWeaponProfile(this.inventory.weaponProfile());
      this.player?.setGearVisual(this.inventory.equippedArmourId(), this.inventory.equippedTrinketId());
      this.refreshKnownRecipes();
    });

    this.bus.on('player:damaged', () => this.feel.impact('medium'));
    this.bus.on('enemy:killed', (p) => {
      this.killedEnemyIds.add(p.id);
      const record = this.world.enemySpawns.find((spawn) => spawn.id === p.id);
      // Bosses stay dead; everything else comes back after two minutes.
      if (record && !record.boss) this.enemyRespawns.set(p.id, { at: 120, spawn: record });
      if (p.type === 'warden') this.world.unlockArenaChest();
      if (p.id === 'boss_barrow') {
        this.world.openBarrow();
        this.hud.toast('The seal above drops', 'good');
      }
      this.checkRitualProgress(p.id);
      this.player?.addXp(p.xp);
      // Coin, so the trader has something to take.
      const coin = p.type === 'debt' ? 220 : p.type === 'warden' ? 160 : p.type === 'bog' ? 180 : p.type === 'choir' ? 150 : p.type === 'ferryman' ? 140 : p.type === 'brute' || p.type === 'alpha' ? 30 : p.type === 'knight' ? 25 : 12;
      this.inventory.addGold(coin);
      const drops = DROPS[p.type] ?? [];
      for (const drop of drops) {
        const added = this.inventory.add(drop.id, drop.count);
        if (added > 0) {
          this.bus.emit('item:collected', { id: drop.id, count: added });
          this.hud.toast(`+${added} ${drop.id.replace(/_/g, ' ')}`, 'good');
        }
      }
    });
    this.bus.on('level:up', () => this.audio.play('levelup'));
    this.bus.on('quest:completed', (p) => {
      if (p.id === 'q_vale') {
        this.world.activateShrine();
        this.playCutscene('shrine');
      }
      if (p.id === 'q_watch') this.spawnRiverDebt();
    });

    this.bus.on('quest:completed', () => {
      this.audio.play('quest');
      this.save();
    });
    this.bus.on('player:died', () => {
      this.audio.play('death');
      this.hud.toast('You have fallen. Loading your last save…', 'bad');
      window.setTimeout(() => void this.continueGame(), 2600);
    });
    // Barks: only the nearest enemy gets a subtitle, so a pack does not stack.
    this.bus.on('enemy:bark', (payload) => {
      const player = this.player;
      if (!player) return;
      const enemy = this.enemies.find((e) => e.id === payload.id);
      if (!enemy || enemy.isDead) return;
      if (enemy.position.distanceTo(player.position) > 20) return;
      this.hud.bark(payload.text);
    });
    this.bus.on('quest:updated', () => this.refreshQuestTracker());
    this.bus.on('quest:accepted', () => this.refreshQuestTracker());

    this.canvas.addEventListener('click', () => {
      if (this.state === 'playing' && !this.dialogueUI.isOpen) this.input.requestPointerLock();
    });
    document.addEventListener('pointerlockchange', () => {
      if (this.input.pointerLocked) {
        this.hadPointerLock = true;
        return;
      }
      // Losing the lock is only a pause when the player did it (Esc). Opening a
      // dialogue or the inventory releases it deliberately.
      if (this.expectUnlock) {
        this.expectUnlock = false;
        return;
      }
      if (this.state === 'playing' && this.hadPointerLock && !this.inventoryUI.isOpen) {
        this.hadPointerLock = false;
        this.setPaused(true);
      }
    });
  }

  private weaponDamageType(): 'physical' | 'slash' | 'blunt' | 'fire' | 'frost' {
    const id = this.inventory.equipped;
    return (id ? this.inventory.getDef(id)?.damageType : undefined) ?? 'physical';
  }

  /** Drops pointer lock without triggering the pause-on-unlock rule. */
  private releasePointer(): void {
    if (this.input.pointerLocked) this.expectUnlock = true;
    this.input.exitPointerLock();
  }

  /** Palette swaps the HUD accent colours; reduced motion stops decorative loops. */
  private applyAccessibility(settings: GameSettings): void {
    const palettes: Record<string, { gold: string; teal: string; blood: string }> = {
      default: { gold: '#e8c479', teal: '#4fd1c5', blood: '#d9534f' },
      // Red-green: move the "danger" hue to orange and the "safe" hue to blue.
      deuteranopia: { gold: '#f0b429', teal: '#4cc9f0', blood: '#f3722c' },
      protanopia: { gold: '#ffd166', teal: '#06d6a0', blood: '#ef476f' },
    };
    const palette = palettes[settings.palette] ?? palettes.default!;
    const root = document.documentElement.style;
    root.setProperty('--gold', palette.gold);
    root.setProperty('--teal', palette.teal);
    root.setProperty('--blood', palette.blood);

    document.body.classList.toggle('reduced-motion', settings.reducedMotion);
    this.reducedMotion = settings.reducedMotion;
    // Reduced motion drops the camera shake but keeps the hit-stop: the hit
    // still reads, the picture stops moving.
    this.feel.setReducedMotion(settings.reducedMotion);
    this.feel.setShakeStrength(settings.reducedMotion ? 0 : settings.shake);
    this.minimap?.setPalette(settings.palette);
  }

  /**
   * Hands the menu the current room's pillar positions so the run's layout is
   * visible before you commit to it.
   */
  private showLayoutPreview(): void {
    const pillars: Array<{ x: number; z: number }> = [];
    for (const collider of this.world.colliders) {
      if (!('minX' in collider)) continue;
      const width = collider.maxX - collider.minX;
      const height = collider.maxY - collider.minY;
      if (width > 1.3 || height < 1.5) continue;
      const cx = (collider.minX + collider.maxX) / 2;
      const cz = (collider.minZ + collider.maxZ) / 2;
      if (Math.abs(cx - 62) < 8 && Math.abs(cz + 52) < 8) pillars.push({ x: cx, z: cz });
    }
    this.menu.setLayout(this.seedKey, pillars, { x: 62, z: -52 }, 8);
  }

  private applySettings(settings: GameSettings): void {
    this.settings.volume = settings.volume;
    this.settings.sensitivity = settings.sensitivity;
    this.settings.invertY = settings.invertY;
    this.settings.quality = settings.quality;
    setLocale(settings.language);
    applyI18n();
    this.audio.setVolume(settings.volume);
    void this.loadRecordedSfx();
    this.audio.startAmbience();
    this.audio.startMusic();
    this.audio.startReverb();
    this.input.setSensitivity(settings.sensitivity);
    this.input.setInvertY(settings.invertY);
    this.engine.setQuality(settings.quality);
    // Display: FOV, exposure and HUD scale, all live.
    this.engine.camera.fov = settings.fov;
    this.engine.camera.updateProjectionMatrix();
    this.engine.renderer.toneMappingExposure = settings.brightness;
    document.documentElement.style.setProperty('--hud-scale', String(settings.hudScale));
    this.applyAccessibility(settings);
  }

  // ------------------------------------------------------------- game start
  private async startGame(save: SaveDataV3 | null, slot = 1): Promise<void> {
    this.menu.hideMenu();
    this.menu.hidePause();
    this.menu.closeSlots();
    this.clearEntities();
    this.activeSlot = slot;
    this.state = 'playing';

    const asset = this.assets.createCharacter('player' as CharacterId);

    this.player = new Player(asset, {
      input: this.input,
      bus: this.bus,
      terrain: this.terrain,
      world: this.world,
      camera: this.engine.camera,
      combat: this.combat,
      audio: this.audio,
      groundMeshes: [this.terrain.collisionProxy],
      cameraObstacles: [this.terrain.collisionProxy, ...this.world.cameraObstacles],
    });
    this.engine.scene.add(this.player.root);
    // The shake needs the placed camera pose each frame; without this the
    // offset compounds on frames that run no fixed step.
    this.player.setCameraPlacedHook((camera) => this.feel.captureBase(camera));

    if (!save) {
      // Fresh run: forget previous progress in this session.
      this.killedEnemyIds = new Set();
      this.collectedHerbIds = new Set();
      for (const herb of this.world.herbs) this.world.restoreHerb(herb.id);
      this.quests.reset();
      this.inventory.reset();
      this.inventory.add('rusty_sword', 1);
      this.inventory.add('health_potion', 2);
      this.player.setEquipped('rusty_sword');
      this.skills.reset();
      this.minimap.resetFog();
      this.knownRecipes.clear();
      this.seenHints.clear();
      this.stashUI.fromSave([]);
      this.dayNight.setTime(0.32);
    }

    this.spawnNpcs();
    this.spawnEnemies();

    if (save) {
      this.applySave(save);
      // The quest state only exists after the save is applied, so the gated
      // boss is spawned here rather than beside the static spawn table.
      if (this.quests.isCompleted('q_watch')) this.spawnRiverDebt();
    } else {
      const startX = 0;
      const startZ = 12;
      this.player.snapTo(startX, this.terrain.sampleHeight(startX, startZ) + 0.1, startZ, Math.PI);
    }

    this.combat.setEnemies(this.enemies);
    this.combat.setProjectileTarget(this.player);
    this.combat.setGroundSampler((x, z) => this.terrain.sampleHeight(x, z));
    this.hud.show();
    this.refreshQuestTracker();
    this.refreshMarkers();
    this.hud.setHotbar(this.inventory.toSave(), this.inventory.equipped);
    this.hud.setVitals(
      this.player.hp,
      this.player.maxHp,
      this.player.stamina,
      this.player.maxStamina,
      this.player.xp,
      this.player.xpNext,
      this.player.level,
    );

    this.autosaveTimer = 0;
    this.accumulator = 0;
    this.input.requestPointerLock();
  }

  /** Loads a specific slot; used by the slot picker and the death handler. */
  private async loadSlot(slot: number): Promise<void> {
    const save = SaveSystem.readSlot(slot);

    // A save from another layout: the world was built before this save was read,
    // so the pillars and keepers are wrong for it. Reload once with that seed —
    // guarded, or a save whose seed cannot be honoured would loop forever.
    if (save?.world.seed && save.world.seed !== this.seedKey && !this.seedReloaded) {
      this.seedReloaded = true;
      writeStoredSeed(save.world.seed);
      const url = new URL(window.location.href);
      url.searchParams.set('seed', save.world.seed);
      window.location.replace(url.toString());
      return;
    }
    if (SaveSystem.lastLoadFailed) {
      this.hud.toast('Save unreadable — starting a fresh game', 'bad');
      SaveSystem.clearSlot(slot);
      await this.startGame(null, slot);
      return;
    }
    await this.startGame(save, slot);
    if (save) this.hud.toast(`Loaded slot ${slot}`, 'good');
  }

  /** Death / fallback path: newest slot, or a fresh run when nothing is saved. */
  private async continueGame(): Promise<void> {
    const slot = SaveSystem.latestSlot();
    if (slot === null) {
      await this.startGame(null, 1);
      return;
    }
    await this.loadSlot(slot);
  }

  private clearEntities(): void {
    if (this.player) {
      this.player.dispose();
      this.player = null;
    }
    for (const enemy of this.enemies) enemy.dispose();
    this.enemies = [];
    this.lockTarget = null;
    for (const npc of this.npcs) npc.dispose();
    this.npcs = [];
    this.combat.setEnemies(this.enemies);
  }

  private spawnNpcs(): void {
    for (const spawn of this.world.npcSpawns) {
      const asset = this.assets.createCharacter(spawn.id as CharacterId);
      const npc = new NPC(
        asset,
        { id: spawn.id, name: spawn.name, questGiver: spawn.questGiver, yaw: spawn.yaw },
        this.terrain,
      );
      npc.setPosition(spawn.position.x, spawn.position.y, spawn.position.z);
      npc.root.rotation.y = spawn.yaw;
      this.engine.scene.add(npc.root);
      this.npcs.push(npc);
    }
  }

  private spawnEnemies(): void {
    for (const spawn of this.world.enemySpawns) {
      if (this.killedEnemyIds.has(spawn.id)) continue;
      this.addEnemy(spawn.id, spawn.type, spawn.position.x, spawn.position.y, spawn.position.z, {
        patrolRadius: spawn.patrolRadius,
        patrolRoute: spawn.patrolRoute,
        boss: spawn.boss === true,
        arena: spawn.arena,
      });
    }
  }

  /**
   * Builds one enemy and adds it to the world. Spawn tables use it at boot; the
   * snow ritual uses it at runtime.
   */
  private addEnemy(
    id: string,
    type: EnemySpawnType,
    x: number,
    y: number,
    z: number,
    options: {
      patrolRadius?: number;
      patrolRoute?: Array<{ x: number; z: number }>;
      boss?: boolean;
      arena?: { x: number; z: number; r: number };
    } = {},
  ): Enemy | null {
    const def = this.enemyDefs[type];
    if (!def) return null;
    // E-10: the world keeps pace with the player.
    const curve = difficultyAt(this.player?.level ?? 1);
    const characterId: CharacterId =
      type === 'hound'
        ? 'hound'
        : type === 'warden'
          ? 'warden'
          : type === 'archer'
            ? 'archer'
            : type === 'brute'
              ? 'goblin'
              : type === 'alpha'
                ? 'hound'
                : type === 'bog'
                  ? 'bog'
                  : type === 'cultist'
                    ? 'cultist'
                    : type === 'choir'
                      ? 'choir'
                      : type === 'knight'
                        ? 'knight'
                        : type === 'ferryman'
                          ? 'warden'
                          : type === 'debt'
                            ? 'bog'
                            : 'goblin';
    const asset = this.assets.createCharacter(characterId);
    const enemy = new Enemy(
      asset,
      {
        id,
        type,
        stats: {
          hp: Math.round(def.hp * curve.hp),
          damage: Math.round(def.damage * curve.damage),
          speed: def.speed,
          xp: Math.round(def.xp * curve.xp),
          attackRange: def.attackRange,
          attackCooldown: def.attackCooldown,
          windup: def.windup,
          volley: def.volley,
          resist: def.resist,
        },
        patrolRadius: options.patrolRadius ?? 6,
        patrolRoute: options.patrolRoute,
        boss: options.boss === true,
        ranged: def.ranged === true,
        elite: def.elite === true,
        guard: def.guard === true,
        hybrid: def.hybrid === true,
        arena: options.arena,
      },
      {
        audio: this.audio,
        terrain: this.terrain,
        world: this.world,
        bus: this.bus,
        barks: barksJson as unknown as BarkTable,
        onHitPlayer: (damage, fromX, fromZ, attacker) => {
          if (!this.player) return;
          const result = this.player.takeDamage(damage, fromX, fromZ, attacker);
          if (result === 'parried') attacker.applyPoise(999);
          if (result === 'hit' || result === 'dead') {
            this.combat.damagePlayer();
            this.hud.flashDamage();
          } else if (result === 'blocked') {
            this.combat.damagePlayer();
          }
        },
        spawnProjectile: (origin, direction, damage, speed) => {
          this.combat.fireProjectile(origin, direction, damage, speed);
        },
      },
    );
    enemy.setPosition(x, y, z);
    enemy.setPatrolCenter(x, z);
    this.engine.scene.add(enemy.root);
    this.enemies.push(enemy);
    this.combat.setEnemies(this.enemies);
    return enemy;
  }


  // ------------------------------------------------------------- save/load
  private save(): void {
    if (!this.player) return;
    const thumb = this.captureThumb();
    const data: SaveDataV3 = {
      version: 3,
      ...(thumb ? { thumb } : {}),
      name: SaveSystem.summary(this.activeSlot).name || undefined,
      timestamp: Date.now(),
      player: {
        pos: [this.player.position.x, this.player.position.y, this.player.position.z],
        hp: this.player.hp,
        stamina: this.player.stamina,
        level: this.player.level,
        xp: this.player.xp,
        inventory: this.inventory.toSave(),
        equipped: this.inventory.equipped,
      gold: this.inventory.gold,
        armor: this.inventory.armor,
        trinket: this.inventory.trinket,
      },
      quests: this.quests.toSave(),
      skills: this.skills.toSave(),
      recipes: [...this.knownRecipes],
      stash: this.stashUI.toSave(),
      hints: [...this.seenHints],
      world: {
        seed: this.seedKey,
        timeOfDay: this.dayNight.timeOfDay,
        enemiesKilled: [...this.killedEnemyIds],
        herbsCollected: [...this.collectedHerbIds],
      },
      settings: {
        volume: this.settings.volume,
        sensitivity: this.settings.sensitivity,
        invertY: this.settings.invertY,
        quality: this.settings.quality,
        bindings: this.input.getBindings() as unknown as Record<string, string[]>,
      },
    };
    if (SaveSystem.writeSlot(this.activeSlot, data)) this.bus.emit('game:saved', { at: data.timestamp });
  }

  private applySave(save: SaveDataV3): void {
    if (!this.player) return;

    this.applySettings({
      volume: save.settings.volume,
      sensitivity: save.settings.sensitivity,
      invertY: save.settings.invertY,
      quality: save.settings.quality,
      palette:
        save.settings.palette === 'deuteranopia' || save.settings.palette === 'protanopia'
          ? save.settings.palette
          : 'default',
      reducedMotion: save.settings.reducedMotion === true,
      shake: save.settings.shake ?? DEFAULT_SETTINGS.shake,
      language: save.settings.language === 'hi' ? 'hi' : 'en',
      fov: save.settings.fov ?? DEFAULT_SETTINGS.fov,
      brightness: save.settings.brightness ?? DEFAULT_SETTINGS.brightness,
      hudScale: save.settings.hudScale ?? DEFAULT_SETTINGS.hudScale,
    });
    if (save.settings.bindings) this.input.applyBindings(save.settings.bindings as never);

    this.inventory.fromSave(
      save.player.inventory,
      save.player.equipped,
      save.player.armor ?? null,
      save.player.trinket ?? null,
    );
    this.inventory.gold = save.player.gold ?? 0;
    this.quests.fromSave(save.quests);
    this.skills.fromSave(save.skills ?? { points: 1, unlocked: [] });
    this.knownRecipes.clear();
    for (const id of save.recipes ?? []) this.knownRecipes.add(id);
    this.seenHints.clear();
    for (const key of save.hints ?? []) this.seenHints.add(key);
    this.stashUI.fromSave(save.stash ?? []);

    this.player.hp = Math.max(1, Math.min(this.player.maxHp, save.player.hp));
    this.player.stamina = Math.max(0, Math.min(this.player.maxStamina, save.player.stamina));
    this.player.level = Math.max(1, save.player.level);
    this.player.xp = save.player.xp;
    this.player.xpNext = Math.round(100 * Math.pow(1.35, this.player.level - 1));
    this.player.setEquipped(this.inventory.equipped);
    this.player.setBonuses(this.inventory.bonuses());
    this.player.setWeaponDamage(this.inventory.weaponDamage());
    this.player.setWeaponProfile(this.inventory.weaponProfile());
    this.player.setGearVisual(this.inventory.equippedArmourId(), this.inventory.equippedTrinketId());
    this.player.setSkillModifiers(this.skills.modifiers());
    this.player.setWeaponType(this.weaponDamageType());

    const [x, y, z] = save.player.pos;
    const groundY = this.terrain.sampleHeight(x, z);
    this.player.snapTo(x, Math.max(groundY + 0.1, y), z, Math.PI);

    this.dayNight.setTime(save.world.timeOfDay);

    for (const id of save.world.enemiesKilled) this.killedEnemyIds.add(id);
    for (const id of save.world.herbsCollected) {
      this.collectedHerbIds.add(id);
      this.world.removeHerb(id);
    }

    // Despawn enemies that were killed before the save was written.
    for (const enemy of this.enemies) {
      if (this.killedEnemyIds.has(enemy.id)) {
        enemy.alive = false;
        enemy.root.visible = false;
      }
    }
  }

  // ------------------------------------------------------------- loop
  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);

    const perfStart = this.perfEnabled ? performance.now() : 0;
    const rawDt = Math.min(0.1, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.trackFrameTime(rawDt);
    if (this.statsCapture) this.recordFrame(rawDt);
    this.fpsAccum += rawDt;
    this.frameCount++;
    if (this.fpsAccum >= 0.5) {
      this.fps = this.frameCount / this.fpsAccum;
      this.fpsAccum = 0;
      this.frameCount = 0;
    }

    this.input.update();
    this.engine.resetInfo();

    if (this.state === 'playing' && this.player) {
      this.handleGlobalKeys();

      if (this.state === 'playing') {
        const scaled = rawDt * this.feel.timeScale;
        this.accumulator = Math.min(this.accumulator + scaled, 0.25);
        let steps = 0;
        while (this.accumulator >= STEP && steps < 5) {
          this.fixedUpdate(STEP);
          this.accumulator -= STEP;
          steps++;
        }
        // Feel advances in real time so shake decays and stops end even while
        // the world is slowed.
        this.feel.update(rawDt, this.engine.camera);
        this.renderScene(this.accumulator / STEP, rawDt);
      }
    } else if (this.state === 'menu') {
      this.updateMenuCamera(rawDt);
    } else if (this.state === 'paused' && this.player) {
      // Keep the world visible but frozen while paused.
      this.renderScene(1, 0);
    }

    const updateMs = this.perfEnabled ? performance.now() - perfStart : 0;
    this.engine.render();

    // Read the render stats after the composer has run, so the overlay shows this
    // frame's totals rather than the zeros left by resetInfo().
    if (this.statsVisible) {
      const info = this.engine.renderer.info;
      this.hud.setStatsText(
        `fps ${this.fps.toFixed(0)}\ndraw calls ${info.render.calls}\ntriangles ${info.render.triangles}\n` +
          `geometries ${info.memory.geometries}\ntextures ${info.memory.textures}\n` +
          `render scale ${this.engine.currentRenderScale.toFixed(2)}\n` +
          `p50 ${this.framePercentiles().p50.toFixed(1)} ms · p95 ${this.framePercentiles().p95.toFixed(1)} ms\n` +
          `enemies ${this.enemies.length}`,
      );
    }

    if (this.perfEnabled) {
      this.perfUpdate += updateMs;
      this.perfRender += performance.now() - perfStart - updateMs;
      this.perfFrames++;
      if (this.perfFrames >= 8) {
        const info = this.engine.renderer.info;
        const upd = (this.perfUpdate / this.perfFrames).toFixed(1);
        const ren = (this.perfRender / this.perfFrames).toFixed(1);
        console.info(
          `[perf] update ${upd}ms · render ${ren}ms · calls ${info.render.calls} · tris ${info.render.triangles}`,
        );
        this.perfUpdate = 0;
        this.perfRender = 0;
        this.perfFrames = 0;
      }
    }
  };

  /**
   * Rolling frame-time average drives the quality preset. Thresholds are wide
   * (42 fps down, 100 fps up) with a cooldown so it cannot oscillate.
   */
  private trackFrameTime(rawDt: number): void {
    if (this.state !== 'playing') return;
    this.sessionTime += rawDt;
    // Ignore the first frames: shader compilation dominates them.
    if (this.sessionTime < 3) return;
    this.frameTimeAvg = this.frameTimeAvg * 0.92 + rawDt * 1000 * 0.08;
    this.qualityCooldown -= rawDt;
    if (!this.autoQuality || this.qualityCooldown > 0) return;

    // Ladder: resolution first (cheap, invisible), preset second (visible).
    if (this.frameTimeAvg > 24) {
      if (this.engine.currentRenderScale > 0.55) {
        this.engine.setRenderScale(this.engine.currentRenderScale - 0.1);
        this.qualityCooldown = 2.5;
        return;
      }
      const order: Quality[] = ['low', 'medium', 'high'];
      const index = order.indexOf(this.settings.quality);
      if (index > 0) this.stepQuality(order[index - 1]!, 'lowered');
      return;
    }

    if (this.frameTimeAvg < 10) {
      if (this.engine.currentRenderScale < 1) {
        this.engine.setRenderScale(this.engine.currentRenderScale + 0.05);
        this.qualityCooldown = 4;
        return;
      }
      const order: Quality[] = ['low', 'medium', 'high'];
      const index = order.indexOf(this.settings.quality);
      if (index < order.length - 1) this.stepQuality(order[index + 1]!, 'raised');
    }
  }

  private recordFrame(rawDt: number): void {
    if (this.state !== 'playing') return;
    if (this.frameLog.length >= 12000) return; // ~3 minutes at 60 fps
    const info = this.engine.renderer.info;
    this.frameLog.push({
      ms: Math.round(rawDt * 10000) / 10,
      calls: info.render.calls,
      tris: info.render.triangles,
      scale: Math.round(this.engine.currentRenderScale * 100) / 100,
      quality: this.settings.quality,
    });
  }

  /** F2 — download the captured frame times as CSV for offline analysis. */
  private exportFrameLog(): void {
    if (this.frameLog.length === 0) {
      this.hud.toast('No frames captured — load with ?stats=1', 'bad');
      return;
    }
    const rows = ['index,frame_ms,draw_calls,triangles,render_scale,quality'];
    this.frameLog.forEach((frame, index) => {
      rows.push(`${index},${frame.ms},${frame.calls},${frame.tris},${frame.scale},${frame.quality}`);
    });
    const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `eldervale-frames-${Date.now()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    this.hud.toast(`Exported ${this.frameLog.length} frames`, 'good');
  }

  /** p50 / p95 frame time from the captured window, for the F3 overlay. */
  private framePercentiles(): { p50: number; p95: number } {
    if (this.frameLog.length < 10) return { p50: 0, p95: 0 };
    const sorted = this.frameLog.map((f) => f.ms).sort((a, b) => a - b);
    return {
      p50: sorted[Math.floor(sorted.length * 0.5)] ?? 0,
      p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
    };
  }

  private stepQuality(next: Quality, verb: string): void {
    this.qualityCooldown = 12;
    this.applySettings({ ...this.settings, quality: next });
    this.hud.toast(`Quality ${verb} to ${next} (auto)`, 'info');
  }

  /**
   * Touch controls: the stick drives the movement axis, the four buttons are
   * held actions. Only shown when the device reports a coarse pointer, so a
   * desktop never sees them.
   */
  private setupTouchControls(): void {
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    if (!coarse && !('ontouchstart' in window)) return;

    el('touch').classList.remove('hidden');

    const zone = el('stick-zone');
    const base = el('stick-base');
    const knob = el('stick-knob');
    const RADIUS = 46;
    let pointerId: number | null = null;
    let originX = 0;
    let originY = 0;

    const reset = (): void => {
      pointerId = null;
      knob.style.transform = 'translate(-50%, -50%)';
      this.input.setTouchAxis(0, 0);
    };

    zone.addEventListener('pointerdown', (event) => {
      const rect = base.getBoundingClientRect();
      originX = rect.left + rect.width / 2;
      originY = rect.top + rect.height / 2;
      pointerId = event.pointerId;
      zone.setPointerCapture(event.pointerId);
      event.preventDefault();
    });

    zone.addEventListener('pointermove', (event) => {
      if (pointerId !== event.pointerId) return;
      let dx = event.clientX - originX;
      let dy = event.clientY - originY;
      const len = Math.hypot(dx, dy);
      if (len > RADIUS) {
        dx = (dx / len) * RADIUS;
        dy = (dy / len) * RADIUS;
      }
      knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      // Screen up is negative Y, which is forward.
      this.input.setTouchAxis(dx / RADIUS, -dy / RADIUS);
      event.preventDefault();
    });

    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
      zone.addEventListener(type, (event) => {
        if (pointerId !== null && (event as PointerEvent).pointerId === pointerId) reset();
      });
    }

    const hold = (id: string, action: ActionName): void => {
      const button = el(id);
      const on = (event: Event): void => {
        this.input.setTouchAction(action, true);
        event.preventDefault();
      };
      const off = (event: Event): void => {
        this.input.setTouchAction(action, false);
        event.preventDefault();
      };
      button.addEventListener('pointerdown', on);
      button.addEventListener('pointerup', off);
      button.addEventListener('pointercancel', off);
      button.addEventListener('pointerleave', off);
    };

    hold('btn-attack', 'attack');
    hold('btn-heavy', 'heavy');
    hold('btn-jump', 'jump');
    hold('btn-interact', 'interact');
  }

  /**
   * Photo mode: hides the HUD, stops the player and leaves mouse-look and zoom on
   * the orbit camera so you can frame a shot without the game moving under you.
   */
  /** A small JPEG of the current view, stored with the save. */
  /**
   * A-06: swap in recorded sound effects when a manifest is present. Failure is
   * silent by design — the synthesised set is the shipped default.
   */
  private async loadRecordedSfx(): Promise<void> {
    try {
      const { loadSfxManifest } = await import('./audio/SfxLibrary');
      const { files, available } = await loadSfxManifest();
      if (available) {
        const swapped = this.audio.useRecorded(files);
        this.hud.toast(`Loaded ${swapped} recorded sounds`, 'info');
      }
      // Q-08: recorded dialogue lines, if a voice pack is present.
      const voice = await fetch('audio/vo.json', { cache: 'no-cache' }).catch(() => null);
      if (voice?.ok) {
        const data = (await voice.json()) as { lines?: Array<{ id: string; url: string }> };
        const map = new Map<string, string>();
        for (const line of data.lines ?? []) {
          if (line?.id && line?.url) map.set(line.id, line.url);
        }
        if (map.size > 0) this.dialogueUI.setVoiceLines(map);
      }
    } catch {
      // No pack: keep the synthesis.
    }
  }

  private captureThumb(): string | null {
    // Low quality means low cost: a forced render plus a canvas readback blocks
    // the save on software GL, which is exactly what low quality is for.
    if (this.settings.quality === 'low') return null;
    try {
      this.engine.render();
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 72;
      const context = canvas.getContext('2d');
      if (!context) return null;
      context.drawImage(this.engine.canvas, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.55);
    } catch {
      // A lost context or a blocked canvas is not worth failing a save over.
      return null;
    }
  }

  /** Renders once more, then saves the canvas — no preserveDrawingBuffer needed. */
  private captureScreenshot(): void {
    this.engine.render();
    const url = this.engine.canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = url;
    link.download = `eldervale-${Date.now()}.png`;
    link.click();
    this.hud.toast('Screenshot saved', 'good');
  }

  private setPhotoMode(on: boolean): void {
    if (on === this.photoMode) return;
    this.photoMode = on;
    this.player?.setPhotoMode(on);
    if (on) {
      this.hud.hide();
      el('photo-bar').classList.remove('hidden');
      this.releasePointer();
    } else {
      this.hud.show();
      el('photo-bar').classList.add('hidden');
      this.input.requestPointerLock();
    }
    this.audio.play('ui');
  }

  private handleGlobalKeys(): void {
    const input = this.input;

    if (input.wasPressed('pause')) {
      if (this.dialogueUI.isOpen) {
        this.dialogueUI.close();
      } else if (this.inventoryUI.isOpen) {
        this.inventoryUI.close();
      } else if (this.questLogUI.isOpen) {
        this.questLogUI.close();
      } else if (this.skillsUI.isOpen) {
        this.skillsUI.close();
      } else if (this.photoMode) {
        this.setPhotoMode(false);
      } else if (this.menu.isSettingsOpen) {
        this.menu.closeSettings();
      } else {
        this.setPaused(!this.menu.isPauseOpen);
      }
      return;
    }

    if (input.wasPressed('inventory')) {
      if (this.dialogueUI.isOpen) return;
      this.inventoryUI.toggle();
      if (this.inventoryUI.isOpen) this.releasePointer();
      else this.craftingUI.close();
      this.audio.play('ui');
    }
    if (input.wasPressed('questlog')) {
      if (this.dialogueUI.isOpen) return;
      this.questLogUI.toggle();
      this.audio.play('ui');
    }
    if (input.wasPressed('skills')) {
      if (this.dialogueUI.isOpen) return;
      this.skillsUI.toggle();
      if (this.skillsUI.isOpen) this.releasePointer();
      this.audio.play('ui');
    }
    if (input.wasPressed('photo')) {
      this.setPhotoMode(!this.photoMode);
    }
    if (this.photoMode && input.wasPressed('hidePlayer')) {
      this.player?.toggleHidden();
    }
    if (!this.dialogueUI.isOpen && this.state === 'playing') {
      for (let i = 0; i < 4; i++) {
        if (input.wasPressed(`choice${i + 1}` as ActionName)) this.useHotbarSlot(i);
      }
    }
    if (!el('settings').classList.contains('hidden')) this.menu.pollPadRebind();
    if (this.photoMode && input.wasPressed('screenshot')) {
      this.captureScreenshot();
    }
    if (input.wasPressed('save')) {
      this.save();
      this.hud.toast('Game saved', 'good');
    }
    if (this.statsCapture && input.wasPressed('frameLog')) {
      this.exportFrameLog();
    }
    if (input.wasPressed('stats')) {
      this.statsVisible = this.hud.toggleStats();
    }
  }

  private fixedUpdate(dt: number): void {
    const player = this.player;
    if (!player) return;

    // A dialogue owns the screen: no walking, no swinging while it is open.
    this.input.frozen = this.dialogueUI.isOpen || this.skillsUI.isOpen || this.photoMode;
    player.update(dt);

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const enemy = this.enemies[i];
      if (!enemy) continue;
      enemy.playerTarget.copy(player.position);
      enemy.playerVelocity.copy(player.velocity);
      enemy.playerAlive = player.alive;
      enemy.update(dt);
      if (enemy.canDespawn) {
        enemy.dispose();
        this.enemies.splice(i, 1);
        this.combat.setEnemies(this.enemies);
      }
    }

    for (const npc of this.npcs) npc.update(dt);

    this.combat.update(dt);
    this.world.update(dt, player.position);
    this.dayNight.update(dt, player.position);
    // Weather runs after the day cycle so it can dim the light it just set.
    const fog = this.engine.scene.fog;
    if (fog instanceof THREE.Fog) {
      this.weather.update(dt, player.position, this.dayNight.sun, this.dayNight.hemi, fog);
      this.world.wetness = this.weather.intensity;
      this.world.setCeilingFade(this.engine.camera.position.y);
      this.world.setDungeonZone(this.player?.position.z ?? 0);
      this.audio.setListener(
        this.engine.camera.position.x,
        this.engine.camera.position.y,
        this.engine.camera.position.z,
        this.player?.camYaw ?? 0,
      );
      this.separateEnemies();
      this.updateAmbience(player.position);
      this.updateMusic(player.position);
      this.updateRitual();
      this.quests.update(dt);
      this.updatePlayerStuck(dt);
      this.updateRegrowth(dt);
      this.updateCutscene(dt);
      this.updateNightSpawns();
      for (let i = 0; i < this.hotbarCooldown.length; i++) {
        if (this.hotbarCooldown[i]! > 0) this.hotbarCooldown[i] = Math.max(0, this.hotbarCooldown[i]! - dt);
      }
      if (this.quests.active.some((q) => q.def.timeLimit)) {
        this.timerTick += dt;
        if (this.timerTick >= 1) {
          this.timerTick = 0;
          this.refreshQuestTracker();
        }
      }
    }
    this.terrain.update(dt, this.dayNight.sunDir, this.dayNight.sunColor);

    this.updateInteraction();
    this.updateHud(dt);
    this.updateBossBar();
    this.updateWaypoint(dt);
    this.updateTelegraph();
    this.updateLockOn();
    this.updateMinimap(dt);

    this.autosaveTimer += dt;
    if (this.autosaveTimer >= AUTOSAVE_INTERVAL) {
      this.autosaveTimer = 0;
      this.save();
    }

    this.input.endStep();
  }

  private updateInteraction(): void {
    const player = this.player;
    if (!player) return;

    if (this.dialogueUI.isOpen) {
      this.hud.setPrompt(null);
      if (this.input.wasPressed('interact')) {
        this.dialogueUI.advance();
      } else if (this.input.wasPressed('uiUp')) {
        this.dialogueUI.moveHighlight(-1);
      } else if (this.input.wasPressed('uiDown')) {
        this.dialogueUI.moveHighlight(1);
      } else {
        for (let i = 1; i <= 4; i++) {
          if (this.input.wasPressed(`choice${i}` as ActionName)) {
            this.dialogueUI.pickNumber(i - 1);
            break;
          }
        }
      }
      return;
    }

    let best: InteractTarget = null;
    let bestDist = INTERACT_RANGE;

    for (const npc of this.npcs) {
      const d = npc.position.distanceTo(player.position);
      if (d < npc.talkRadius + 1 && d < bestDist) {
        bestDist = d;
        best = { kind: 'npc', npc };
      }
    }

    for (const herb of this.world.herbs) {
      if (!herb.object.visible) continue;
      const d = herb.position.distanceTo(player.position);
      if (d < 2.2 && d < bestDist) {
        bestDist = d;
        best = { kind: 'herb', herb };
      }
    }

    if (!this.world.lever.opened) {
      const d = this.world.lever.position.distanceTo(player.position);
      if (d < 2.6 && d < bestDist) {
        bestDist = d;
        best = { kind: 'lever' };
      }
    }

    for (const door of this.world.doors) {
      const d = Math.hypot(door.x - player.position.x, door.z - player.position.z);
      if (d < 2.8 && d < bestDist) {
        bestDist = d;
        best = { kind: 'door', door };
      }
    }

    const shop = this.world.shopSpot;
    const shopDist = Math.hypot(shop.x - player.position.x, shop.z - player.position.z);
    if (shopDist < 2.6 && shopDist < bestDist) {
      bestDist = shopDist;
      best = { kind: 'shop' };
    }

    const stash = this.world.stashChest;
    const stashDist = Math.hypot(stash.x - player.position.x, stash.z - player.position.z);
    if (stashDist < 2.4 && stashDist < bestDist) {
      bestDist = stashDist;
      best = { kind: 'stash' };
    }

    const chest = this.world.arenaChest;
    const chestDist = Math.hypot(chest.x - player.position.x, chest.z - player.position.z);
    if (chestDist < 2.4 && chestDist < bestDist && !chest.opened) {
      bestDist = chestDist;
      best = { kind: 'chest' };
    }

    const hearth =
      (this.lastDoor ? this.world.interiors[this.lastDoor.index]?.hearth : null) ?? this.world.interiorHearth;
    const hearthDist = Math.hypot(hearth.x - player.position.x, hearth.z - player.position.z);
    if (hearthDist < 2.6 && hearthDist < bestDist) {
      bestDist = hearthDist;
      best = { kind: 'hearth' };
    }

    if (this.lastDoor) {
      const exit = this.world.interiors[this.lastDoor.index]?.exit ?? this.world.interiorExit;
      const d = Math.hypot(exit.x - player.position.x, exit.z - player.position.z);
      if (d < 2.6 && d < bestDist) {
        bestDist = d;
        best = { kind: 'exit' };
      }
    }

    this.currentTarget = best;

    if (!best) {
      this.hud.setPrompt(null);
      return;
    }

    // A connected pad shows its own face button instead of the E key.
    const glyphs = this.input.glyphSet();
    const kbd =
      glyphs === 'xbox' ? '<kbd>A</kbd> ' : glyphs === 'playstation' ? '<kbd>✕</kbd> ' : '<kbd>E</kbd> ';
    if (best.kind === 'npc') this.hud.setPrompt(kbd + t('prompt.talk', { name: best.npc.displayName }));
    else if (best.kind === 'herb') this.hud.setPrompt(kbd + t('prompt.gather'));
    else if (best.kind === 'door') this.hud.setPrompt(kbd + t('prompt.door', { name: best.door.name }));
    else if (best.kind === 'exit') this.hud.setPrompt(kbd + t('prompt.exit'));
    else if (best.kind === 'hearth') this.hud.setPrompt(kbd + t('prompt.hearth'));
    else if (best.kind === 'stash') this.hud.setPrompt(kbd + t('prompt.stash'));
    else if (best.kind === 'shop') this.hud.setPrompt(kbd + t('prompt.shop'));
    else if (best.kind === 'chest')
      this.hud.setPrompt(kbd + (this.world.arenaChest.unlocked ? t('prompt.chest') : t('prompt.chestLocked')));
    else this.hud.setPrompt(kbd + t('prompt.lever'));

    if (this.input.wasPressed('interact')) this.interact(best);
  }

  private interact(target: InteractTarget): void {
    if (!target) return;

    if (target.kind === 'npc') {
      this.startDialogue(target.npc);
      return;
    }

    if (target.kind === 'herb') {
      const added = this.inventory.add('herb', 1);
      if (added > 0) {
        this.world.removeHerb(target.herb.id);
        this.collectedHerbIds.add(target.herb.id);
        this.herbRegrowth.set(target.herb.id, 75);
        this.bus.emit('item:collected', { id: 'herb', count: added });
        this.audio.play('pickup');
        this.hud.toast('Moonpetal gathered', 'good');
      } else {
        this.hud.toast('Inventory full', 'bad');
      }
      return;
    }

    if (target.kind === 'door') {
      const index = this.world.doors.indexOf(target.door);
      const room = this.world.interiors[Math.max(0, index)] ?? this.world.interiors[0];
      this.lastDoor = { x: target.door.x, z: target.door.z, yaw: target.door.yaw, index: Math.max(0, index) };
      if (room) {
        this.player?.snapTo(room.spawn.x, room.spawn.y, room.spawn.z, Math.PI);
      }
      this.audio.play('door');
      this.hud.toast(`Inside ${target.door.name}`, 'info');
      return;
    }

    if (target.kind === 'shop') {
      this.shopUI.open();
      this.releasePointer();
      this.audio.play('ui');
      return;
    }

    if (target.kind === 'stash') {
      this.stashUI.open();
      this.releasePointer();
      this.audio.play('ui');
      return;
    }

    if (target.kind === 'chest') {
      if (!this.world.openArenaChest()) {
        this.hud.toast('Sealed until the Warden falls', 'bad');
        this.audio.play('ui');
        return;
      }
      const loot: Array<{ id: string; count: number }> = [
        { id: 'health_potion', count: 3 },
        { id: 'iron_sword', count: 1 },
        { id: 'goblin_ear', count: 2 },
      ];
      for (const item of loot) this.inventory.add(item.id, item.count);
      this.audio.play('quest');
      this.hud.toast('The chest opens', 'good');
      this.save();
      return;
    }

    if (target.kind === 'hearth') {
      this.craftingUI.open();
      this.releasePointer();
      this.audio.play('ui');
      return;
    }

    if (target.kind === 'exit') {
      const door = this.lastDoor;
      if (door) {
        // Step out just in front of the door, facing away from the wall.
        this.player?.snapTo(door.x, this.terrain.sampleHeight(door.x, door.z) + 0.1, door.z, door.yaw);
      }
      this.audio.play('door');
      return;
    }

    if (target.kind === 'lever') {
      this.world.openDoor();
      this.audio.play('door');
      this.hud.toast('The sealed door grinds open', 'info');
    }
  }

  private startDialogue(npc: NPC): void {
    this.audio.setDucking(true);
    const giverQuests = this.questDefs.filter((q) => q.giver === npc.dialogueId);
    const turnIn = this.quests.turnInForGiver(npc.dialogueId);
    const available = this.quests.questForGiver(npc.dialogueId);

    // The rule lives in dialogueRouting.ts so it has one home and a test.
    const startNode = chooseStartNode({
      turnIn,
      hasOffer: Boolean(available),
      allComplete: giverQuests.length > 0 && giverQuests.every((q) => this.quests.isCompleted(q.id)),
      hasNode: (nodeId) => this.dialogueUI.hasNode(npc.dialogueId, nodeId),
    });

    this.releasePointer();
    const opened = this.dialogueUI.open(npc.dialogueId, startNode, (_index, choice: DialogueChoice) => {
      if (choice.action === 'accept' && choice.quest) {
        this.quests.accept(choice.quest);
        this.audio.play('quest');
      } else if (choice.action === 'turnin' && choice.quest) {
        this.quests.acknowledge(choice.quest);
        this.audio.play('quest');
      }
      this.refreshMarkers();
      this.refreshQuestTracker();
    });
    if (!opened) this.input.requestPointerLock();
  }

  private updateHud(dt: number): void {
    const player = this.player;
    if (!player) return;
    this.hud.setVitals(
      player.hp,
      player.maxHp,
      player.stamina,
      player.maxStamina,
      player.xp,
      player.xpNext,
      player.level,
    );
    this.hud.update(dt);
    this.dialogueUI.update(dt);
  }

  /**
   * Ground ring that grows under an enemy during its wind-up, so a swing is
   * telegraphed before it lands. One shared mesh: only one attack matters at a
   * time, and the ring follows whichever is furthest through its wind-up.
   */
  /** Thin ring that hovers over the locked enemy. */
  private buildLockRing(): void {
    const geometry = new THREE.RingGeometry(0.3, 0.38, 24);
    geometry.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({ color: 0xffd76a, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    mesh.visible = false;
    mesh.frustumCulled = false;
    this.engine.scene.add(mesh);
    this.lockRing = mesh;
  }

  private buildTelegraph(): void {
    const make = (geometry: THREE.BufferGeometry, colour: number): THREE.Mesh => {
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({
          color: colour,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.engine.scene.add(mesh);
      return mesh;
    };

    // Slash: a thin ring. Sweep: a wide arc. Slam: a filled disc.
    const ring = new THREE.RingGeometry(0.55, 0.72, 28);
    ring.rotateX(-Math.PI / 2);
    const arc = new THREE.RingGeometry(0.3, 0.62, 24, 1, -1.9, 3.8);
    arc.rotateX(-Math.PI / 2);
    const disc = new THREE.CircleGeometry(0.7, 28);
    disc.rotateX(-Math.PI / 2);

    this.telegraphs = {
      slash: make(ring, 0xff5a4a),
      sweep: make(arc, 0xffa14a),
      slam: make(disc, 0xff3a2a),
    };
  }

  /**
   * R locks the nearest enemy ahead, and cycles through the rest on each press.
   * The lock drops on death, on distance, or on a second press with one target.
   */
  private updateLockOn(): void {
    const player = this.player;
    if (!player) return;

    if (this.input.wasPressed('lockOn')) {
      const candidates = this.enemies
        .filter((enemy) => !enemy.isDead && enemy.awake && enemy.position.distanceTo(player.position) < 20)
        .sort((a, b) => a.position.distanceTo(player.position) - b.position.distanceTo(player.position));

      if (candidates.length === 0) {
        this.lockTarget = null;
      } else {
        const index = this.lockTarget ? candidates.indexOf(this.lockTarget) : -1;
        this.lockTarget = candidates[(index + 1) % candidates.length] ?? null;
        this.audio.play('ui');
      }
    }

    if (this.lockTarget && (this.lockTarget.isDead || this.lockTarget.position.distanceTo(player.position) > 24)) {
      this.lockTarget = null;
    }

    const ring = this.lockRing;
    if (this.lockTarget) {
      player.setLockTarget({ x: this.lockTarget.position.x, z: this.lockTarget.position.z });
      if (ring) {
        ring.visible = true;
        ring.position.set(
          this.lockTarget.position.x,
          this.lockTarget.position.y + this.lockTarget.height + 0.25,
          this.lockTarget.position.z,
        );
      }
    } else {
      player.setLockTarget(null);
      if (ring) ring.visible = false;
    }
  }

  private updateTelegraph(): void {
    const shapes = this.telegraphs;
    if (!shapes) return;

    let best: { enemy: Enemy; progress: number } | null = null;
    for (const enemy of this.enemies) {
      if (enemy.state !== 'attack' || enemy.isDead || !enemy.awake) continue;
      const progress = Math.min(1, enemy.attackTimer / Math.max(0.05, enemy.stats.windup));
      if (!best || progress > best.progress) best = { enemy, progress };
    }

    for (const shape of Object.values(shapes)) shape.visible = false;
    if (!best) return;

    const { enemy, progress } = best;
    const shape = shapes[enemy.attackVariant] ?? shapes.slash;
    shape.visible = true;
    shape.position.set(enemy.position.x, enemy.position.y + 0.06, enemy.position.z);
    shape.rotation.y = enemy.root.rotation.y;
    const reach = enemy.stats.attackRange + 0.6;
    // Shrinks inward as the blow lands: the shape closes to the real reach.
    const scale = reach * (1.35 - progress * 0.35);
    shape.scale.set(scale, 1, scale);
    (shape.material as THREE.MeshBasicMaterial).opacity = 0.25 + progress * 0.55;
    // A tiny pulse on the body so the enemy itself reads as winding up.
    if (!this.reducedMotion) enemy.root.scale.setScalar(1 + Math.sin(progress * Math.PI) * 0.04);
  }

  /** A floating chevron over the player's head, aimed at the tracked objective. */
  private buildWaypoint(): void {
    const geometry = new THREE.ConeGeometry(0.16, 0.46, 4);
    // Cone points +Y by default; lay it flat so it points along +Z.
    geometry.rotateX(Math.PI / 2);
    const material = new THREE.MeshStandardMaterial({
      color: 0xffd76a,
      emissive: new THREE.Color(0xffb43a),
      emissiveIntensity: 0.9,
      roughness: 0.4,
      metalness: 0,
      transparent: true,
      opacity: 0.9,
    });
    const arrow = new THREE.Mesh(geometry, material);
    arrow.visible = false;
    arrow.frustumCulled = false;
    this.engine.scene.add(arrow);
    this.waypointArrow = arrow;
  }

  private updateWaypoint(dt: number): void {
    const arrow = this.waypointArrow;
    const player = this.player;
    if (!arrow || !player) return;

    const marker = this.questMarker();
    if (!marker) {
      arrow.visible = false;
      return;
    }

    const dx = marker.x - player.position.x;
    const dz = marker.z - player.position.z;
    const dist = Math.hypot(dx, dz);
    // No arrow for something you are already standing on.
    if (dist < 6 || this.photoMode) {
      arrow.visible = false;
      return;
    }

    this.waypointPhase += dt * 2.4;
    arrow.visible = true;
    arrow.position.set(
      player.position.x,
      player.position.y + 2.35 + (this.reducedMotion ? 0 : Math.sin(this.waypointPhase) * 0.08),
      player.position.z,
    );
    arrow.rotation.y = Math.atan2(dx, dz);
  }

  /**
   * The fifth boss only exists once the far-bank chain is finished: the nets go
   * back in the water and something old comes up with them.
   */
  private spawnRiverDebt(): void {
    if (this.enemies.some((enemy) => enemy.type === 'debt' && !enemy.isDead)) return;
    const site = this.world.debtSite;
    const boss = this.addEnemy(
      'boss_debt',
      'debt',
      site.x,
      this.terrain.sampleHeight(site.x, site.z),
      site.z,
      { patrolRadius: 5, boss: true, arena: { x: site.x, z: site.z, r: 12 } },
    );
    if (!boss) return;
    this.hud.toast('Something surfaces in the water', 'bad');
    this.audio.play('quest');
  }

  /**
   * When the snow is heavy, three cultists begin a ritual at the north cairn.
   * Kill all three for the reward; it runs once per session.
   */
  private updateRitual(): void {
    if (this.ritual.started || this.ritual.done) return;
    if (this.weather.mode !== 'snow' || this.weather.intensity < 0.6) return;

    const site = this.world.ritualSite;
    this.ritual.started = true;
    this.world.setRitualActive(true);
    for (let i = 0; i < 3; i++) {
      const angle = (i / 3) * Math.PI * 2;
      const id = `ritual_cultist_${i}`;
      const enemy = this.addEnemy(
        id,
        'cultist',
        site.x + Math.cos(angle) * 2.4,
        this.terrain.sampleHeight(site.x, site.z),
        site.z + Math.sin(angle) * 2.4,
        { patrolRadius: 4 },
      );
      if (enemy) this.ritual.ids.add(id);
    }
    this.hud.toast('A ritual begins on the north ridge', 'bad');
    this.audio.play('quest');
  }

  private checkRitualProgress(killedId: string): void {
    if (!this.ritual.started || this.ritual.done || !this.ritual.ids.has(killedId)) return;
    this.ritual.ids.delete(killedId);
    if (this.ritual.ids.size > 0) return;

    this.ritual.done = true;
    this.world.setRitualActive(false);
    this.inventory.add('health_potion', 2);
    this.inventory.add('herb', 3);
    this.hud.toast('The ritual breaks — the snow eases', 'good');
    this.audio.play('levelup');
  }

  /**
   * Wind is always present, the river rises as you approach it (it runs east to
   * west at z = 0), and the hearth only speaks up indoors.
   */
  /**
   * Pushes overlapping enemies apart. Pack steering decides where they want to
   * be; this stops them occupying the same square metre once they get there.
   */
  private separateEnemies(): void {
    const list = this.enemies;
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!;
      if (a.isDead) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j]!;
        if (b.isDead) continue;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const min = a.radius + b.radius + 0.25;
        const distance = Math.hypot(dx, dz);
        if (distance > min || distance < 0.0001) continue;
        const push = (min - distance) * 0.5;
        const nx = dx / distance;
        const nz = dz / distance;
        a.position.x -= nx * push;
        a.position.z -= nz * push;
        b.position.x += nx * push;
        b.position.z += nz * push;
      }
    }
  }

  /**
   * Digits 1-4 use the matching hotbar slot. Potions heal and start a cooldown;
   * anything else is ignored, so a weapon slot cannot be "used".
   */
  private useHotbarSlot(slot: number): void {
    if (this.hotbarCooldown[slot]! > 0) return;
    const entry = this.inventory.slots[slot];
    if (!entry) return;
    const def = this.inventory.getDef(entry.id);
    if (!def || def.type !== 'consumable') return;
    if (!this.inventory.use(slot)) return;
    this.hotbarCooldown[slot] = 3;
    this.audio.play('pickup');
    this.hud.setHotbar(this.inventory.toSave(), this.inventory.equipped);
  }

  /**
   * Wedged-player recovery. The stuck detector fires after 0.9 s of trying to
   * move without moving; three of those in a row is a real soft-lock, and the
   * honest fix is to put the player back on the last ground they stood on.
   */
  private updatePlayerStuck(dt: number): void {
    const player = this.player;
    if (!player) return;
    const trying = this.input.isDown('forward') || this.input.isDown('back')
      || this.input.isDown('left') || this.input.isDown('right');
    const stuck = this.playerStuck.update(player.position.x, player.position.z, dt, trying);
    if (stuck) this.stuckTimer += 1;
    if (!trying) this.stuckTimer = 0;

    // Remember somewhere the player is standing cleanly, to come back to.
    if (player.grounded && !stuck && trying) this.lastSafe.copy(player.position);

    if (this.stuckTimer >= 3) {
      this.stuckTimer = 0;
      player.snapTo(this.lastSafe.x, this.lastSafe.y + 0.2, this.lastSafe.z, player.root.rotation.y);
      this.hud.toast('Wedged — moved you back to solid ground', 'bad');
    }
  }

  /**
   * Herbs and enemies come back. Without this the collect and kill quests
   * outnumber the world: six quests ask for 27 moonpetal and the map grows 5.
   */
  private updateRegrowth(dt: number): void {
    for (const [id, remaining] of [...this.herbRegrowth]) {
      const left = remaining - dt;
      if (left > 0) {
        this.herbRegrowth.set(id, left);
        continue;
      }
      this.herbRegrowth.delete(id);
      this.collectedHerbIds.delete(id);
      this.world.restoreHerb(id);
    }

    const player = this.player;
    if (!player) return;
    for (const [id, entry] of [...this.enemyRespawns]) {
      entry.at -= dt;
      if (entry.at > 0) continue;
      const spawn = entry.spawn;
      // Never pop one in beside the player.
      if (Math.hypot(spawn.position.x - player.position.x, spawn.position.z - player.position.z) < 45) continue;
      if (this.enemies.some((e) => e.id === id && !e.isDead)) {
        this.enemyRespawns.delete(id);
        continue;
      }
      this.enemyRespawns.delete(id);
      this.killedEnemyIds.delete(id);
      this.addEnemy(spawn.id, spawn.type, spawn.position.x, spawn.position.y, spawn.position.z, {
        patrolRadius: spawn.patrolRadius,
        patrolRoute: spawn.patrolRoute,
        boss: spawn.boss === true,
        arena: spawn.arena,
      });
    }
  }

  /**
   * Q-07: plays a camera rail and locks input until it finishes. The rails are
   * authored here rather than in data because each one is tied to a beat.
   */
  private playCutscene(name: 'warden_arena' | 'shrine'): void {
    const player = this.player;
    if (!player || player.inCutscene) return;
    const rails = {
      warden_arena: {
        from: new THREE.Vector3(52, 12, -58),
        to: new THREE.Vector3(70, 9.5, -70),
        look: new THREE.Vector3(62, 9, -74),
        duration: 3.2,
      },
      shrine: {
        from: new THREE.Vector3(2, 4.4, 34),
        to: new THREE.Vector3(-1.5, 3.2, 24),
        look: new THREE.Vector3(0, 2.6, 20),
        duration: 3.6,
      },
    } as const;
    const rail = rails[name];
    player.setCutsceneCamera(rail);
    this.cutsceneTime = rail.duration;
    this.input.frozen = true;
  }

  private updateCutscene(dt: number): void {
    if (this.cutsceneTime <= 0) return;
    this.cutsceneTime -= dt;
    if (this.cutsceneTime > 0) return;
    this.cutsceneTime = 0;
    this.player?.setCutsceneCamera(null);
    this.input.frozen = false;
  }

  /**
   * Night spawns: when the sun is down three hounds appear at the village edge;
   * they are removed at dawn rather than killed, so the world keeps a rhythm.
   */
  private updateNightSpawns(): void {
    const night = this.dayNight.isNight;
    if (night === this.nightSpawned) return;

    if (night) {
      // Out past the village edge: night should be tense at the treeline, not
      // in the square where the player starts.
      const spots = [
        { x: 58, z: 44 },
        { x: -56, z: 40 },
      ];
      spots.forEach((spot, index) => {
        this.addEnemy(
          `night_hound_${index}`,
          'hound',
          spot.x,
          this.terrain.sampleHeight(spot.x, spot.z),
          spot.z,
          { patrolRadius: 8 },
        );
      });
      this.nightSpawned = true;
      this.hud.toast('Something moves in the dark', 'bad');
      return;
    }

    for (const enemy of this.enemies.filter((e) => e.id.startsWith('night_hound_'))) {
      enemy.dispose();
      this.engine.scene.remove(enemy.root);
    }
    this.enemies = this.enemies.filter((e) => !e.id.startsWith('night_hound_'));
    this.combat.setEnemies(this.enemies);
    this.nightSpawned = false;
    this.hud.toast('The night things are gone', 'info');
  }

  /** Music follows the room: dungeon, combat, or open air. */
  private updateMusic(position: THREE.Vector3): void {
    const inDungeon = position.x > 46 && position.x < 78 && position.z < -38 && position.z > -90;
    const inArena = Math.hypot(position.x - 62, position.z + 74) < 16 && position.y > 6;
    const fighting = this.enemies.some(
      (enemy) => !enemy.isDead && enemy.awake && enemy.position.distanceTo(position) < 20,
    );
    // C-11: the first aggro of an engagement gets a stinger, not every frame.
    if (fighting !== this.inCombat) {
      this.inCombat = fighting;
      if (fighting) this.audio.play('stinger');
    }
    this.audio.setReverb(inDungeon || inArena ? 1 : 0);
    this.audio.setMusic({
      explore: fighting || inDungeon ? 0 : 1,
      combat: fighting ? 1 : 0,
      dungeon: !fighting && (inDungeon || inArena) ? 1 : 0,
    });
  }

  private updateAmbience(position: THREE.Vector3): void {
    const riverDistance = Math.abs(position.z);
    const river = Math.max(0, 1 - riverDistance / 34);
    const roomIndex = this.world.interiors.findIndex(
      (room) => Math.hypot(room.spawn.x - position.x, room.spawn.z - position.z) < 16,
    );
    const indoors = roomIndex >= 0;
    this.world.placeInteriorLight(roomIndex);
    const shrineFire = Math.hypot(position.x - 0, position.z - 14) < 12 ? 0.5 : 0;
    this.audio.setAmbience({
      wind: 0.6 + this.weather.intensity * 0.4,
      river,
      fire: indoors ? 0.9 : shrineFire,
    });
  }

  /** Shows the nearest awake boss's health above the compass. */
  private updateBossBar(): void {
    const player = this.player;
    if (!player) return;
    let target: Enemy | null = null;
    let best = 34;
    for (const enemy of this.enemies) {
      if (!enemy.boss || !enemy.awake || enemy.isDead) continue;
      const d = enemy.position.distanceTo(player.position);
      if (d < best) {
        best = d;
        target = enemy;
      }
    }

    if (target && target.id !== this.warnedBoss) {
      this.warnedBoss = target.id;
      if ((this.player?.level ?? 1) < 4) {
        this.hud.toast('Under-levelled — guard with the right mouse button', 'bad');
      }
    }

    if (!target) {
      this.bossBar.classList.add('hidden');
      // No awake boss: lift the gate so the arena can be left.
      this.world.setGateClosed(false);
      return;
    }

    // A live boss seals the arena behind you, and the first sight of it gets a
    // rail so the arena reads before the fight starts.
    if (target.type === 'warden') {
      this.world.setGateClosed(true);
      if (!this.wardenSeen) {
        this.wardenSeen = true;
        this.playCutscene('warden_arena');
      }
    }

    this.bossBar.classList.remove('hidden');
    const label = this.enemyDefs[target.type]?.name ?? target.type;
    if (this.bossName.textContent !== label) this.bossName.textContent = label;
    this.bossFill.style.width = `${Math.max(0, (target.hp / target.stats.hp) * 100)}%`;
  }

  /**
   * Shows a one-shot hint the first time its key comes up. The set persists in
   * the save, so a returning player is not taught the same thing twice.
   */
  private hint(key: string, text: string): void {
    if (this.seenHints.has(key)) return;
    this.seenHints.add(key);
    this.hud.toast(text, 'info');
  }

  /** A shout wakes every idle enemy of the same type within earshot. */
  private setupAlertPropagation(): void {
    this.bus.on('enemy:alerted', (event) => {
      for (const enemy of this.enemies) {
        if (enemy.id === event.id || enemy.type !== event.type) continue;
        if (Math.hypot(enemy.position.x - event.x, enemy.position.z - event.z) > 14) continue;
        enemy.alertFromAlly();
      }
    });
  }

  /** Wires the first-run hints to the events that teach each verb. */
  private setupHints(): void {
    this.bus.on('player:attacked', () => this.hint('attack', 'Heavy attack: Q · block with the right mouse button'));
    this.bus.on('player:blocked', () => this.hint('block', 'A block that lands just before the hit is a parry — it staggers'));
    this.bus.on('player:dodged', () => this.hint('dodge', 'Dodging costs stamina and grants a moment of invulnerability'));
    this.bus.on('item:collected', () => this.hint('gather', 'Press I for the bag, K for skills, Tab for quests'));
    this.bus.on('quest:accepted', () => this.hint('quest', 'The tracked quest is pinned in the HUD and marked on the minimap'));
    // A boss is where blocking stops being optional, so it is taught there too.
    this.bus.on('enemy:alerted', () => {
      this.hint(
        'boss',
        'Guard with the right mouse button: a block cuts damage to a fifth, a parry negates it',
      );
    });
  }

  /** A recipe is discovered once every ingredient has been in the bag together. */
  private refreshKnownRecipes(): void {
    const recipes = (recipesJson as unknown as { recipes: Recipe[] }).recipes;
    for (const recipe of recipes) {
      if (this.knownRecipes.has(recipe.id)) continue;
      if (recipe.inputs.every((input) => this.inventory.countOf(input.id) > 0)) {
        this.knownRecipes.add(recipe.id);
        this.hud.toast(t('toast.recipeLearned', { name: recipe.name }), 'good');
      }
    }
  }

  /** Redraw the map at ~10 Hz; it walks the collider list, so not per frame. */
  private updateMinimap(dt: number): void {
    const player = this.player;
    if (!player) return;
    this.minimapTick += dt;
    if (this.minimapTick < 0.1) return;
    this.minimapTick = 0;
    this.minimap.render({
      playerX: player.position.x,
      playerZ: player.position.z,
      playerYaw: player.root.rotation.y,
      camYaw: player.camYaw,
      enemies: this.enemies,
      npcs: this.npcs,
      herbs: this.world.herbs,
      colliders: this.world.colliders,
      marker: this.questMarker(),
    });
  }

  /** Where the tracked objective lives, for the minimap pin. */
  private questMarker(): { x: number; z: number } | null {
    const objective = this.quests.trackedObjective();
    const player = this.player;
    if (!objective || !player) return null;

    if (objective.type === 'talk') {
      const npc = this.npcs.find((n) => n.dialogueId === objective.targetId);
      return npc ? { x: npc.position.x, z: npc.position.z } : null;
    }

    if (objective.type === 'collect') {
      let best: { x: number; z: number } | null = null;
      let bestDist = Infinity;
      for (const herb of this.world.herbs) {
        if (!herb.object.visible) continue;
        const d = herb.position.distanceTo(player.position);
        if (d < bestDist) {
          bestDist = d;
          best = { x: herb.position.x, z: herb.position.z };
        }
      }
      return best;
    }

    let best: { x: number; z: number } | null = null;
    let bestDist = Infinity;
    for (const enemy of this.enemies) {
      if (enemy.isDead || enemy.type !== objective.targetId) continue;
      const d = enemy.position.distanceTo(player.position);
      if (d < bestDist) {
        bestDist = d;
        best = { x: enemy.position.x, z: enemy.position.z };
      }
    }
    return best;
  }

  private renderScene(alpha: number, dt: number): void {
    const player = this.player;
    if (!player) return;
    player.syncVisual(alpha);
    for (const enemy of this.enemies) enemy.syncVisual(alpha);
    for (const npc of this.npcs) npc.syncVisual(alpha);
    if (dt > 0) this.hud.update(dt);
  }

  private refreshQuestTracker(): void {
    // The tracked quest is pinned to the top of the HUD list.
    const ordered = [...this.quests.active].sort((a, b) => {
      const at = a.def.id === this.quests.tracked ? 0 : 1;
      const bt = b.def.id === this.quests.tracked ? 0 : 1;
      return at - bt;
    });
    const entries: TrackerEntry[] = ordered.map((quest) => {
      const left = this.quests.timeLeft(quest.def.id);
      const clock = left === null ? '' : ` · ${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')} left`;
      return {
        title: quest.def.id === this.quests.tracked ? `★ ${quest.def.title}` : quest.def.title,
        detail: this.quests.progressText(quest) + clock,
        done: false,
      };
    });
    this.hud.setQuestTracker(entries);
    if (this.questLogUI.isOpen) this.questLogUI.render();
  }

  private refreshMarkers(): void {
    for (const npc of this.npcs) {
      if (this.quests.turnInForGiver(npc.dialogueId)) npc.setMarker('turnin');
      else if (this.quests.questForGiver(npc.dialogueId)) npc.setMarker('available');
      else npc.setMarker('none');
    }
  }

  // ------------------------------------------------------------- menu state
  private setPaused(paused: boolean): void {
    if (paused) {
      if (this.state !== 'playing') return;
      this.state = 'paused';
      this.menu.showPause();
      this.releasePointer();
      this.bus.emit('game:paused', { paused: true });
    } else {
      if (this.state !== 'paused') return;
      this.state = 'playing';
      this.menu.hidePause();
      this.menu.closeSettings();
      this.lastTime = performance.now();
      this.accumulator = 0;
      this.input.requestPointerLock();
      this.bus.emit('game:paused', { paused: false });
    }
  }

  private quitToMenu(): void {
    this.save();
    this.state = 'menu';
    this.menu.hidePause();
    this.menu.closeSettings();
    this.hud.hide();
    this.dialogueUI.close();
    this.inventoryUI.close();
    this.questLogUI.close();
    this.releasePointer();
    this.clearEntities();
    this.menu.showMenu(SaveSystem.hasSave());
    this.showLayoutPreview();
    this.setupMenuCamera();
  }

  private setupMenuCamera(): void {
    this.menuOrbit = 0;
    const camera = this.engine.camera;
    camera.position.set(26, 16, 34);
    camera.lookAt(0, 2, 0);
  }

  private updateMenuCamera(dt: number): void {
    this.menuOrbit += dt * 0.08;
    const radius = 40;
    const camera = this.engine.camera;
    camera.position.set(Math.sin(this.menuOrbit) * radius, 18, Math.cos(this.menuOrbit) * radius);
    camera.lookAt(0, 2, 0);
    this.dayNight.update(dt, this.menuFocus);
    const fog = this.engine.scene.fog;
    if (fog instanceof THREE.Fog) {
      this.weather.update(dt, this.menuFocus, this.dayNight.sun, this.dayNight.hemi, fog);
    }
    this.terrain.update(dt, this.dayNight.sunDir, this.dayNight.sunColor);
    this.loading.update(dt);
  }
}

// Offline shell: registered only in the production build, and only over http(s).
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .catch(() => undefined);
  });
}

const game = new Game();
// `?debug=1` exposes the game object for automated tests and console poking.
if (new URLSearchParams(window.location.search).has('debug')) {
  (window as unknown as Record<string, unknown>).__eldervale = { game };
}
void game.boot().catch((err) => {
  console.error('[boot] failed', err);
  const pct = document.getElementById('loading-pct');
  if (pct) pct.textContent = 'Failed to start — see console';
});
