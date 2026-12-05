import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { AudioManager } from '../audio/AudioManager';
import { hasLineOfSight, type AnyCollider } from '../world/perception';
import type { Enemy } from '../entities/Enemy';
import type { Player } from '../entities/Player';

export type DamageType = 'physical' | 'slash' | 'blunt' | 'fire' | 'frost';

export interface SwingParams {
  damageType?: DamageType;
  /** Heavy swings break poise far faster than light ones. */
  heavy?: boolean;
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
/** Scratch vectors so the hit path allocates nothing. */
const scratchHit = new THREE.Vector3();

/**
 * P-06: one glyph atlas for every damage number. Digits and the two signs are
 * rasterised once at 32x64; a number is then blitted character by character,
 * which skips font shaping on every hit.
 */
const GLYPHS = '0123456789+-';
const GLYPH_W = 32;
const GLYPH_H = 64;
let glyphAtlas: HTMLCanvasElement | null = null;

function buildGlyphAtlas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = GLYPH_W * GLYPHS.length;
  canvas.height = GLYPH_H;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.font = 'bold 44px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    for (const [index, glyph] of [...GLYPHS].entries()) {
      ctx.fillText(glyph, index * GLYPH_W + GLYPH_W / 2, GLYPH_H / 2);
    }
  }
  return canvas;
}

/** Draws `text` centred in a 128 px canvas by blitting glyphs from the atlas. */
function blitNumber(
  ctx: CanvasRenderingContext2D,
  atlas: HTMLCanvasElement,
  text: string,
  width: number,
  colour: string,
): void {
  const glyphs = [...text];
  const total = glyphs.length * GLYPH_W;
  let x = (width - total) / 2;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  // Tint: draw the white glyphs, then multiply the colour through.
  for (const glyph of glyphs) {
    const index = GLYPHS.indexOf(glyph);
    if (index >= 0) ctx.drawImage(atlas, index * GLYPH_W, 0, GLYPH_W, GLYPH_H, x, 0, GLYPH_W, GLYPH_H);
    x += GLYPH_W;
  }
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, width, GLYPH_H);
  ctx.restore();
}
const scratchAim = new THREE.Vector3();

export class CombatSystem {
  private enemies: Enemy[] = [];
  private readonly numbers: DamageNumber[] = [];
  /** C-08: sparks and ground decals, both pooled. */
  private readonly sparks: Array<{ mesh: THREE.Mesh; velocity: THREE.Vector3; life: number }> = [];
  private readonly decals: Array<{ mesh: THREE.Mesh; life: number }> = [];
  /**
   * Set by the game: the one place that fires shake and hit-stop, so combat does
   * not keep a second, competing time scale.
   */
  onImpact: ((tier: 'small' | 'medium' | 'large') => void) | null = null;
  private readonly scene: THREE.Scene;
  private readonly bus: EventBus;
  private readonly audio: AudioManager;
  private readonly scratchVec = new THREE.Vector3();
  private readonly projectiles: Projectile[] = [];
  private playerTarget: Player | null = null;
  /** World colliders, so a shot cannot pass through a wall. */
  private colliders: readonly AnyCollider[] = [];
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
    this.buildImpactPool();
  }

  /** Who enemy projectiles can hit, and where the ground is. */
  setProjectileTarget(player: Player | null): void {
    this.playerTarget = player;
  }

  setGroundSampler(fn: (x: number, z: number) => number): void {
    this.groundAt = fn;
  }

  private buildImpactPool(): void {
    const sparkGeometry = new THREE.BoxGeometry(0.06, 0.06, 0.06);
    const sparkMaterial = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true });
    for (let i = 0; i < 40; i++) {
      const mesh = new THREE.Mesh(sparkGeometry, sparkMaterial.clone());
      mesh.visible = false;
      this.scene.add(mesh);
      this.sparks.push({ mesh, velocity: new THREE.Vector3(), life: 0 });
    }

    const decalGeometry = new THREE.PlaneGeometry(0.7, 0.7);
    decalGeometry.rotateX(-Math.PI / 2);
    for (let i = 0; i < 12; i++) {
      const mesh = new THREE.Mesh(
        decalGeometry,
        new THREE.MeshBasicMaterial({ color: 0x1a1210, transparent: true, opacity: 0, depthWrite: false }),
      );
      mesh.visible = false;
      this.scene.add(mesh);
      this.decals.push({ mesh, life: 0 });
    }
  }

  /** A short spray of sparks plus a scuff on the ground. */
  private spawnImpact(position: THREE.Vector3, colour: number): void {
    for (let i = 0; i < 5; i++) {
      const spark = this.sparks.find((s) => s.life <= 0);
      if (!spark) break;
      spark.life = 0.32;
      spark.mesh.visible = true;
      spark.mesh.position.copy(position);
      (spark.mesh.material as THREE.MeshBasicMaterial).color.setHex(colour);
      (spark.mesh.material as THREE.MeshBasicMaterial).opacity = 1;
      spark.velocity.set((Math.random() - 0.5) * 4, 1.5 + Math.random() * 2.5, (Math.random() - 0.5) * 4);
    }

    const groundY = this.groundAt ? this.groundAt(position.x, position.z) : position.y - 0.8;
    const decal = this.decals.find((d) => d.life <= 0);
    if (decal) {
      decal.life = 7;
      decal.mesh.visible = true;
      decal.mesh.position.set(position.x, groundY + 0.02, position.z);
      decal.mesh.rotation.y = Math.random() * Math.PI;
      (decal.mesh.material as THREE.MeshBasicMaterial).opacity = 0.5;
    }
  }

  private updateImpacts(dt: number): void {
    for (const spark of this.sparks) {
      if (spark.life <= 0) continue;
      spark.life -= dt;
      if (spark.life <= 0) {
        spark.mesh.visible = false;
        continue;
      }
      spark.velocity.y -= 9 * dt;
      spark.mesh.position.addScaledVector(spark.velocity, dt);
      (spark.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, spark.life / 0.32);
    }

    for (const decal of this.decals) {
      if (decal.life <= 0) continue;
      decal.life -= dt;
      if (decal.life <= 0) {
        decal.mesh.visible = false;
        continue;
      }
      // Fade over the last second so it does not pop out.
      (decal.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(0.5, decal.life * 0.5);
    }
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

  /** Called once by the game: arrows stop at walls, they do not fly through. */
  setColliders(colliders: readonly AnyCollider[]): void {
    this.colliders = colliders;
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

      // A swept test, not a point test: at 20 m/s a shot covers a third of a
      // metre per step and would otherwise pass clean through a wall.
      const from = this.scratchVec.copy(projectile.mesh.position);
      const to = from.clone().addScaledVector(projectile.velocity, dt);
      if (this.colliders.length > 0 && !hasLineOfSight(from.x, from.y, from.z, to.x, to.y, to.z, this.colliders)) {
        projectile.active = false;
        projectile.mesh.visible = false;
        this.spawnImpact(to, 0x9fb3bb);
        continue;
      }
      projectile.mesh.position.copy(to);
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
    // Aim assist: if nothing is inside the swing arc but something is close and
    // roughly ahead, bend the arc onto it — a pad swing should not miss by 10°.
    let bestTarget: { x: number; z: number } | null = null;
    let bestScore = -1;
    for (const enemy of this.enemies) {
      if (enemy.isDead) continue;
      const dx = enemy.position.x - params.origin.x;
      const dz = enemy.position.z - params.origin.z;
      const dist = Math.hypot(dx, dz);
      if (dist > params.range + enemy.radius + 0.6 || dist < 0.001) continue;
      const dot = (dx / dist) * forward.x + (dz / dist) * forward.z;
      if (dot < Math.cos(Math.min(Math.PI, params.halfAngle + 0.55))) continue;
      if (dot > bestScore) {
        bestScore = dot;
        bestTarget = { x: dx, z: dz };
      }
    }
    if (bestTarget) {
      const length = Math.hypot(bestTarget.x, bestTarget.z) || 1;
      forward.lerp(scratchAim.set(bestTarget.x / length, 0, bestTarget.z / length), 0.45).normalize();
    }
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

      // 'physical' falls back to slash so older callers keep working.
      const type = params.damageType === 'physical' || !params.damageType ? 'slash' : params.damageType;
      // Elemental resistance, then the shield: a knight facing you absorbs the
      // hit, so the answer is to parry and strike while it is staggered.
      const guard = enemy.guardMultiplier(params.origin.x, params.origin.z);
      const damage = Math.max(1, Math.round(params.damage * enemy.damageMultiplier(type) * guard));
      const landed = enemy.takeDamage(damage, params.origin.x, params.origin.z, params.knockback);
      if (landed) {
        hits++;
        // Poise: heavy swings break a guard in two, light swings take five.
        enemy.applyPoise((params.heavy ? 26 : 9) * guard);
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
        this.spawnImpact(
          scratchHit.set(enemy.position.x, enemy.position.y + enemy.height * 0.55, enemy.position.z),
          colour,
        );
        // A heavy blow or a kill is a large impact; anything else is medium.
        this.onImpact?.(enemy.hp <= 0 || params.heavy ? 'large' : 'medium');
        this.audio.play('hit');
      }
    }

    if (hits === 0) this.audio.play('miss');
    return hits;
  }

  /** Short hit-stop when the player is struck. */
  damagePlayer(): void {
    this.onImpact?.('medium');
  }

  private spawnNumber(text: string, position: THREE.Vector3, color: number): void {
    const entry = this.numbers.find((n) => n.life <= 0) ?? this.numbers[0];
    if (!entry) return;
    const { ctx, canvas, sprite, texture } = entry;
    if (ctx) {
      if (!glyphAtlas) glyphAtlas = buildGlyphAtlas();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      blitNumber(ctx, glyphAtlas, text, canvas.width, `#${color.toString(16).padStart(6, '0')}`);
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
    this.updateImpacts(dt);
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

  /** Kept for callers that still ask; the feel layer owns the time scale now. */
  getTimeScale(): number {
    return 1;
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
