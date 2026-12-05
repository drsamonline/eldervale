import * as THREE from 'three';
import { Entity, scratch } from './Entity';
import type { CharacterAsset } from '../core/AssetManager';
import type { Terrain } from '../world/Terrain';
import type { WorldBuilder } from '../world/WorldBuilder';
import { StuckDetector, hasLineOfSight } from '../world/perception';
import type { EventBus } from '../core/EventBus';

export type EnemyState = 'patrol' | 'alert' | 'chase' | 'attack' | 'stagger' | 'dead';

/** Scratch target used by the pack steering, so it allocates nothing. */
const scratchTarget = new THREE.Vector3();

export interface EnemyStats {
  /** Arrows per shot; >1 fires a spread. */
  volley?: number;
  /** Bigger, tougher, worth more. */
  elite?: boolean;
  /** Damage multipliers per element: 1.5 = weak to it, 0.6 = resists it. */
  resist?: { slash?: number; blunt?: number; fire?: number; frost?: number };
  /** Carries a shield: frontal hits are mostly absorbed unless staggered. */
  guard?: boolean;
  /** Fights at range, then closes to melee once bloodied. */
  hybrid?: boolean;
  hp: number;
  damage: number;
  speed: number;
  xp: number;
  attackRange: number;
  attackCooldown: number;
  windup: number;
}

export type BarkSituation = 'spot' | 'hurt' | 'lose' | 'kill';
export type BarkTable = Record<string, Partial<Record<BarkSituation, string[]>>>;

export interface EnemyDeps {
  audio?: {
    play(name: 'growl' | 'death_cry' | 'swing'): void;
    playAt(name: 'growl' | 'death_cry' | 'swing', x: number, y: number, z: number): void;
  };
  terrain: Terrain;
  world: WorldBuilder;
  bus: EventBus;
  onHitPlayer: (damage: number, fromX: number, fromZ: number, attacker: Enemy) => void;
  barks?: BarkTable;
  spawnProjectile: (origin: THREE.Vector3, direction: THREE.Vector3, damage: number, speed: number) => void;
}

const ALERT_RANGE = 8;
const LOSE_RANGE = 22;
/** Line of sight is re-checked this often, not every frame. */
const SIGHT_INTERVAL = 0.18;

/**
 * Goblin FSM: PATROL → ALERT → CHASE → ATTACK → STAGGER → DEAD.
 *
 * Transitions are driven by distance to the player and a small timer per state;
 * the attack has a telegraphed wind-up so the player can step out of range.
 */
export class Enemy extends Entity {
  readonly type: string;
  readonly stats: EnemyStats;
  /** Player state is pushed in each step to avoid a hard reference. */
  playerTarget = new THREE.Vector3();
  playerAlive = true;

  hp: number;
  state: EnemyState = 'patrol';
  readonly boss: boolean;
  /** Mutable: a hybrid boss drops the bow and closes to melee at half health. */
  ranged: boolean;
  /** Bosses sleep until the player steps into their arena. */
  awake = true;
  /** Player velocity, pushed in each step, used to lead ranged shots. */
  playerVelocity = new THREE.Vector3();
  private readonly arena: { x: number; z: number; r: number } | null;
  /** Read by the HUD to pick the telegraph shape. */
  attackVariant: 'slash' | 'sweep' | 'slam' = 'slash';
  private attackCount = 0;
  /** Boss only: 1 → 2 → 3 as health drops, each phase faster and longer-reaching. */
  bossPhase = 1;
  /** Elites are bigger, tougher and worth more. */
  readonly elite: boolean;
  private burnTime = 0;
  private burnDps = 0;
  private slowTime = 0;
  private slowFactor = 1;
  private voiceCooldown = 0;
  /** Barks are throttled harder than voice: one every few seconds, not one a hit. */
  private barkCooldown = 0;
  /** Poise pool; bosses take far more to break. */
  private poise = 40;
  private maxPoise = 40;
  /**
   * Seconds left on a poise break. Distinct from the 0.35 s hit flinch, which
   * every hit causes — only a broken guard opens a shield.
   */
  private poiseBroken = 0;
  /** Pack behaviour: hounds flank, goblins form a line, everyone else charges. */
  private packRole: 'flank' | 'line' | 'charge' = 'charge';
  /** -1..1 offset that keeps pack members from sharing a lane. */
  private packOffset = 0;
  private shouted = false;
  /** True when this enemy carries a shield; see absorbs(). */
  private guard = false;
  private hybrid = false;
  private closedToMelee = false;
  /** Which way an archer is circling; flips every couple of seconds. */
  private strafeDir = 1;
  private strafeTimer = 0;

  private readonly deps: EnemyDeps;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private currentAction: THREE.AnimationAction | null = null;
  private readonly patrolCenter = new THREE.Vector3();
  private readonly patrolTarget = new THREE.Vector3();
  private readonly patrolRadius: number;
  private readonly patrolRoute: Array<{ x: number; z: number }> | null;
  private patrolIndex = 0;
  private stateTimer = 0;
  /** Public so the HUD can read wind-up progress for the telegraph ring. */
  attackTimer = 0;
  private cooldown = 0;
  private didDamage = false;
  private readonly healthBar: THREE.Sprite;
  private healthBarTimer = 0;
  private deathTimer = 0;

  constructor(
    asset: CharacterAsset,
    opts: {
      id: string;
      type: string;
      stats: EnemyStats;
      patrolRadius: number;
      boss?: boolean;
      ranged?: boolean;
      elite?: boolean;
      arena?: { x: number; z: number; r: number };
      /** Authored patrol loop; when present the enemy walks it instead of wandering. */
      patrolRoute?: Array<{ x: number; z: number }>;
      guard?: boolean;
      hybrid?: boolean;
    },
    deps: EnemyDeps,
  ) {
    super(opts.id);
    this.type = opts.type;
    this.stats = opts.stats;
    this.hp = opts.stats.hp;
    this.boss = opts.boss === true;
    this.ranged = opts.ranged === true;
    this.elite = opts.elite === true;
    this.arena = opts.arena ?? null;
    this.awake = this.arena === null;
    this.maxPoise = this.boss ? 140 : this.elite ? 70 : opts.type === 'knight' ? 60 : 40;
    this.poise = this.maxPoise;
    this.guard = opts.guard === true;
    // A stable per-enemy offset so a pack spreads out without any coordination.
    let hash = 0;
    for (let i = 0; i < opts.id.length; i++) hash = (hash * 31 + opts.id.charCodeAt(i)) % 997;
    this.packOffset = (hash / 997) * 2 - 1;
    this.packRole =
      opts.type === 'hound' || opts.type === 'alpha'
        ? 'flank'
        : opts.type === 'goblin' || opts.type === 'brute'
          ? 'line'
          : 'charge';
    this.hybrid = opts.hybrid === true;
    this.radius = this.boss ? 0.75 : this.elite ? 0.55 : 0.42;
    this.height = this.boss ? 2.6 : this.elite ? 1.9 : 1.5;
    if (this.elite) asset.root.scale.multiplyScalar(1.22);
    this.deps = deps;
    this.patrolRadius = opts.patrolRadius;
    this.patrolRoute = opts.patrolRoute && opts.patrolRoute.length > 1 ? opts.patrolRoute : null;

    this.root.add(asset.root);
    this.mixer = new THREE.AnimationMixer(asset.root);
    for (const clip of asset.clips) this.actions.set(clip.name, this.mixer.clipAction(clip));
    this.mixer.addEventListener('finished', this.onFinished);

    this.healthBar = this.buildHealthBar();
    this.healthBar.position.set(0, this.boss ? 3.4 : 2.1, 0);
    if (this.boss) this.healthBar.scale.set(2.2, 0.4, 1);
    this.healthBar.visible = false;
    this.root.add(this.healthBar);

    this.play('idle', 0);
  }

  private buildHealthBar(): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 12;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(0.9, 0.17, 1);
    return sprite;
  }

  private redrawHealthBar(): void {
    const texture = this.healthBar.material.map as THREE.CanvasTexture;
    const canvas = texture.image as HTMLCanvasElement;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pct = Math.max(0, this.hp / this.stats.hp);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = pct > 0.5 ? '#7ec96b' : pct > 0.25 ? '#e8c479' : '#e0574f';
    ctx.fillRect(1, 1, (canvas.width - 2) * pct, canvas.height - 2);
    texture.needsUpdate = true;
  }

  private play(name: string, fade = 0.15): void {
    const action = this.actions.get(name);
    if (!action || action === this.currentAction) return;
    const oneShot = name === 'attack1' || name === 'hit' || name === 'death';
    action.reset();
    action.enabled = true;
    action.setEffectiveWeight(1);
    if (oneShot) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    } else {
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
    }
    if (this.currentAction) action.crossFadeFrom(this.currentAction, fade, true);
    action.play();
    this.currentAction = action;
  }

  /**
   * The attack clip is cosmetic: the FSM owns the timing, because a slow wind-up
   * (archer 0.55 s, Warden 0.75 s) outlasts the 0.5 s swing and a clip-driven
   * transition would cancel the shot before it fired.
   */
  private readonly onFinished = (event: { action: THREE.AnimationAction }): void => {
    void event;
  };

  // Boss phases shorten the wind-up, speed up the walk and lengthen the reach so
  // the same attack reads differently as the fight goes on.
  private get effSpeed(): number {
    const slow = this.slowTime > 0 ? this.slowFactor : 1;
    return this.stats.speed * (1 + 0.22 * (this.bossPhase - 1)) * slow;
  }

  private get effWindup(): number {
    return this.stats.windup * (1 - 0.16 * (this.bossPhase - 1));
  }

  private get effCooldown(): number {
    return this.stats.attackCooldown * (1 - 0.24 * (this.bossPhase - 1));
  }

  private get effRange(): number {
    return this.stats.attackRange + (this.boss ? 0.7 * (this.bossPhase - 1) : 0);
  }

  /** Wakes the boss the first time the player enters the arena. */
  private checkArena(playerPos: THREE.Vector3): void {
    if (this.awake || !this.arena) return;
    const d = Math.hypot(playerPos.x - this.arena.x, playerPos.z - this.arena.z);
    if (d > this.arena.r) return;
    // Vertical gate: standing under the platform is not entering the arena.
    if (Math.abs(playerPos.y - this.position.y) > 3.5) return;
    this.awake = true;
    this.deps.bus.emit('toast', { text: 'The Warden wakes', kind: 'bad' });
  }

  /**
   * Each phase unlocks another attack. Phase 1 slashes, phase 2 adds a wide
   * sweep and the occasional slam, phase 3 alternates slam and sweep.
   */
  private pickAttackVariant(): void {
    if (!this.boss) {
      this.attackVariant = 'slash';
      return;
    }
    this.attackCount++;
    if (this.bossPhase === 1) this.attackVariant = 'slash';
    else if (this.bossPhase === 2) this.attackVariant = this.attackCount % 3 === 0 ? 'slam' : 'sweep';
    else this.attackVariant = this.attackCount % 2 === 0 ? 'slam' : 'sweep';
  }

  private get variantWindup(): number {
    const base = this.effWindup;
    if (this.attackVariant === 'slam') return base * 1.25;
    if (this.attackVariant === 'sweep') return base * 0.9;
    return base;
  }

  private get variantRange(): number {
    const base = this.effRange;
    if (this.attackVariant === 'sweep') return base + 1.2;
    if (this.attackVariant === 'slam') return base + 1.6;
    return base;
  }

  private get variantDamage(): number {
    const base = this.stats.damage;
    if (this.attackVariant === 'slam') return Math.round(base * 1.35);
    if (this.attackVariant === 'sweep') return Math.round(base * 0.9);
    return base;
  }

  private updateBossPhase(): void {
    if (!this.boss || this.state === 'dead') return;
    const ratio = this.hp / this.stats.hp;
    const phase = ratio > 0.66 ? 1 : ratio > 0.33 ? 2 : 3;
    if (phase === this.bossPhase) return;
    this.bossPhase = phase;
    // A hybrid opens at range and finishes the fight in your face.
    if (this.hybrid && !this.closedToMelee && ratio <= 0.5) {
      this.closedToMelee = true;
      this.ranged = false;
      this.stats.attackRange = 3.2;
      this.stats.attackCooldown = 1.3;
      this.stats.speed = 3.1;
      this.deps.bus.emit('toast', { text: 'The Ferryman drops the line', kind: 'bad' });
      return;
    }
    this.deps.bus.emit('toast', { text: `Phase ${phase}`, kind: 'bad' });
  }

  /** Returns true when the hit landed (false if the enemy is already dead). */
  takeDamage(amount: number, fromX: number, fromZ: number, knockback: number): boolean {
    if (this.state === 'dead') return false;
    this.hp -= amount;
    this.healthBar.visible = true;
    this.healthBarTimer = 3;
    this.redrawHealthBar();

    if (this.hp <= 0) {
      this.die(fromX, fromZ);
      return true;
    }

    // Knockback along the attack direction.
    const dx = this.position.x - fromX;
    const dz = this.position.z - fromZ;
    const len = Math.hypot(dx, dz) || 1;
    this.velocity.x = (dx / len) * knockback;
    this.velocity.z = (dz / len) * knockback;

    this.state = 'stagger';
    this.stateTimer = 0.35;
    this.play('hit', 0.08);
    this.bark('hurt');
    return true;
  }

  /**
   * A line for the moment: spotting, taking a hit, losing the trail, or a kill.
   * Throttled to one every 4 s per enemy and only within earshot, so a fight
   * with six goblins is a fight, not a choir.
   */
  bark(situation: BarkSituation): void {
    if (this.barkCooldown > 0 || this.state === 'dead') return;
    const lines = this.deps.barks?.[this.type]?.[situation];
    if (!lines || lines.length === 0) return;
    if (this.position.distanceTo(this.playerTarget) > 20) return;
    this.barkCooldown = 4;
    const text = lines[Math.floor(Math.random() * lines.length)] ?? lines[0]!;
    this.deps.bus.emit('enemy:bark', { id: this.id, type: this.type, text });
  }

  /** Only enemies near the player make noise, or the mix turns into a chorus. */
  private say(sound: 'growl' | 'death_cry' | 'swing', minGap = 0.6): void {
    if (this.voiceCooldown > 0) return;
    const d = this.position.distanceTo(this.playerTarget);
    if (d > 22) return;
    this.voiceCooldown = minGap;
    const audio = this.deps.audio;
    if (!audio) return;
    // Positional when the manager supports it, so the growl comes from there.
    if (typeof audio.playAt === 'function') {
      audio.playAt(sound, this.position.x, this.position.y + this.height * 0.8, this.position.z);
    } else {
      audio.play(sound);
    }
  }

  /**
   * E-07: which way the body falls. A blow from the front drops it backward, a
   * blow from behind drops it forward — read off the hit direction against the
   * enemy's facing, then tweened so it is not a snap.
   */
  private deathFall = 0;
  /** Seconds until the next line-of-sight test. */
  private sightTimer = 0;
  /** Whether the last test found a clear path; distance alone is not enough. */
  private seesPlayer = true;
  private readonly stuckWatch = new StuckDetector();
  /** A sidestep direction and its remaining time, set when the body gets stuck. */
  private sidestep = 0;
  private sidestepTimer = 0;
  private deathFallTarget = 0;

  private die(fromX?: number, fromZ?: number): void {
    if (fromX !== undefined && fromZ !== undefined) {
      const dx = fromX - this.position.x;
      const dz = fromZ - this.position.z;
      const length = Math.hypot(dx, dz) || 1;
      const facingX = Math.sin(this.root.rotation.y);
      const facingZ = Math.cos(this.root.rotation.y);
      const dot = (dx / length) * facingX + (dz / length) * facingZ;
      // Struck from the front (dot > 0) falls away from the blow.
      this.deathFallTarget = dot > 0 ? -1.35 : 1.05;
    } else {
      this.deathFallTarget = -1.2;
    }
    // A death cry ignores the voice cooldown — it is the last thing this enemy says.
    this.voiceCooldown = 0;
    this.say('death_cry', 0);
    this.state = 'dead';
    this.alive = false;
    this.healthBar.visible = false;
    this.velocity.set(0, 0, 0);
    this.play('death', 0.08);
    this.deps.bus.emit('enemy:killed', { id: this.id, type: this.type, xp: this.stats.xp });
  }

  override update(dt: number): void {
    this.prevPosition.copy(this.position);

    if (this.state === 'dead') {
      this.deathTimer += dt;
      this.mixer.update(dt);
      // E-07: ease into the fall direction the killing blow set.
      if (Math.abs(this.deathFall - this.deathFallTarget) > 0.001) {
        this.deathFall += (this.deathFallTarget - this.deathFall) * Math.min(1, 6 * dt);
        this.root.rotation.x = this.deathFall;
      }
      // Sink into the ground after the death clip, then despawn.
      if (this.deathTimer > 2.2) this.root.position.y -= dt * 0.6;
      return;
    }

    const playerPos = scratch.v1.copy(this.playerTarget);
    const dist = Math.hypot(playerPos.x - this.position.x, playerPos.z - this.position.z);

    this.updateBossPhase();
    if (this.voiceCooldown > 0) this.voiceCooldown -= dt;
    if (this.barkCooldown > 0) this.barkCooldown -= dt;
    if (this.poiseBroken > 0) this.poiseBroken -= dt;

    // Damage over time, applied in fixed steps so it is frame-rate independent.
    if (this.burnTime > 0) {
      this.burnTime -= dt;
      this.hp -= this.burnDps * dt;
      if (this.hp <= 0) {
        this.hp = 0;
        this.die();
      }
      if (this.burnTime <= 0) this.burnDps = 0;
    }
    if (this.slowTime > 0) {
      this.slowTime -= dt;
      if (this.slowTime <= 0) this.slowFactor = 1;
    }

    if (!this.awake) {
      this.mixer.update(dt);
      this.checkArena(this.playerTarget);
      return;
    }

    if (this.healthBarTimer > 0) {
      this.healthBarTimer -= dt;
      if (this.healthBarTimer <= 0) this.healthBar.visible = false;
    }
    if (this.cooldown > 0) this.cooldown -= dt;

    switch (this.state) {
      case 'patrol':
        this.tickPatrol(dt);
        // Distance is not enough: a wall between you and it means you are hidden.
        if (dist < ALERT_RANGE && this.playerAlive && this.canSeePlayer(playerPos, dt)) {
          this.bark('spot');
          this.state = 'alert';
          this.stateTimer = 0.45;
          this.play('idle', 0.12);
        }
        break;

      case 'alert':
        this.say('growl', 1.4);
        // One shout pulls the camp: neighbours within earshot wake too.
        if (!this.shouted) {
          this.shouted = true;
          this.deps.bus.emit('enemy:alerted', {
            id: this.id,
            type: this.type,
            x: this.position.x,
            z: this.position.z,
          });
        }
        this.stateTimer -= dt;
        this.faceTowards(playerPos, dt, 8);
        if (this.stateTimer <= 0) this.state = dist < ALERT_RANGE * 1.6 ? 'chase' : 'patrol';
        break;

      case 'chase':
        if (!this.canSeePlayer(playerPos, dt) && dist > ALERT_RANGE) {
          // Out of sight and far: give up rather than track through a wall.
          this.bark('lose');
          this.state = 'patrol';
          this.shouted = false;
          break;
        } {
        if (!this.playerAlive || dist > LOSE_RANGE) {
          this.state = 'patrol';
          this.play('walk', 0.2);
          break;
        }
        // Archers kite: back off when closed on, circle at range, close otherwise.
        this.strafeTimer -= dt;
        if (this.strafeTimer <= 0) {
          this.strafeTimer = 1.4 + Math.random() * 1.6;
          this.strafeDir = Math.random() < 0.5 ? -1 : 1;
        }
        // A body pushing into geometry for most of a second is stuck; step
        // sideways for a moment instead of grinding against the wall forever.
        if (this.stuckWatch.update(this.position.x, this.position.z, dt, true)) {
          this.sidestep = Math.random() < 0.5 ? -1 : 1;
          this.sidestepTimer = 0.55;
        }
        if (this.sidestepTimer > 0) {
          this.sidestepTimer -= dt;
          this.strafeDir = this.sidestep;
        }
        if (this.ranged && dist < 3.2) {
          // Cornered: stand and shoot rather than back into a wall forever.
          this.faceTowards(playerPos, dt, 10);
        } else if (this.ranged && dist < 5.5) {
          // A slow retreat. At 0.55x an archer loses ground to a walking player,
          // which is the point: ranged enemies must be closable without sprint.
          this.moveAway(playerPos, this.effSpeed * 0.55, dt);
        } else if (this.ranged && dist < 11) {
          // Sidestep: perpendicular to the line of sight, so arrows are harder
          // to trade with and the archer never stands still in the open.
          const dx = playerPos.x - this.position.x;
          const dz = playerPos.z - this.position.z;
          const len = Math.hypot(dx, dz) || 1;
          const strafeX = (-dz / len) * this.strafeDir;
          const strafeZ = (dx / len) * this.strafeDir;
          const speed = this.effSpeed * 0.45;
          const accel = Math.min(1, 8 * dt);
          this.velocity.x += (strafeX * speed - this.velocity.x) * accel;
          this.velocity.z += (strafeZ * speed - this.velocity.z) * accel;
        } else if (this.packRole === 'flank') {
          // Hounds run wide and come in from the side of the player's facing.
          const lateral = this.packOffset;
          const targetX = playerPos.x + lateral * 2.6;
          const targetZ = playerPos.z + (lateral > 0 ? 1.6 : -1.6);
          scratchTarget.set(targetX, playerPos.y, targetZ);
          this.moveTowards(scratchTarget, this.effSpeed, dt);
        } else if (this.packRole === 'line') {
          // Goblins spread onto a ring so they surround instead of stacking.
          const angle = this.packOffset * Math.PI;
          const targetX = playerPos.x + Math.cos(angle) * 1.9;
          const targetZ = playerPos.z + Math.sin(angle) * 1.9;
          scratchTarget.set(targetX, playerPos.y, targetZ);
          if (dist > 2.4) this.moveTowards(scratchTarget, this.effSpeed, dt);
          else this.moveTowards(playerPos, this.effSpeed * 0.5, dt);
        } else {
          // Inside the dungeon, walk the flow field instead of into a wall.
          const step = this.deps.world.nav?.stepFrom(
            this.position.x,
            this.position.z,
            playerPos.x,
            playerPos.z,
            dt,
          );
          if (step) {
            scratchTarget.set(step.x, playerPos.y, step.z);
            this.moveTowards(scratchTarget, this.effSpeed, dt);
          } else {
            this.moveTowards(playerPos, this.effSpeed, dt);
          }
        }
        this.faceTowards(playerPos, dt, 10);
        this.play('run', 0.15);
        const canReach = this.ranged ? dist < this.effRange && dist > 3.2 : dist < this.effRange;
        if (canReach && this.cooldown <= 0) {
          this.state = 'attack';
          this.attackTimer = 0;
          this.didDamage = false;
          this.pickAttackVariant();
          this.say('swing', 0.5);
          this.play('attack1', 0.08);
          // Stretch or compress the 0.5 s swing so it reads with the wind-up.
          const swing = this.actions.get('attack1');
          if (swing) swing.setEffectiveTimeScale(Math.max(0.5, Math.min(2, 0.5 / this.variantWindup)));
        }
        break;
      }

      case 'attack': {
        this.attackTimer += dt;
        this.faceTowards(playerPos, dt, 6);
        this.velocity.x *= 0.8;
        this.velocity.z *= 0.8;
        // Damage lands at the end of the wind-up, and only if still in reach.
        if (!this.didDamage && this.attackTimer >= this.variantWindup) {
          this.didDamage = true;
          if (this.ranged) {
            if (this.playerAlive) {
              const speed = 15;
              const origin = new THREE.Vector3(this.position.x, this.position.y + 1.25, this.position.z);
              // Lead the shot: aim where the player will be after the flight time,
              // and lift the aim by the drop the arrow will suffer on the way.
              const flight = Math.max(0, dist / speed);
              const aim = new THREE.Vector3(
                playerPos.x + this.playerVelocity.x * flight * 0.85,
                playerPos.y + 1.05 + 0.5 * 1.2 * flight * flight,
                playerPos.z + this.playerVelocity.z * flight * 0.85,
              );
              const arrows = Math.max(1, this.stats.volley ?? 1);
              const base = aim.sub(origin);
              for (let i = 0; i < arrows; i++) {
                // Spread the volley around the aim line, ±7° per extra arrow.
                const offset = (i - (arrows - 1) / 2) * 0.12;
                const spread = base.clone();
                spread.x += offset * Math.hypot(base.x, base.z) * 0.35;
                spread.z -= offset * Math.hypot(base.x, base.z) * 0.15;
                this.deps.spawnProjectile(origin, spread, Math.max(1, Math.round(this.stats.damage / arrows)), speed);
              }
            }
          } else if (dist < this.variantRange + 0.8 && this.playerAlive) {
            this.deps.onHitPlayer(this.variantDamage, this.position.x, this.position.z, this);
          }
        }
        if (this.attackTimer > this.variantWindup + 0.45) {
          this.state = 'chase';
          this.cooldown = this.effCooldown;
        }
        break;
      }

      case 'stagger':
        this.stateTimer -= dt;
        this.velocity.x *= 0.86;
        this.velocity.z *= 0.86;
        if (this.stateTimer <= 0) this.state = 'chase';
        break;
    }

    // Integrate horizontal velocity, then settle onto the terrain.
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    this.deps.world.resolveCollision(
      this.position,
      this.radius,
      this.position.y,
      this.position.y + this.height,
    );
    // Stand on authored surfaces (platform, stairs, bridge) as well as terrain.
    const groundY = this.deps.terrain.sampleHeight(this.position.x, this.position.z);
    const support = this.deps.world.supportHeight(
      this.position.x,
      this.position.z,
      this.radius,
      this.position.y,
      0.6,
    );
    this.position.y = support !== null ? Math.max(groundY, support) : groundY;

    this.root.position.copy(this.position);
    this.mixer.update(dt);

    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    const runAction = this.actions.get('run');
    if (runAction) runAction.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / this.stats.speed, 0.7, 1.4));
  }

  /**
   * Is there a clear path from the enemy's eye to the player's chest? Tested at
   * most every 0.18 s: the answer only matters at the edges of the alert range,
   * and a ray per enemy per frame is wasted work.
   */
  private canSeePlayer(playerPos: THREE.Vector3, dt: number): boolean {
    this.sightTimer -= dt;
    if (this.sightTimer > 0) return this.seesPlayer;
    this.sightTimer = SIGHT_INTERVAL;
    this.seesPlayer = hasLineOfSight(
      this.position.x,
      this.position.y + this.height * 0.75,
      this.position.z,
      playerPos.x,
      playerPos.y + 1.2,
      playerPos.z,
      this.deps.world.colliders,
    );
    return this.seesPlayer;
  }

  private tickPatrol(dt: number): void {
    const dist = Math.hypot(this.patrolTarget.x - this.position.x, this.patrolTarget.z - this.position.z);
    if (dist < 0.6 || this.patrolTarget.lengthSq() === 0) {
      this.stateTimer -= dt;
      this.velocity.x *= 0.85;
      this.velocity.z *= 0.85;
      this.play('idle', 0.2);
      if (this.stateTimer <= 0) {
        if (this.patrolRoute) {
          // Authored route: walk the loop, pause briefly at each corner.
          this.patrolIndex = (this.patrolIndex + 1) % this.patrolRoute.length;
          const waypoint = this.patrolRoute[this.patrolIndex]!;
          this.patrolTarget.set(waypoint.x, 0, waypoint.z);
          this.stateTimer = 0.8 + Math.random() * 1.2;
        } else {
          const angle = Math.random() * Math.PI * 2;
          const radius = Math.random() * this.patrolRadius;
          this.patrolTarget.set(
            this.patrolCenter.x + Math.cos(angle) * radius,
            0,
            this.patrolCenter.z + Math.sin(angle) * radius,
          );
          this.stateTimer = 2.5 + Math.random() * 3;
        }
      }
      return;
    }
    this.play('walk', 0.2);
    this.moveTowards(this.patrolTarget, this.stats.speed * 0.45, dt);
    this.faceTowards(this.patrolTarget, dt, 5);
  }

  setPatrolCenter(x: number, z: number): void {
    this.patrolCenter.set(x, 0, z);
    this.patrolTarget.copy(this.patrolCenter);
    this.stateTimer = 0;
  }

  private moveAway(target: THREE.Vector3, speed: number, dt: number): void {
    const dx = this.position.x - target.x;
    const dz = this.position.z - target.z;
    const len = Math.hypot(dx, dz) || 1;
    const accel = Math.min(1, 8 * dt);
    this.velocity.x += ((dx / len) * speed - this.velocity.x) * accel;
    this.velocity.z += ((dz / len) * speed - this.velocity.z) * accel;
  }

  private moveTowards(target: THREE.Vector3, speed: number, dt: number): void {
    const dx = target.x - this.position.x;
    const dz = target.z - this.position.z;
    const len = Math.hypot(dx, dz) || 1;
    const accel = Math.min(1, 8 * dt);
    this.velocity.x += ((dx / len) * speed - this.velocity.x) * accel;
    this.velocity.z += ((dz / len) * speed - this.velocity.z) * accel;
  }

  private faceTowards(target: THREE.Vector3, dt: number, rate: number): void {
    const dx = target.x - this.position.x;
    const dz = target.z - this.position.z;
    if (Math.abs(dx) < 1e-3 && Math.abs(dz) < 1e-3) return;
    const targetYaw = Math.atan2(dx, dz);
    let delta = ((targetYaw - this.root.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (delta < -Math.PI) delta += Math.PI * 2;
    this.root.rotation.y += delta * Math.min(1, rate * dt);
  }

  /**
   * A shielded enemy facing the blow takes a tenth of it. Parrying puts it in
   * the stagger state, which drops the guard — that is the intended answer.
   */
  guardMultiplier(fromX: number, fromZ: number): number {
    // Only a broken guard opens a shield; the hit flinch does not.
    if (!this.guard || this.poiseBroken > 0 || this.state === 'dead') return 1;
    const dx = fromX - this.position.x;
    const dz = fromZ - this.position.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.001) return 1;
    // The rig faces +Z in its own space; the yaw rotates that into the world.
    const facingX = Math.sin(this.root.rotation.y);
    const facingZ = Math.cos(this.root.rotation.y);
    const dot = (dx / length) * facingX + (dz / length) * facingZ;
    return dot < -0.35 ? 0.1 : 1;
  }

  /**
   * Poise: heavy hits and parries break it, and a broken guard staggers. Light
   * hits chip it, so trading still works but is slower than committing.
   */
  applyPoise(amount: number): void {
    if (this.state === 'dead' || this.isDead) return;
    this.poise -= amount;
    if (this.poise > 0) return;
    this.poise = this.maxPoise;
    this.poiseBroken = 0.9;
    this.stagger(0.9);
  }

  /** True while a broken guard leaves this enemy open. */
  get isPoiseBroken(): boolean {
    return this.poiseBroken > 0;
  }

  /** Current poise, for tests and debug overlays. */
  get poiseValue(): number {
    return Math.max(0, Math.round(this.poise));
  }

  /** Woken by an ally's shout rather than by the player walking in. */
  alertFromAlly(): void {
    if (this.state !== 'patrol' || this.isDead) return;
    this.state = 'alert';
    this.stateTimer = 0.35;
    this.shouted = true;
  }

  /** Element multiplier for this enemy; 1 when it has no opinion. */
  damageMultiplier(type: 'physical' | 'slash' | 'blunt' | 'fire' | 'frost'): number {
    // Armour that stops an edge does little against a hook, and the reverse.
    if (type === 'physical') return 1;
    return this.stats.resist?.[type] ?? 1;
  }

  /** Fire rider: damage over time. */
  applyBurn(seconds: number, dps: number): void {
    this.burnTime = Math.max(this.burnTime, seconds);
    this.burnDps = Math.max(this.burnDps, dps);
  }

  /** Frost rider: slows movement and attack cadence. */
  applySlow(seconds: number, factor: number): void {
    this.slowTime = Math.max(this.slowTime, seconds);
    this.slowFactor = Math.min(this.slowFactor, factor);
  }

  get isSlowed(): boolean {
    return this.slowTime > 0;
  }

  /** Knocked off balance from outside (a parry, a shockwave). */
  stagger(seconds: number): void {
    if (this.state === 'dead') return;
    this.state = 'stagger';
    this.stateTimer = Math.max(this.stateTimer, seconds);
    this.velocity.multiplyScalar(0.3);
    this.play('hit', 0.08);
  }

  get isDead(): boolean {
    return this.state === 'dead';
  }

  /** True once the corpse has finished sinking and can be removed. */
  get canDespawn(): boolean {
    return this.state === 'dead' && this.deathTimer > 4;
  }

  override dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    super.dispose();
  }
}
