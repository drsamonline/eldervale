import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { AudioManager } from '../audio/AudioManager';
import type { Enemy } from '../entities/Enemy';

export interface SwingParams {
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

  constructor(scene: THREE.Scene, bus: EventBus, audio: AudioManager) {
    this.scene = scene;
    this.bus = bus;
    this.audio = audio;
    this.buildPool();
  }

  private buildPool(): void {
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

      const landed = enemy.takeDamage(params.damage, params.origin.x, params.origin.z, params.knockback);
      if (landed) {
        hits++;
        this.spawnNumber(`${params.damage}`, enemy.position, 0xffd166);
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
    this.enemies.length = 0;
  }
}
