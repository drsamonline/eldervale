import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { AudioManager } from '../audio/AudioManager';
import type { Enemy } from '../entities/Enemy';
import type { Player } from '../entities/Player';

export type DamageType = 'physical' | 'fire' | 'frost';

export interface SwingParams {
  damageType?: DamageType;
  origin: THREE.Vector3;
  forward: THREE.Vector3;
  range: number;
  halfAngle: number;
  damage: number;
  knockback: number;
}

interface DamageNumber {
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  texture: THREE.CanvasTexture;
  life: number;
  velocity: THREE.Vector3;
}

const HITSTOP_SECONDS = 0.06;
const NUMBER_POOL_SIZE = 24;
const PROJECTILE_POOL_SIZE = 12;
const PROJECTILE_LIFETIME = 3.2;

interface Projectile {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  life: number;
  damage: number;
  active: boolean;
}

/**
 * Melee hit resolution, hit-stop and the pooled floating damage numbers.
 *
 * Hitboxes are sphere queries (distance + facing cone) rather than a physics
 * engine: cheap, deterministic and enough for a two-attack combo.
 */
export class CombatSystem {
  private enemies: Enemy[] = [];
  private readonly numbers: DamageNumber[] = [];
  private hitstopTimer = 0;
  private readonly scene: THREE.Scene;
  private readonly bus: EventBus;
  private readonly audio: AudioManager;
  private readonly scratchVec = new THREE.Vector3();
  private readonly projectiles: Projectile[] = [];
  private playerTarget: Player | null = null;
  private groundAt: ((x: number, z: number) => number) | null = null;
  private readonly projectileGeometry = new THREE.SphereGeometry(0.09, 6, 5);
  private readonly projectileMaterial = new THREE.MeshStandardMaterial({
    color: 0xffd9a0,
    emissive: new THREE.Color(0xff9a4a),
    emissiveIntensity: 1.6,
    roughness: 0.5,
  });

  constructor(scene: THREE.Scene, bus: EventBus, audio: AudioManager) {
    this.scene = scene;
    this.bus = bus;
    this.audio = audio;
    this.buildPool();
  }

  /** Who enemy projectiles can hit, and where the ground is. */
  setProjectileTarget(player: Player | null): void {
    this.playerTarget = player;
  }

  setGroundSampler(fn: (x: number, z: number) => number): void {
    this.groundAt = fn;
  }

  private buildProjectiles(): void {
    for (let i = 0; i < PROJECTILE_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(this.projectileGeometry, this.projectileMaterial);
      mesh.visible = false;
      mesh.castShadow = false;
      this.scene.add(mesh);
      this.projectiles.push({ mesh, velocity: new THREE.Vector3(), life: 0, damage: 0, active: false });
    }
  }

  /** Spawns an arrow/bolt from the pool. `direction` need not be normalised. */
  fireProjectile(origin: THREE.Vector3, direction: THREE.Vector3, damage: number, speed: number): void {
    const projectile = this.projectiles.find((p) => !p.active);
    if (!projectile) return;
    projectile.active = true;
    projectile.life = PROJECTILE_LIFETIME;
    projectile.damage = damage;
    projectile.mesh.position.copy(origin);
    projectile.mesh.visible = true;
    projectile.velocity.copy(direction).normalize().multiplyScalar(speed);
  }

  private updateProjectiles(dt: number): void {
    const player = this.playerTarget;
    for (const projectile of this.projectiles) {
      if (!projectile.active) continue;
      projectile.life -= dt;
      if (projectile.life <= 0) {
        projectile.active = false;
        projectile.mesh.visible = false;
        continue;
      }

      projectile.mesh.position.addScaledVector(projectile.velocity, dt);
      // Slight drop so shots read as physical rather than laser-straight.
      projectile.velocity.y -= 1.2 * dt;

      if (player && player.alive) {
        // Body-height hit test: a cylinder is overkill for one target.
        const dx = projectile.mesh.position.x - player.position.x;
        const dz = projectile.mesh.position.z - player.position.z;
        const dy = projectile.mesh.position.y - (player.position.y + 1.0);
        if (dx * dx + dz * dz < 0.55 * 0.55 && Math.abs(dy) < 1.1) {
          const result = player.takeDamage(
            projectile.damage,
            projectile.mesh.position.x,
            projectile.mesh.position.z,
          );
          if (result === 'blocked') this.audio.play('block');
          projectile.active = false;
          projectile.mesh.visible = false;
          continue;
        }
      }

      if (this.groundAt && projectile.mesh.position.y <= this.groundAt(projectile.mesh.position.x, projectile.mesh.position.z)) {
        projectile.active = false;
        projectile.mesh.visible = false;
      }
    }
  }

  private buildPool(): void {
    this.buildProjectiles();
    for (let i = 0; i < NUMBER_POOL_SIZE; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(material);
      sprite.scale.set(1.1, 0.55, 1);
      sprite.visible = false;
      sprite.renderOrder = 10;
      this.scene.add(sprite);
      this.numbers.push({ sprite, canvas, ctx, texture, life: 0, velocity: new THREE.Vector3() });
    }
  }

  setEnemies(enemies: Enemy[]): void {
    this.enemies = enemies;
  }

  /** Melee sweep from the player. Returns how many enemies were hit. */
  playerSwing(params: SwingParams): number {
    const forward = this.scratchVec.copy(params.forward).setY(0).normalize();
    const cosHalf = Math.cos(params.halfAngle);
    let hits = 0;

    for (const enemy of this.enemies) {
      if (enemy.isDead) continue;
      const dx = enemy.position.x - params.origin.x;
      const dz = enemy.position.z - params.origin.z;
      const dist = Math.hypot(dx, dz);
      if (dist > params.range + enemy.radius) continue;
      if (Math.abs(enemy.position.y - params.origin.y) > 2.2) continue;
      if (dist > 0.001) {
        const dot = (dx / dist) * forward.x + (dz / dist) * forward.z;
        if (dot < cosHalf) continue;
      }

      const type = params.damageType ?? 'physical';
      // Elemental resistance, then the shield: a knight facing you absorbs the
      // hit, so the answer is to parry and strike while it is staggered.
      const guard = enemy.guardMultiplier(params.origin.x, params.origin.z);
      const damage = Math.max(1, Math.round(params.damage * enemy.damageMultiplier(type) * guard));
      const landed = enemy.takeDamage(damage, params.origin.x, params.origin.z, params.knockback);
      if (landed) {
        hits++;
        if (type === 'fire') enemy.applyBurn(3, 3);
        else if (type === 'frost') enemy.applySlow(3, 0.55);
        const colour =
          guard < 1
            ? 0x9fb3bb
            : type === 'fire'
              ? 0xff9a4a
              : type === 'frost'
                ? 0x8fd6ff
                : 0xffd166;
        this.spawnNumber(`${damage}`, enemy.position, colour);
        this.hitstopTimer = HITSTOP_SECONDS;
        this.audio.play('hit');
      }
    }

    if (hits === 0) this.audio.play('miss');
    return hits;
  }

  /** Short hit-stop when the player is struck. */
  damagePlayer(): void {
    this.hitstopTimer = HITSTOP_SECONDS * 0.6;
  }

  private spawnNumber(text: string, position: THREE.Vector3, color: number): void {
    const entry = this.numbers.find((n) => n.life <= 0) ?? this.numbers[0];
    if (!entry) return;
    const { ctx, canvas, sprite, texture } = entry;
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = 'bold 44px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(text, 64, 34);
      ctx.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
      ctx.fillText(text, 64, 34);
      texture.needsUpdate = true;
    }
    sprite.position.set(
      position.x + (Math.random() - 0.5) * 0.4,
      position.y + 1.7,
      position.z + (Math.random() - 0.5) * 0.4,
    );
    sprite.visible = true;
    (sprite.material as THREE.SpriteMaterial).opacity = 1;
    entry.life = 0.9;
    entry.velocity.set((Math.random() - 0.5) * 0.6, 1.6, (Math.random() - 0.5) * 0.6);
  }

  update(dt: number): void {
    if (this.hitstopTimer > 0) this.hitstopTimer -= dt;
    this.updateProjectiles(dt);

    for (const entry of this.numbers) {
      if (entry.life <= 0) continue;
      entry.life -= dt;
      if (entry.life <= 0) {
        entry.sprite.visible = false;
        continue;
      }
      entry.velocity.y -= 2.2 * dt;
      entry.sprite.position.addScaledVector(entry.velocity, dt);
      (entry.sprite.material as THREE.SpriteMaterial).opacity = Math.min(1, entry.life / 0.4);
    }
  }

  /** 0.06 s of near-frozen time on impact; 1 otherwise. */
  getTimeScale(): number {
    return this.hitstopTimer > 0 ? 0.08 : 1;
  }

  emitPlayerDamage(amount: number, hp: number, maxHp: number): void {
    this.bus.emit('player:damaged', { amount, hp, maxHp });
  }

  dispose(): void {
    for (const entry of this.numbers) {
      this.scene.remove(entry.sprite);
      entry.texture.dispose();
      (entry.sprite.material as THREE.Material).dispose();
    }
    this.numbers.length = 0;
    for (const projectile of this.projectiles) {
      this.scene.remove(projectile.mesh);
    }
    this.projectiles.length = 0;
    this.projectileGeometry.dispose();
    this.projectileMaterial.dispose();
    this.enemies.length = 0;
  }
}
