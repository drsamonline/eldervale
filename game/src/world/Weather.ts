import * as THREE from 'three';
import type { Terrain } from './Terrain';

const PARTICLE_COUNT = 1400;
const BOX = { x: 46, y: 26, z: 46 };
const FADE_SPEED = 0.22;

/**
 * Rain cycle with a wet-surface pass.
 *
 * One `Points` draw call holds every drop in a box that follows the player; drops
 * that fall out of the bottom wrap back to the top. Intensity is a 0…1 number
 * that also drives the visual cost: at zero the system stops updating and hides
 * itself, so a dry hour costs nothing.
 */
export class Weather {
  intensity = 0;
  /** 'rain' or 'snow' — picked when a cycle flips. */
  mode: 'rain' | 'snow' = 'rain';

  private target = 0;
  private timer = 80;
  private readonly points: THREE.Points;
  private readonly positions: Float32Array;
  private readonly speeds: Float32Array;
  private readonly material: THREE.PointsMaterial;
  private readonly terrainMaterial: THREE.MeshStandardMaterial | null;
  /** Seconds until the next lightning strike while it is raining hard. */
  private strikeTimer = 12;
  /** 1 at the flash, decaying to 0 over a few frames. */
  private flash = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly terrain: Terrain,
    private readonly onStateChange?: (raining: boolean) => void,
    private readonly onLightning?: () => void,
  ) {
    this.positions = new Float32Array(PARTICLE_COUNT * 3);
    this.speeds = new Float32Array(PARTICLE_COUNT);
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      this.positions[i * 3] = (Math.random() - 0.5) * BOX.x;
      this.positions[i * 3 + 1] = Math.random() * BOX.y;
      this.positions[i * 3 + 2] = (Math.random() - 0.5) * BOX.z;
      this.speeds[i] = 13 + Math.random() * 9;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));

    this.material = new THREE.PointsMaterial({
      color: 0xbcd7e6,
      size: 0.09,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });

    this.points = new THREE.Points(geometry, this.material);
    this.points.name = 'rain';
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);

    const material = terrain.mesh.material;
    this.terrainMaterial = material instanceof THREE.MeshStandardMaterial ? material : null;
  }

  get isRaining(): boolean {
    return this.intensity > 0.15;
  }

  /** Current flash strength, 0…1 — exposed for tests. */
  get flashStrength(): number {
    return this.flash;
  }

  /** Fires a strike immediately (tests, or a scripted storm). */
  strike(): void {
    this.flash = 1;
    this.onLightning?.();
  }

  /** Skips the fade-in for tests and for a save that should start wet. */
  setIntensity(value: number): void {
    this.intensity = THREE.MathUtils.clamp(value, 0, 1);
    this.target = this.intensity;
  }

  update(dt: number, focus: THREE.Vector3, sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight, fog: THREE.Fog): void {
    // Weather cycle: flip between dry and wet on a timer.
    this.timer -= dt;
    if (this.timer <= 0) {
      this.target = this.target > 0.5 ? 0 : 1;
      this.timer = this.target > 0.5 ? 55 + Math.random() * 55 : 90 + Math.random() * 70;
      if (this.target > 0.5) this.mode = Math.random() < 0.4 ? 'snow' : 'rain';
      this.onStateChange?.(this.target > 0.5);
    }

    const delta = this.target - this.intensity;
    if (Math.abs(delta) > 0.001) {
      this.intensity += Math.sign(delta) * Math.min(Math.abs(delta), FADE_SPEED * dt);
    }

    // Lightning only when the rain is heavy; the flash decays fast, the thunder
    // follows a beat later so the two read as one event.
    if (this.intensity > 0.55) {
      this.strikeTimer -= dt;
      if (this.strikeTimer <= 0) {
        this.strikeTimer = 9 + Math.random() * 14;
        this.flash = 1;
        this.onLightning?.();
      }
    }
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 3.2);

    // Lighting and surface response.
    const wet = this.intensity;
    sun.intensity *= (1 - 0.45 * wet) * (1 + 3.2 * this.flash);
    hemi.intensity *= (1 - 0.2 * wet) * (1 + 2.4 * this.flash);
    fog.far *= 1 - 0.3 * wet;
    if (this.terrainMaterial) {
      // Snow settles rather than soaks: less glossy, and it lightens the ground.
      const snow = this.mode === 'snow' ? wet : 0;
      this.terrainMaterial.roughness = 0.96 - 0.46 * wet + 0.34 * snow;
      this.terrainMaterial.metalness = 0.16 * wet * (1 - snow);
      this.terrainMaterial.color.setScalar(1 - 0.18 * wet + 0.34 * snow);
    }

    if (this.intensity < 0.02) {
      this.points.visible = false;
      return;
    }

    this.points.visible = true;
    this.material.opacity = (this.mode === 'snow' ? 0.85 : 0.55) * this.intensity;
    this.material.size = this.mode === 'snow' ? 0.14 : 0.09;
    this.material.color.setHex(this.mode === 'snow' ? 0xf2f7ff : 0xbcd7e6);
    this.points.position.set(focus.x, focus.y, focus.z);

    const baseY = focus.y - 6;
    const snow = this.mode === 'snow';
    const wind = (snow ? 1.1 : 2.5) * this.intensity;
    const fallScale = snow ? 0.28 : 1;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const iy = i * 3 + 1;
      this.positions[iy] = this.positions[iy]! - this.speeds[i]! * fallScale * dt;
      this.positions[i * 3] = this.positions[i * 3]! + wind * dt;
      // Snow drifts sideways as it falls.
      if (snow) this.positions[i * 3 + 2] = this.positions[i * 3 + 2]! + Math.sin(this.positions[iy]! * 0.6 + i) * 0.35 * dt;
      if (this.positions[iy]! < -6) {
        this.positions[iy] = BOX.y - 6;
        this.positions[i * 3] = (Math.random() - 0.5) * BOX.x;
        this.positions[i * 3 + 2] = (Math.random() - 0.5) * BOX.z;
      }
    }
    void baseY;
    (this.points.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.scene.remove(this.points);
    this.points.geometry.dispose();
    this.material.dispose();
  }
}
