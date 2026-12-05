import * as THREE from 'three';
import { Entity, disposeObject, scratch } from './Entity';
import type { CharacterAsset } from '../core/AssetManager';
import type { InputManager } from '../core/InputManager';
import type { EventBus } from '../core/EventBus';
import { WATER_LEVEL, type Terrain } from '../world/Terrain';
import type { WorldBuilder } from '../world/WorldBuilder';
import { damp, smoothFactor } from '../core/smoothing';
import type { CombatSystem } from '../systems/CombatSystem';
import type { AudioManager } from '../audio/AudioManager';
import type { SkillModifiers } from '../systems/SkillSystem';

const EMPTY_SKILL: SkillModifiers = {
  damage: 0,
  heavyDamage: 0,
  staminaMax: 0,
  reduction: 0,
  parryWindow: 0,
  moveSpeed: 0,
  staminaRegen: 0,
  dodgeCooldown: 0,
};

export type PlayerState =
  | 'idle'
  | 'walk'
  | 'run'
  | 'jump'
  | 'attack1'
  | 'attack2'
  | 'hit'
  | 'death'
  | 'block'
  | 'dodge';

/** What a single incoming hit did to the player. */
export type HitResult = 'ignored' | 'blocked' | 'parried' | 'hit' | 'dead';

/** Anything that can be knocked off balance by a parry. */
export interface Staggerable {
  stagger(seconds: number): void;
}

export interface PlayerDeps {
  input: InputManager;
  bus: EventBus;
  terrain: Terrain;
  world: WorldBuilder;
  camera: THREE.PerspectiveCamera;
  combat: CombatSystem;
  audio: AudioManager;
  groundMeshes: THREE.Object3D[];
  cameraObstacles: THREE.Object3D[];
}

const GRAVITY = -25;
const JUMP_VELOCITY = 8;
const WALK_SPEED = 3.4;
const RUN_SPEED = 6.6;
const ACCEL = 16;
const MAX_SLOPE = THREE.MathUtils.degToRad(45);
const CAPSULE_RADIUS = 0.35;
const CAPSULE_HEIGHT = 1.8;
/** Low lips up to this height are climbed instead of blocking the player. */
const STEP_HEIGHT = 0.35;

const WEAPON_DAMAGE: Record<string, number> = {
  fists: 6,
  rusty_sword: 12,
  iron_sword: 20,
};

/** Attack timeline, in seconds from the start of the swing. */
const ATTACK_WINDUP = 0.12;
const ATTACK_TOTAL = 0.5;
const COMBO_WINDOW_START = 0.18;
const COMBO_WINDOW_END = 0.46;

/** Dodge roll: 0.45 s of travel, 0.35 s of i-frames, 20 stamina, 0.6 s cooldown. */
const ROLL_DURATION = 0.45;
const ROLL_SPEED = 9.5;
const ROLL_IFRAMES = 0.35;
const ROLL_STAMINA = 20;
const ROLL_COOLDOWN = 0.6;

/**
 * Third-person player controller.
 *
 * Root motion is off: movement is integrated here and the AnimationMixer is
 * driven purely as a visual state machine (idle/walk/run/jump/attack/hit/death)
 * with 0.15 s crossfades and 0.08 s for attacks.
 */
export class Player extends Entity {
  /** Base 100 plus whatever the armour adds. */
  maxHp = 100;
  /** Last gear HP bonus, so a level-up can recompute the ceiling without gear. */
  private bonusHpCache = 0;
  /** Base 100 plus the Guard branch. */
  maxStamina = 100;
  private bonusDamage = 0;
  private damageReduction = 0;
  private staminaBonus = 0;
  private skill = { ...EMPTY_SKILL };
  private weaponType: 'physical' | 'slash' | 'blunt' | 'fire' | 'frost' = 'slash';
  private readonly baseStamina = 100;
  hp = 100;
  stamina = 100;
  level = 1;
  xp = 0;
  xpNext = 100;
  equipped: string | null = 'rusty_sword';
  invulnerableUntil = 0;

  state: PlayerState = 'idle';
  grounded = false;
  blocking = false;
  private blockStartedAt = 0;
  private rollTime = 0;
  private readonly rollDir = new THREE.Vector2();
  private dodgeCooldown = 0;
  camYaw = 0;
  /** When set, the camera and the body turn to keep this point centred. */
  private lockTarget: { x: number; z: number } | null = null;
  camPitch = 0.22;
  /** Look-ahead: distance the camera leads the player, and the direction it leads. */
  private leadDistance = 0;
  private readonly leadDir = new THREE.Vector3(0, 0, 1);
  camDistance = 6;

  private readonly deps: PlayerDeps;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<PlayerState, THREE.AnimationAction>();
  private currentAction: THREE.AnimationAction | null = null;
  private currentState: PlayerState | null = null;
  private attackTime = 0;
  private attackQueued = false;
  /** A press that arrived too late for the combo, replayed when the swing ends. */
  private attackBuffered = false;
  private attackDidHit = false;
  private stateTimer = 0;
  private staminaCooldown = 0;
  private readonly ray = new THREE.Raycaster();
  /** Counts ground raycasts, so the broad phase can be shown to work. */
  groundRaycasts = 0;
  private readonly look = { x: 0, y: 0 };
  private readonly weaponAnchor = new THREE.Object3D();
  private weaponMesh: THREE.Mesh | null = null;
  private readonly groundRayOrigin = new THREE.Vector3();
  private readonly groundRayDir = new THREE.Vector3(0, -1, 0);
  private readonly camTarget = new THREE.Vector3();
  private readonly camDesired = new THREE.Vector3();
  private readonly camOffset = new THREE.Vector3();
  private smoothedCamDistance = 6;
  /** Distance walked since the last footstep, in metres. */
  private stepDistance = 0;
  private weaponDamage = 0;
  private weaponProfile = { windup: 0.12, total: 0.5, range: 2.3, damageScale: 1 };
  /** Seconds left to riposte after a parry; a hit in this window doubles. */
  private riposteWindow = 0;
  /** Q-07: while a cutscene runs, the camera follows these instead of the player. */
  private cutscene: { from: THREE.Vector3; to: THREE.Vector3; look: THREE.Vector3; t: number; duration: number } | null =
    null;
  /** Seconds left winded after stamina hits zero. */
  private exhausted = 0;
  private photoMode = false;
  private gearMeshes: THREE.Mesh[] = [];
  private gearKey = '';
  private readonly freeCamPos = new THREE.Vector3();
  private freeCamYaw = 0;
  private freeCamPitch = 0;

  constructor(asset: CharacterAsset, deps: PlayerDeps) {
    super('player');
    this.deps = deps;
    this.radius = CAPSULE_RADIUS;
    this.height = CAPSULE_HEIGHT;

    this.root.add(asset.root);
    this.root.name = 'player';
    this.mixer = new THREE.AnimationMixer(asset.root);

    for (const clip of asset.clips) {
      const action = this.mixer.clipAction(clip);
      action.enabled = true;
      this.actions.set(clip.name as PlayerState, action);
    }
    this.mixer.addEventListener('finished', this.onActionFinished);

    const forearm = asset.root.getObjectByName('forearmR');
    if (forearm) {
      this.weaponAnchor.position.set(0, -0.24, 0.05);
      forearm.add(this.weaponAnchor);
      this.setEquipped('rusty_sword');
    }

    this.setState('idle');
  }

  // ------------------------------------------------------------- equipment
  setEquipped(itemId: string | null): void {
    this.equipped = itemId;
    if (this.weaponMesh) {
      this.weaponAnchor.remove(this.weaponMesh);
      this.weaponMesh.geometry.dispose();
      (this.weaponMesh.material as THREE.Material).dispose();
      this.weaponMesh = null;
    }
    if (!itemId) return;

    const length = itemId === 'iron_sword' ? 1.05 : 0.85;
    const bladeColor = itemId === 'iron_sword' ? 0xcfd8e2 : 0x9a8f80;
    const blade = new THREE.BoxGeometry(0.07, length, 0.02);
    blade.translate(0, length / 2, 0);
    const guard = new THREE.BoxGeometry(0.26, 0.05, 0.05);
    const grip = new THREE.BoxGeometry(0.05, 0.18, 0.05);
    grip.translate(0, -0.1, 0);

    // Merge by hand: three small boxes are cheaper than another import.
    const positions: number[] = [];
    const normals: number[] = [];
    for (const geo of [blade, guard, grip]) {
      const pos = geo.getAttribute('position');
      const nor = geo.getAttribute('normal');
      const index = geo.getIndex();
      const push = (i: number): void => {
        positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
        normals.push(nor.getX(i), nor.getY(i), nor.getZ(i));
      };
      if (index) for (let i = 0; i < index.count; i++) push(index.getX(i));
      else for (let i = 0; i < pos.count; i++) push(i);
      geo.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));

    const material = new THREE.MeshStandardMaterial({
      color: bladeColor,
      metalness: 0.55,
      roughness: 0.42,
    });
    const mesh = new THREE.Mesh(merged, material);
    mesh.rotation.x = Math.PI * 0.5; // point the blade out of the fist
    mesh.castShadow = true;
    this.weaponAnchor.add(mesh);
    this.weaponMesh = mesh;
  }

  /** Weapon damage from the item data, so a crafted blade is not a downgrade. */
  setWeaponDamage(damage: number): void {
    this.weaponDamage = damage;
  }

  /** Light weapons swing faster and shorter, heavy ones slower and wider. */
  setWeaponProfile(profile: { windup: number; total: number; range: number; damageScale: number }): void {
    this.weaponProfile = profile;
  }

  /**
   * Per-level growth. Without it the enemy curve (E-10: +7 % health and +5 %
   * damage a level) outpaces a player whose stats only move with gear, and the
   * game gets harder as you level — the exact inversion the RPG reference warns
   * about. Growth is deliberately smaller than the enemy curve so gear and
   * skills still matter, and larger than nothing so levelling is felt.
   */
  private get levelBonusDamage(): number {
    return (this.level - 1) * 2;
  }

  private get levelBonusHp(): number {
    return (this.level - 1) * 8;
  }

  get attackDamage(): number {
    const fromData = this.weaponDamage > 0 ? this.weaponDamage : 0;
    const base =
      (fromData || (WEAPON_DAMAGE[this.equipped ?? 'fists'] ?? WEAPON_DAMAGE.fists!)) +
      this.bonusDamage +
      this.levelBonusDamage;
    return Math.round(base * (1 + this.skill.damage));
  }

  /** Applied next to the equipment bonuses; the two never overwrite each other. */
  setSkillModifiers(mods: SkillModifiers): void {
    this.skill = mods;
    const nextMax = this.baseStamina + mods.staminaMax;
    if (nextMax !== this.maxStamina) {
      this.maxStamina = nextMax;
      this.stamina = Math.min(this.stamina, this.maxStamina);
    }
  }

  /** Swaps the orbit camera for a free-flying one. */
  setPhotoMode(on: boolean): void {
    this.photoMode = on;
    if (!on) return;
    this.freeCamPos.copy(this.deps.camera.position);
    this.freeCamYaw = this.camYaw;
    this.freeCamPitch = this.camPitch;
  }

  /**
   * Equipped gear is visible: armour becomes a plate on the chest bone (so it
   * follows the animation), trinkets a small glow at the belt. Rebuilt only when
   * the combination changes.
   */
  setGearVisual(armourId: string | null, trinketId: string | null): void {
    const key = `${armourId ?? ''}|${trinketId ?? ''}`;
    if (key === this.gearKey) return;
    this.gearKey = key;

    // Detach and free whatever was there. The meshes hang off bones, so a
    // single parent each — remove from that parent, then dispose.
    for (const mesh of this.gearMeshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      const material = mesh.material as THREE.Material | THREE.Material[];
      if (Array.isArray(material)) material.forEach((m) => m.dispose());
      else material.dispose();
    }
    this.gearMeshes = [];
    if (!armourId && !trinketId) return;

    const chest = this.root.getObjectByName('chest') ?? this.root;
    const hips = this.root.getObjectByName('hips') ?? this.root;

    const ARMOUR: Record<string, { colour: number; bulk: number }> = {
      leather_vest: { colour: 0x6b4a2a, bulk: 1.1 },
      warden_plate: { colour: 0x8a8f96, bulk: 1.22 },
    };
    const TRINKET: Record<string, number> = {
      tooth_charm: 0xe8e0c0,
      bog_heart: 0x6fa88a,
      choir_bell: 0xbfe6ff,
    };

    if (armourId && ARMOUR[armourId]) {
      const spec = ARMOUR[armourId];
      const plate = new THREE.Mesh(
        new THREE.BoxGeometry(0.42 * spec.bulk, 0.34 * spec.bulk, 0.3 * spec.bulk),
        new THREE.MeshStandardMaterial({ color: spec.colour, roughness: 0.7, metalness: 0.25 }),
      );
      plate.position.set(0, 0.06, 0.02);
      plate.castShadow = true;
      chest.add(plate);
      this.gearMeshes.push(plate);

      // Plate shoulders read as armour at gameplay distance.
      if (armourId === 'warden_plate') {
        for (const side of [-1, 1]) {
          const pad = new THREE.Mesh(
            new THREE.BoxGeometry(0.2, 0.12, 0.26),
            new THREE.MeshStandardMaterial({ color: spec.colour, roughness: 0.6, metalness: 0.35 }),
          );
          pad.position.set(side * 0.26, 0.14, 0);
          chest.add(pad);
          this.gearMeshes.push(pad);
        }
      }
    }

    if (trinketId && TRINKET[trinketId] !== undefined) {
      const colour = TRINKET[trinketId];
      const bead = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.07, 0),
        new THREE.MeshStandardMaterial({
          color: colour,
          emissive: new THREE.Color(colour),
          emissiveIntensity: 0.7,
          roughness: 0.35,
        }),
      );
      bead.position.set(0, -0.02, 0.16);
      hips.add(bead);
      this.gearMeshes.push(bead);
    }
  }

  toggleHidden(): void {
    this.root.visible = !this.root.visible;
  }

  setWeaponType(type: 'physical' | 'slash' | 'blunt' | 'fire' | 'frost'): void {
    this.weaponType = type;
  }

  /** Applies the totals from the equipped armour and trinket. */
  setBonuses(bonuses: { maxHp: number; damage: number; reduction: number; stamina: number }): void {
    this.bonusHpCache = bonuses.maxHp;
    const nextMax = 100 + bonuses.maxHp + this.levelBonusHp;
    if (nextMax !== this.maxHp) {
      const ratio = this.maxHp > 0 ? this.hp / this.maxHp : 1;
      this.maxHp = nextMax;
      this.hp = Math.min(this.maxHp, Math.max(1, Math.round(ratio * nextMax)));
    }
    this.bonusDamage = bonuses.damage;
    this.damageReduction = bonuses.reduction;
    this.staminaBonus = bonuses.stamina;
  }

  // ------------------------------------------------------------- animation
  private setState(next: PlayerState, fade = 0.15): void {
    if (this.currentState === next) return;
    const action = this.actions.get(next);
    if (!action) return;

    const oneShot =
      next === 'attack1' || next === 'attack2' || next === 'hit' || next === 'death' || next === 'jump';
    action.reset();
    action.enabled = true;
    action.setEffectiveWeight(1);
    action.setEffectiveTimeScale(1);
    if (oneShot) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    } else {
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
    }

    if (this.currentAction && this.currentAction !== action) {
      action.crossFadeFrom(this.currentAction, fade, true);
    }
    action.play();
    this.currentAction = action;
    this.currentState = next;
    this.state = next;
  }

  private readonly onActionFinished = (event: { action: THREE.AnimationAction }): void => {
    const name = event.action.getClip().name as PlayerState;
    if (name === 'death') return;
    if (name === 'attack1' || name === 'attack2') {
      // A late press waits here: the clip usually ends before the timer branch
      // in update() gets to spend it.
      if (this.attackBuffered) {
        this.attackBuffered = false;
        this.attackQueued = false;
        this.beginAttack('attack1');
        return;
      }
      if (this.attackQueued) {
        this.attackQueued = false;
        this.beginAttack('attack2');
      } else {
        this.setState(this.locomotionState());
      }
      return;
    }
    if (name === 'hit' || name === 'jump') this.setState(this.locomotionState());
  };

  /** WASD flies, Space rises, Shift sinks, mouse looks. No collision, by design. */
  private updateFreeCamera(dt: number): void {
    const input = this.deps.input;
    input.consumeLook(scratch.v2);
    const look = scratch.v2;
    this.freeCamYaw -= look.x;
    this.freeCamPitch = THREE.MathUtils.clamp(this.freeCamPitch + look.y, -1.3, 1.3);
    input.consumeZoom();

    const axis = input.rawAxis;
    const speed = input.isDown('sprint') ? 14 : 7;
    const forwardX = -Math.sin(this.freeCamYaw);
    const forwardZ = -Math.cos(this.freeCamYaw);
    const rightX = Math.cos(this.freeCamYaw);
    const rightZ = -Math.sin(this.freeCamYaw);

    this.freeCamPos.x += (forwardX * axis.y + rightX * axis.x) * speed * dt;
    this.freeCamPos.z += (forwardZ * axis.y + rightZ * axis.x) * speed * dt;
    if (input.isDown('jump')) this.freeCamPos.y += speed * dt;
    if (input.isDown('block')) this.freeCamPos.y -= speed * dt;

    this.deps.camera.position.copy(this.freeCamPos);
    this.deps.camera.rotation.set(this.freeCamPitch, this.freeCamYaw, 0, 'YXZ');
  }

  private locomotionState(): PlayerState {
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.blocking && this.grounded) return 'block';
    if (!this.grounded) return 'jump';
    if (speed > RUN_SPEED * 0.72) return 'run';
    if (speed > 0.35) return 'walk';
    return 'idle';
  }

  // ------------------------------------------------------------- combat
  private beginAttack(which: 'attack1' | 'attack2'): void {
    this.attackTime = 0;
    this.attackDidHit = false;
    this.setState(which, 0.08);
    this.deps.audio.play('swing');
    this.deps.bus.emit('player:attacked', { heavy: which === 'attack2' });
    this.spendStamina(which === 'attack1' ? 10 : 16);
  }

  private startRoll(wishX: number, wishZ: number, wishLen: number): void {
    this.attackBuffered = false;
    if (wishLen > 0.1) this.rollDir.set(wishX, wishZ);
    else this.rollDir.set(Math.sin(this.root.rotation.y), Math.cos(this.root.rotation.y));
    this.rollDir.normalize();
    this.deps.bus.emit('player:dodged', {});
    this.rollTime = ROLL_DURATION;
    this.dodgeCooldown = ROLL_COOLDOWN * (1 - this.skill.dodgeCooldown);
    this.stamina = Math.max(0, this.stamina - ROLL_STAMINA);
    this.staminaCooldown = 1;
    this.invulnerableUntil = performance.now() / 1000 + ROLL_IFRAMES;
    this.blocking = false;
    this.setState('dodge', 0.06);
    this.deps.audio.play('jump');
  }

  private spendStamina(amount: number): void {
    this.stamina = Math.max(0, this.stamina - amount);
    this.staminaCooldown = 1;
    // Running dry winds you: no sprint, no swing, slower recovery.
    if (this.stamina <= 0 && this.exhausted <= 0) {
      this.exhausted = 1.6;
      this.deps.bus.emit('player:exhausted', {});
      this.deps.bus.emit('toast', { text: 'Exhausted — catch your breath', kind: 'bad' });
    }
  }

  /** Q-07: hands the camera to a rail. Pass null to give it back. */
  setCutsceneCamera(
    rail: { from: THREE.Vector3; to: THREE.Vector3; look: THREE.Vector3; duration: number } | null,
  ): void {
    this.cutscene = rail ? { ...rail, t: 0 } : null;
  }

  /**
   * Called by the game after the camera has been placed each frame, so the shake
   * offset rides on a known base instead of compounding.
   */
  private onCameraPlaced: ((camera: THREE.PerspectiveCamera) => void) | null = null;

  setCameraPlacedHook(hook: (camera: THREE.PerspectiveCamera) => void): void {
    this.onCameraPlaced = hook;
  }

  /** True while a cutscene owns the camera. */
  get inCutscene(): boolean {
    return this.cutscene !== null;
  }

  /** Seconds left on the riposte window, 0 when closed. */
  get riposteTime(): number {
    return Math.max(0, this.riposteWindow);
  }

  /** True while winded; the HUD tints the stamina bar with this. */
  get isExhausted(): boolean {
    return this.exhausted > 0;
  }

  /**
   * One incoming hit. Blocking a frontal blow cuts damage to 20 % and spends
   * stamina; a parry (within 0.25 s of raising guard) negates it and staggers the
   * attacker; running out of stamina mid-block breaks the guard.
   */
  takeDamage(amount: number, fromX: number, fromZ: number, attacker?: Staggerable): HitResult {
    const now = performance.now() / 1000;
    if (now < this.invulnerableUntil || this.state === 'death') return 'ignored';

    // Armour reduces the blow before block or parry maths.
    const totalReduction = Math.min(0.75, this.damageReduction + this.skill.reduction);
    const incoming = Math.max(1, Math.round(amount * (1 - totalReduction)));

    const dx = fromX - this.position.x;
    const dz = fromZ - this.position.z;
    const len = Math.hypot(dx, dz) || 1;
    const facingX = Math.sin(this.root.rotation.y);
    const facingZ = Math.cos(this.root.rotation.y);
    const frontal = (dx * facingX + dz * facingZ) / len > 0.1;

    if (this.blocking && frontal) {
      if (now - this.blockStartedAt <= 0.25 + this.skill.parryWindow) {
        this.invulnerableUntil = now + 0.3;
        attacker?.stagger(0.9);
        this.deps.audio.play('parry');
        this.deps.bus.emit('toast', { text: 'Parried', kind: 'good' });
        this.deps.bus.emit('player:blocked', { parried: true });
        // C-01: a parry opens a riposte window.
        this.riposteWindow = 1.2;
        return 'parried';
      }

      const cost = amount * 1.6;
      if (this.stamina >= cost) {
        this.stamina -= cost;
        this.staminaCooldown = 1.2;
        const absorbed = Math.max(1, Math.round(incoming * 0.2));
        this.hp = Math.max(0, this.hp - absorbed);
        this.invulnerableUntil = now + 0.25;
        this.deps.bus.emit('player:damaged', { amount: absorbed, hp: this.hp, maxHp: this.maxHp });
        this.deps.audio.play('block');
        if (this.hp <= 0) {
          this.die();
          return 'dead';
        }
        this.deps.bus.emit('player:blocked', { parried: false });
        return 'blocked';
      }

      // Guard break: no stamina left, the full blow lands.
      this.stamina = 0;
      this.blocking = false;
      this.deps.bus.emit('toast', { text: 'Guard broken', kind: 'bad' });
    }

    this.invulnerableUntil = now + 0.4;
    this.hp = Math.max(0, this.hp - incoming);
    this.deps.bus.emit('player:damaged', { amount: incoming, hp: this.hp, maxHp: this.maxHp });
    this.deps.audio.play('hurt');

    if (this.hp <= 0) {
      this.die();
      return 'dead';
    }

    this.setState('hit', 0.08);
    this.stateTimer = 0.36;

    // Knockback away from the attacker.
    this.velocity.x += (dx / len) * 4;
    this.velocity.z += (dz / len) * 4;
    return 'hit';
  }

  heal(amount: number): void {
    this.hp = Math.min(this.maxHp, this.hp + amount);
    this.deps.bus.emit('player:healed', { amount });
  }

  addXp(amount: number): void {
    this.xp += amount;
    this.deps.bus.emit('xp:gained', { amount, total: this.xp });
    while (this.xp >= this.xpNext) {
      this.xp -= this.xpNext;
      this.level += 1;
      this.xpNext = Math.round(this.xpNext * 1.35);
      // Levelling raises the ceiling; keep the same HP ratio as a gear swap does,
      // and heal the difference so the reward is felt immediately.
      const nextMax = 100 + this.bonusHpCache + this.levelBonusHp;
      if (nextMax > this.maxHp) {
        this.hp = Math.min(nextMax, this.hp + (nextMax - this.maxHp));
        this.maxHp = nextMax;
      }
      this.deps.bus.emit('level:up', { level: this.level });
      this.deps.bus.emit('toast', { text: `Level ${this.level}!`, kind: 'good' });
    }
  }

  private die(): void {
    this.setState('death', 0.1);
    this.alive = false;
    this.deps.bus.emit('player:died', { reason: 'slain' });
    this.deps.audio.play('death');
  }

  // ------------------------------------------------------------- main loop
  override update(dt: number): void {
    this.prevPosition.copy(this.position);

    if (this.state === 'death') {
      this.velocity.set(0, 0, 0);
      this.mixer.update(dt);
      return;
    }

    this.handleLook();
    this.handleTimers(dt);
    this.handleMovement(dt);
    this.handleActions();

    this.mixer.update(dt);
    this.syncAnimSpeed();
    this.updateCamera(dt);
  }

  private handleLook(): void {
    this.deps.input.consumeLook(this.look);
    this.camYaw -= this.look.x;
    this.camPitch = THREE.MathUtils.clamp(this.camPitch + this.look.y, -0.35, 1.15);

    const zoom = this.deps.input.consumeZoom();
    if (zoom !== 0) this.camDistance = THREE.MathUtils.clamp(this.camDistance + zoom * 0.6, 2.6, 9.5);
  }

  private handleTimers(dt: number): void {
    if (this.stateTimer > 0) {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0 && (this.state === 'hit' || this.state === 'attack1' || this.state === 'attack2')) {
        this.setState(this.locomotionState(), 0.12);
      }
    }

    if (this.dodgeCooldown > 0) this.dodgeCooldown -= dt;
    if (this.rollTime === 0 && this.state === 'dodge') this.setState(this.locomotionState(), 0.12);

    if (this.exhausted > 0) this.exhausted -= dt;
    if (this.riposteWindow > 0) this.riposteWindow -= dt;
    if (this.staminaCooldown > 0) this.staminaCooldown -= dt;
    else if (this.exhausted <= 0 && this.stamina < this.maxStamina) {
      const regen = 22 * (1 + this.staminaBonus + this.skill.staminaRegen);
      this.stamina = Math.min(this.maxStamina, this.stamina + regen * dt);
    }

    if (this.state === 'attack1' || this.state === 'attack2') {
      this.attackTime += dt;
      if (!this.attackDidHit && this.attackTime >= this.weaponProfile.windup) {
        this.attackDidHit = true;
        this.resolveSwing();
      }
      // Attack buffering: a press any time after the wind-up queues the next
      // swing. The combo window still decides whether it chains cleanly; a late
      // press still lands instead of being eaten.
      if (this.deps.input.wasPressed('attack') && this.attackTime > this.weaponProfile.windup) {
        if (this.state === 'attack1') this.attackQueued = true;
        else this.attackBuffered = true;
      }
      if (this.attackTime > this.weaponProfile.total + 0.12) {
        if (this.attackBuffered) {
          this.attackBuffered = false;
          this.attackQueued = false;
          this.beginAttack('attack1');
        } else {
          this.setState(this.locomotionState(), 0.12);
        }
      }
    }
  }

  private resolveSwing(): void {
    const forward = scratch.v1.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    const heavy = this.state === 'attack2';
    const hits = this.deps.combat.playerSwing({
      origin: this.position,
      forward,
      range: heavy ? this.weaponProfile.range + 0.3 : this.weaponProfile.range,
      halfAngle: heavy ? 1.15 : 0.95,
      // A riposte doubles the swing and spends the window.
      damage: Math.round(
        this.attackDamage *
          this.weaponProfile.damageScale *
          (heavy ? 1.5 * (1 + this.skill.heavyDamage) : 1) *
          (this.riposteWindow > 0 ? 2 : 1),
      ),
      damageType: this.weaponType,
      heavy,
      knockback: heavy ? 6.5 : 3.2,
    });
    // Quests can ask for a riposte, so the swing announces when one landed.
    if (hits > 0 && this.riposteWindow > 0) this.deps.bus.emit('player:riposte', {});
  }

  private handleMovement(dt: number): void {
    const input = this.deps.input;
    const attacking = this.state === 'attack1' || this.state === 'attack2';
    const stunned = this.state === 'hit';

    // Camera-relative basis: forward is where the camera looks (flattened).
    const fwdX = -Math.sin(this.camYaw);
    const fwdZ = -Math.cos(this.camYaw);
    const rightX = Math.cos(this.camYaw);
    const rightZ = -Math.sin(this.camYaw);

    let wishX = fwdX * input.moveAxis.y + rightX * input.moveAxis.x;
    let wishZ = fwdZ * input.moveAxis.y + rightZ * input.moveAxis.x;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1e-3) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    // Guard up while the button is held: slow shuffle, no sprint, no attacks.
    const wasBlocking = this.blocking;
    this.blocking =
      input.isDown('block') &&
      this.grounded &&
      !attacking &&
      !stunned &&
      this.rollTime === 0 &&
      this.state !== 'death' &&
      this.stamina > 1;
    if (this.blocking && !wasBlocking) this.blockStartedAt = performance.now() / 1000;

    // Dodge: a short burst with i-frames, in the wish direction (or facing).
    // C-02: a dodge can cancel attack recovery once the swing has landed, so a
    // whiffed heavy is not a death sentence.
    const canCancelAttack =
      attacking && this.attackDidHit && this.attackTime > this.weaponProfile.windup + 0.05;
    if (
      input.wasPressed('dodge') &&
      this.grounded &&
      (!attacking || canCancelAttack) &&
      !stunned &&
      this.dodgeCooldown <= 0 &&
      this.stamina >= ROLL_STAMINA
    ) {
      if (canCancelAttack) {
        this.attackQueued = false;
        this.attackBuffered = false;
      }
      this.startRoll(wishX, wishZ, wishLen);
    }

    const wantsSprint =
      !this.blocking && input.isDown('sprint') && wishLen > 0.1 && this.stamina > 4 && this.exhausted <= 0;
    const speedScale = attacking ? 0.25 : this.blocking ? 0.35 : 1;
    const skillSpeed = 1 + this.skill.moveSpeed;
    const targetSpeed = stunned ? 0 : wantsSprint ? RUN_SPEED * skillSpeed : WALK_SPEED * speedScale * skillSpeed;

    if (wantsSprint) this.spendStamina(13 * dt);

    if (this.rollTime > 0) {
      // Roll owns horizontal velocity; it decays from ROLL_SPEED to about half.
      this.rollTime = Math.max(0, this.rollTime - dt);
      const progress = 1 - this.rollTime / ROLL_DURATION;
      const speed = ROLL_SPEED * (1 - progress * 0.5);
      this.velocity.x = this.rollDir.x * speed;
      this.velocity.z = this.rollDir.y * speed;
    } else {
      const accel = this.grounded ? ACCEL : ACCEL * 0.35;
      const targetVX = wishX * targetSpeed;
      const targetVZ = wishZ * targetSpeed;
      this.velocity.x += (targetVX - this.velocity.x) * Math.min(1, accel * dt);
      this.velocity.z += (targetVZ - this.velocity.z) * Math.min(1, accel * dt);
    }

    // Face the movement direction (or the camera when attacking).
    if (this.rollTime > 0) {
      this.root.rotation.y = Math.atan2(this.rollDir.x, this.rollDir.y);
    } else if (attacking || stunned) {
      this.root.rotation.y = this.camYaw + Math.PI;
    } else if (wishLen > 0.1) {
      const targetYaw = Math.atan2(wishX, wishZ);
      this.root.rotation.y = angleLerp(this.root.rotation.y, targetYaw, Math.min(1, 12 * dt));
    }

    // Jump + gravity.
    if (!input.frozen && this.grounded && input.wasPressed('jump')) {
      this.velocity.y = JUMP_VELOCITY;
      this.grounded = false;
      this.setState('jump', 0.1);
      this.deps.audio.play('jump');
    }
    this.velocity.y = Math.max(-40, this.velocity.y + GRAVITY * dt);

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    this.position.y += this.velocity.y * dt;

    // Step up: a low lip is climbed rather than treated as a wall. The probe runs
    // before the push-out so we accept the position at the higher Y instead of
    // being ejected backwards by the collider we are standing on.
    if (this.grounded && this.velocity.y <= 0.01) {
      const stepTop = this.deps.world.probeStep(
        this.position.x,
        this.position.z,
        this.radius,
        this.position.y,
        STEP_HEIGHT,
      );
      if (stepTop !== null) {
        this.position.y = stepTop;
        this.velocity.y = 0;
      }
    }

    this.deps.world.resolveCollision(
      this.position,
      this.radius,
      this.position.y,
      this.position.y + this.height,
      STEP_HEIGHT,
    );

    this.snapToGround();
    this.applySlopeSlide(dt);

    // Re-clamp after sliding so a slope cannot push us into a wall.
    this.deps.world.resolveCollision(
      this.position,
      this.radius,
      this.position.y,
      this.position.y + this.height,
      STEP_HEIGHT,
    );

    // The river is not swimmable: step back unless we are on the bridge.
    if (
      !this.deps.world.isOnBridge(this.position.x, this.position.z) &&
      this.deps.terrain.sampleHeight(this.position.x, this.position.z) < WATER_LEVEL - 0.35
    ) {
      this.position.x = this.prevPosition.x;
      this.position.z = this.prevPosition.z;
      this.velocity.x = 0;
      this.velocity.z = 0;
    }

    if (this.state !== 'hit' && this.state !== 'attack1' && this.state !== 'attack2' && this.state !== 'dodge') {
      const next = this.locomotionState();
      if (next !== this.state) this.setState(next, this.blocking ? 0.1 : 0.15);
    }

    this.root.position.copy(this.position);
    this.tickFootsteps(dt);
  }

  /** Emits a footstep every stride while grounded, pitched by surface. */
  private tickFootsteps(dt: number): void {
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    if (!this.grounded || speed < 0.6) {
      // Keep a little of the run-up so the first step after stopping is quick.
      this.stepDistance = Math.min(this.stepDistance, 0.8);
      return;
    }
    this.stepDistance += speed * dt;
    const stride = speed > RUN_SPEED * 0.7 ? 2.15 : 1.7;
    if (this.stepDistance < stride) return;
    this.stepDistance = 0;
    this.deps.audio.playFootstep(this.deps.world.surfaceAt(this.position.x, this.position.z));
  }

  /**
   * Ground query. The terrain is analytic; the raycast exists only for props, so
   * a broad phase over the collider list skips it whenever nothing solid is
   * within reach — which is most of the map.
   */
  private snapToGround(): void {
    let groundY = this.deps.terrain.sampleHeight(this.position.x, this.position.z);

    if (this.deps.world.hasPropNear(this.position.x, this.position.z, 2.4)) {
      this.groundRayOrigin.set(this.position.x, this.position.y + 1.0, this.position.z);
      this.ray.set(this.groundRayOrigin, this.groundRayDir);
      this.ray.far = 2.2;
      this.groundRaycasts++;
      const hits = this.ray.intersectObjects(this.deps.groundMeshes, false);
      if (hits.length > 0 && hits[0]) groundY = Math.max(groundY, hits[0].point.y);
    }

    // Crates, ledges and door frames are solid on top, not just at the sides.
    const support = this.deps.world.supportHeight(
      this.position.x,
      this.position.z,
      this.radius,
      this.position.y,
      0.45,
    );
    if (support !== null) groundY = Math.max(groundY, support);

    if (this.position.y <= groundY + 0.02 && this.velocity.y <= 0.01) {
      this.position.y = groundY;
      this.velocity.y = 0;
      if (!this.grounded && this.state === 'jump') this.setState(this.locomotionState(), 0.1);
      this.grounded = true;
    } else {
      this.grounded = false;
    }
  }

  /** Above 45° the ground pushes you downhill instead of holding you up. */
  private applySlopeSlide(dt: number): void {
    if (!this.grounded) return;
    const slope = this.deps.terrain.slopeAt(this.position.x, this.position.z);
    if (slope <= MAX_SLOPE) return;

    const normal = this.deps.terrain.sampleNormal(this.position.x, this.position.z, scratch.v2);
    // Horizontal component of the surface normal points uphill; slide downhill.
    const strength = Math.min(1, (slope - MAX_SLOPE) / MAX_SLOPE) * 14;
    this.velocity.x += -normal.x * strength * dt;
    this.velocity.z += -normal.z * strength * dt;
  }

  private handleActions(): void {
    const input = this.deps.input;
    if (input.frozen) return;
    if (this.state === 'hit') return;
    if (this.state === 'attack1' || this.state === 'attack2') return;
    if (this.blocking) return;

    // Winded means you cannot run; it must not mean you cannot defend yourself.
    if (input.wasPressed('attack') && this.stamina >= 8) this.beginAttack('attack1');
    else if (input.wasPressed('heavy') && this.stamina >= 14) this.beginAttack('attack2');
  }

  private syncAnimSpeed(): void {
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    const walk = this.actions.get('walk');
    const run = this.actions.get('run');
    if (walk) walk.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / WALK_SPEED, 0.65, 1.7));
    if (run) run.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / RUN_SPEED, 0.7, 1.4));
  }

  // ------------------------------------------------------------- camera
  /** Lock-on: hold a point in front of the camera. Pass null to release. */
  setLockTarget(target: { x: number; z: number } | null): void {
    // Only a fresh lock counts, not the per-frame refresh of an existing one.
    if (target && !this.lockTarget) this.deps.bus.emit('player:locked', {});
    this.lockTarget = target;
  }

  private updateCamera(dt: number): void {
    if (this.cutscene) {
      const rail = this.cutscene;
      rail.t = Math.min(1, rail.t + dt / rail.duration);
      // Ease in and out so the rail does not start with a jerk.
      const eased = rail.t * rail.t * (3 - 2 * rail.t);
      this.deps.camera.position.lerpVectors(rail.from, rail.to, eased);
      this.deps.camera.lookAt(rail.look);
      this.onCameraPlaced?.(this.deps.camera);
      if (rail.t >= 1) this.cutscene = null;
      return;
    }
    if (this.lockTarget) {
      // Ease the yaw toward the target instead of snapping, so the camera
      // swings like a camera and not like a turret.
      const dx = this.lockTarget.x - this.position.x;
      const dz = this.lockTarget.z - this.position.z;
      const want = Math.atan2(-dx, -dz);
      let delta = want - this.camYaw;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      this.camYaw += delta * Math.min(1, 7 * dt);
    }
    if (this.photoMode) {
      this.updateFreeCamera(dt);
      return;
    }
    const camera = this.deps.camera;
    this.camTarget.set(this.position.x, this.position.y + 1.5, this.position.z);

    const cosPitch = Math.cos(this.camPitch);
    this.camOffset.set(
      Math.sin(this.camYaw) * cosPitch,
      Math.sin(this.camPitch),
      Math.cos(this.camYaw) * cosPitch,
    );

    // Pull the camera in when geometry sits between it and the player.
    let allowed = this.camDistance;
    this.ray.set(this.camTarget, this.camOffset);
    this.ray.far = this.camDistance + 0.4;
    const hits = this.ray.intersectObjects(this.deps.cameraObstacles, false);
    if (hits.length > 0 && hits[0]) allowed = Math.max(1.1, hits[0].distance - 0.35);

    // Snap in immediately, ease back out — avoids the camera lagging through walls.
    this.smoothedCamDistance =
      allowed < this.smoothedCamDistance
        ? allowed
        : THREE.MathUtils.lerp(this.smoothedCamDistance, allowed, Math.min(1, 6 * dt));

    // Look-ahead: lead the direction of travel, eased toward its goal so a
    // direction flip does not snap the camera across the player.
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    const leadTarget = speed > 0.6 ? Math.min(2.2, speed * 0.32) : 0;
    this.leadDistance = damp(this.leadDistance, leadTarget, 6, dt);
    if (speed > 0.6) {
      this.leadDir.set(this.velocity.x / speed, 0, this.velocity.z / speed);
    }
    this.camTarget.addScaledVector(this.leadDir, this.leadDistance);

    this.camDesired.copy(this.camTarget).addScaledVector(this.camOffset, this.smoothedCamDistance);
    const minY = this.deps.terrain.sampleHeight(this.camDesired.x, this.camDesired.z) + 0.6;
    if (this.camDesired.y < minY) this.camDesired.y = minY;

    // Frame-rate-independent follow: `1 - exp(-rate * dt)` converges the same at
    // 30 and 144 fps, where a fixed `lerp(a, b, 14 * dt)` is floatier at low fps
    // and snappier at high. Rate 14 keeps the camera close without lag.
    camera.position.lerp(this.camDesired, smoothFactor(14, dt));
    camera.lookAt(this.camTarget);
    // The shake rides on this pose; without it the offset compounds.
    this.onCameraPlaced?.(camera);
  }

  /** Teleports without the camera interpolation fighting it (used on load). */
  snapTo(x: number, y: number, z: number, yaw: number): void {
    this.setPosition(x, y, z);
    this.velocity.set(0, 0, 0);
    this.camYaw = yaw;
    this.smoothedCamDistance = this.camDistance;
    this.root.rotation.y = yaw + Math.PI;
    this.updateCamera(1);
  }

  override dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    super.dispose();
  }
}

/** Shortest-path angle interpolation in radians. */
function angleLerp(from: number, to: number, t: number): number {
  let delta = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return from + delta * t;
}
