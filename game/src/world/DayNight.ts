import * as THREE from 'three';

/**
 * Six-minute day/night cycle.
 *
 * One directional "sun" orbits the world; the sky is a shader dome (no HDR
 * background) whose gradient, the fog colour and the light colours are all
 * lerped from the sun's elevation. The shadow camera follows the player so a
 * tight 64 m ortho frustum covers the whole play space at 2048².
 */

const CYCLE_SECONDS = 360;

const NIGHT_TOP = new THREE.Color(0x070d1e);
const NIGHT_HORIZON = new THREE.Color(0x1b2740);
const DUSK_TOP = new THREE.Color(0x2c3a68);
const DUSK_HORIZON = new THREE.Color(0xe08a52);
const DAY_TOP = new THREE.Color(0x3c74b8);
const DAY_HORIZON = new THREE.Color(0xa9d4e0);

const SUN_WARM = new THREE.Color(0xffb070);
const SUN_COOL = new THREE.Color(0xfff3dc);

export interface Lantern {
  light: THREE.PointLight;
  emissive: THREE.MeshStandardMaterial[];
  intensity: number;
}

export class DayNight {
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly sky: THREE.Mesh;
  readonly sunDir = new THREE.Vector3(0, 1, 0);
  readonly sunColor = new THREE.Color(0xffffff);
  readonly horizonColor = new THREE.Color(0xa9d4e0);

  timeOfDay = 0.32; // 0 = midnight, 0.5 = noon
  cycleSeconds = CYCLE_SECONDS;

  private readonly scene: THREE.Scene;
  private readonly skyUniforms: {
    uTop: { value: THREE.Color };
    uHorizon: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
  };
  private readonly lanterns: Lantern[] = [];
  private readonly fog: THREE.Fog;

  constructor(scene: THREE.Scene, shadowMapSize: number) {
    this.scene = scene;
    this.fog = scene.fog instanceof THREE.Fog ? scene.fog : new THREE.Fog(0xa9d4e0, 45, 190);
    scene.fog = this.fog;

    this.hemi = new THREE.HemisphereLight(0xbfe0ea, 0x2b3a2a, 1.1);
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xfff3dc, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    const cam = this.sun.shadow.camera;
    cam.left = -34;
    cam.right = 34;
    cam.top = 34;
    cam.bottom = -34;
    cam.near = 1;
    cam.far = 170;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.035;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.skyUniforms = {
      uTop: { value: DAY_TOP.clone() },
      uHorizon: { value: DAY_HORIZON.clone() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(0xffffff) },
    };

    const skyMaterial = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTop;
        uniform vec3 uHorizon;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        varying vec3 vWorld;

        void main() {
          vec3 dir = normalize(vWorld - cameraPosition);
          float h = dir.y;
          vec3 col = mix(uHorizon, uTop, smoothstep(-0.08, 0.55, h));
          float sun = max(dot(dir, normalize(uSunDir)), 0.0);
          col += uSunColor * pow(sun, 320.0) * 1.6;   // sun disc
          col += uSunColor * pow(sun, 9.0) * 0.16;    // halo
          col += uSunColor * pow(max(-h, 0.0), 3.0) * 0.04;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.sky = new THREE.Mesh(new THREE.SphereGeometry(420, 24, 16), skyMaterial);
    this.sky.name = 'sky';
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    this.setTime(this.timeOfDay);
  }

  registerLantern(lantern: Lantern): void {
    this.lanterns.push(lantern);
  }

  get isNight(): boolean {
    return this.sunDir.y < 0.02;
  }

  setTime(t: number): void {
    this.timeOfDay = ((t % 1) + 1) % 1;
    this.apply();
  }

  update(dt: number, focus: THREE.Vector3): void {
    this.timeOfDay = (this.timeOfDay + dt / this.cycleSeconds) % 1;
    this.apply();
    this.followFocus(focus);
  }

  private apply(): void {
    // Orbit: 0.25 = sunrise (east horizon), 0.5 = noon (overhead), 0.75 = sunset.
    const angle = (this.timeOfDay - 0.25) * Math.PI * 2;
    this.sunDir.set(Math.cos(angle), Math.sin(angle), 0.38).normalize();

    const elevation = this.sunDir.y;
    const day = THREE.MathUtils.smoothstep(elevation, -0.06, 0.28);
    const dusk = 1 - Math.min(1, Math.abs(elevation) / 0.32);

    const top = NIGHT_TOP.clone().lerp(DUSK_TOP, Math.min(1, dusk * 1.4)).lerp(DAY_TOP, day);
    const horizon = NIGHT_HORIZON.clone()
      .lerp(DUSK_HORIZON, Math.min(1, dusk * 1.5))
      .lerp(DAY_HORIZON, day);

    this.skyUniforms.uTop.value.copy(top);
    this.skyUniforms.uHorizon.value.copy(horizon);
    this.skyUniforms.uSunDir.value.copy(this.sunDir);
    this.sunColor.copy(SUN_WARM).lerp(SUN_COOL, Math.min(1, Math.max(0, elevation * 3)));
    this.skyUniforms.uSunColor.value.copy(this.sunColor).multiplyScalar(0.35 + day * 0.9);
    this.horizonColor.copy(horizon);

    this.fog.color.copy(horizon).lerp(top, 0.25);
    this.fog.near = THREE.MathUtils.lerp(28, 55, day);
    this.fog.far = THREE.MathUtils.lerp(120, 210, day);

    this.sun.color.copy(this.sunColor);
    this.sun.intensity = Math.max(0, elevation * 3.4) + 0.05;
    this.sun.castShadow = elevation > -0.02;

    this.hemi.intensity = THREE.MathUtils.lerp(0.22, 1.15, day);
    this.hemi.color.copy(horizon).lerp(new THREE.Color(0xbfe0ea), 0.5);
    this.hemi.groundColor.setHex(0x24301f);

    // Lanterns wake up as the sun drops.
    const lanternPower = 1 - THREE.MathUtils.smoothstep(elevation, -0.02, 0.18);
    for (const lantern of this.lanterns) {
      lantern.light.intensity = lantern.intensity * lanternPower;
      lantern.light.visible = lanternPower > 0.02;
      for (const mat of lantern.emissive) {
        mat.emissiveIntensity = 0.25 + lanternPower * 1.6;
      }
    }

    this.scene.environment = this.scene.environment; // keep IBL, only intensity changes below
  }

  private followFocus(focus: THREE.Vector3): void {
    // Snap the shadow frustum to the player; 70 m back along the sun vector.
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 70);
    this.sun.target.updateMatrixWorld();
    this.sky.position.copy(focus);
  }
}
