import * as THREE from 'three';

/**
 * Game feel, in one place.
 *
 * Every impact fires the same bundle from one call, so a goblin dying and a boss
 * dying stay proportional instead of each site inventing its own numbers:
 *
 *   small  0.15 trauma, no stop        footsteps, pickups, UI
 *   medium 0.40 trauma, 0.05 s stop    a normal hit, landing
 *   large  0.85 trauma, 0.12 s stop    a heavy blow, a death, a boss phase
 *
 * Two rules from the craft of it, both learned the hard way elsewhere:
 *
 * 1. Shake is `trauma * trauma`, so light hits barely move the camera and heavy
 *    ones punch. It decays in REAL time, or it freezes off-centre during a
 *    hit-stop.
 * 2. Only the newest hit-stop restores the time scale. Two hits 30 ms apart
 *    otherwise let the first timer end the second freeze.
 */

export type FeelTier = 'small' | 'medium' | 'large';

interface TierSpec {
  trauma: number;
  /** Seconds of near-frozen time. Real seconds, not scaled. */
  stop: number;
  /** Slow-down factor during the stop. */
  scale: number;
}

const TIERS: Record<FeelTier, TierSpec> = {
  small: { trauma: 0.15, stop: 0, scale: 1 },
  medium: { trauma: 0.4, stop: 0.05, scale: 0.08 },
  large: { trauma: 0.85, stop: 0.12, scale: 0.06 },
};

export class Feel {
  private trauma = 0;
  private t = 0;
  /** Remaining real seconds of hit-stop, and which call owns the restore. */
  private stopLeft = 0;
  private stopScale = 1;
  private stopId = 0;
  /** Player setting, 0..1. Zero disables shake entirely (accessibility). */
  private shakeStrength = 1;
  /** Reduced motion drops the shake and keeps the stop, or turns off both. */
  private reducedMotion = false;
  /** The camera pose the shake is added to, captured after the camera is placed. */
  private baseX = 0;
  private baseY = 0;
  private baseRz = 0;
  private hasBase = false;

  /** 0..1, straight from the settings slider. */
  setShakeStrength(value: number): void {
    this.shakeStrength = THREE.MathUtils.clamp(value, 0, 1);
  }

  getShakeStrength(): number {
    return this.shakeStrength;
  }

  setReducedMotion(on: boolean): void {
    this.reducedMotion = on;
  }

  /** Fires a tier's bundle. The single entry point — never set these by hand. */
  impact(tier: FeelTier): void {
    const spec = TIERS[tier];
    if (this.reducedMotion) {
      // Reduced motion keeps the hit-stop (it sells the hit without moving the
      // picture) and drops the camera movement.
      this.addTrauma(0);
    } else {
      this.addTrauma(spec.trauma);
    }
    if (spec.stop > 0) this.hitStop(spec.stop, spec.scale);
  }

  private addTrauma(amount: number): void {
    // Hits add rather than reset, so a flurry builds instead of stuttering.
    this.trauma = Math.min(1, this.trauma + amount);
  }

  private hitStop(duration: number, scale: number): void {
    this.stopId += 1;
    this.stopScale = scale;
    // A stop already running is extended, never cut short, and only the newest
    // call restores the scale — two hits 30 ms apart otherwise end each other.
    this.stopLeft = Math.max(this.stopLeft, duration);
  }

  /**
   * Advances the feel layer in REAL time. `realDt` is the unscaled frame delta,
   * so shake keeps decaying and hit-stop keeps counting while the world is slow.
   */
  update(realDt: number, camera: THREE.PerspectiveCamera): void {
    // Hit-stop: count down in real seconds; only the newest call restores.
    if (this.stopLeft > 0) {
      this.stopLeft -= realDt;
      if (this.stopLeft <= 0) {
        this.stopLeft = 0;
        this.stopScale = 1;
      }
    }

    if (this.trauma <= 0) {
      this.applyOffset(camera, 0, 0, 0);
      return;
    }
    // 1.4 trauma lost per real second: a large hit is gone in about 0.6 s.
    this.trauma = Math.max(0, this.trauma - 1.4 * realDt);
    const shake = this.trauma * this.trauma * this.shakeStrength;
    this.t += realDt * 30;
    // Summed sines at unrelated rates: smooth, never a per-frame random buzz.
    const x = 0.16 * shake * Math.sin(this.t * 1.7);
    const y = 0.11 * shake * Math.sin(this.t * 2.3);
    const roll = 0.035 * shake * Math.sin(this.t * 1.1);
    this.applyOffset(camera, x, y, roll);
  }

  /**
   * Records the camera pose the shake rides on top of. The player's camera code
   * calls this once it has placed the camera for the frame.
   *
   * Without it the offset is added to whatever the camera already carries: on a
   * frame where no fixed step runs the camera is not re-placed, so the shake
   * compounds frame after frame and the camera leaves the world.
   */
  captureBase(camera: THREE.PerspectiveCamera): void {
    this.baseX = camera.position.x;
    this.baseY = camera.position.y;
    this.baseRz = camera.rotation.z;
    this.hasBase = true;
  }

  /** Writes the shake as a camera offset — visual only, never the body. */
  private applyOffset(camera: THREE.PerspectiveCamera, x: number, y: number, roll: number): void {
    if (!this.hasBase) this.captureBase(camera);
    camera.position.x = this.baseX + x;
    camera.position.y = this.baseY + y;
    camera.rotation.z = this.baseRz + roll;
  }

  /** Time scale for the world this frame: 1, or the stop's slow factor. */
  get timeScale(): number {
    return this.stopLeft > 0 ? this.stopScale : 1;
  }

  get isStopping(): boolean {
    return this.stopLeft > 0;
  }

  /** Exposed for the headless checks. */
  get traumaLevel(): number {
    return this.trauma;
  }
}
