import * as THREE from 'three';

/**
 * Heightfield terrain.
 *
 * The heightfield is generated procedurally at boot instead of being shipped as
 * a PNG (no binary asset pipeline in this build), but the sampling API is the
 * same one a painted heightmap would use: bilinear lookup plus a
 * finite-difference normal for slope checks.
 *
 * Budget: 128×128 quads = 32,768 triangles (limit 65k), one draw call.
 */

const PADS = [
  { x: 0, z: 0, r: 46, h: 0.9 }, // village plateau
  { x: 62, z: -56, r: 26, h: 2.4 }, // dungeon shelf
  { x: 0, z: 108, r: 30, h: 1.6 }, // far bank village, across the river
  { x: 104, z: 46, r: 26, h: 4.2 }, // eastern hamlet, up on the ridge
  { x: 116, z: 36, r: 16, h: 4.6 }, // the barrow above it
  { x: 116, z: 20, r: 12, h: 4.6 }, // and its deep room
  // Eight cottage interiors, off the map edge.
  { x: -148, z: 112, r: 12, h: 3.6 },
  { x: -128, z: 112, r: 12, h: 3.6 },
  { x: -148, z: 126, r: 12, h: 3.6 },
  { x: -128, z: 126, r: 12, h: 3.6 },
  { x: -148, z: 140, r: 12, h: 3.6 },
  { x: -128, z: 140, r: 12, h: 3.6 },
  { x: -148, z: 154, r: 12, h: 3.6 },
  { x: -128, z: 154, r: 12, h: 3.6 },
];

export const WATER_LEVEL = -0.35;
const RIVER_Z = 72;
const RIVER_HALF_WIDTH = 16;

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  const u = smooth(xf);
  const v = smooth(yf);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

function fbm(x: number, y: number, octaves: number): number {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += valueNoise(x * frequency, y * frequency) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2.03;
  }
  return value / norm;
}

/** 1 inside `inner`, 0 outside `outer`, smooth in between. */
function falloff(inner: number, outer: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - inner) / (outer - inner)));
  return 1 - smooth(t);
}

export class Terrain {
  readonly mesh: THREE.Mesh;
  readonly water: THREE.Mesh;
  /**
   * Coarse, invisible copy of the heightfield used for downward ground rays.
   * 32×32 quads instead of 128×128 keeps the per-frame raycast cheap while the
   * visual mesh keeps its detail.
   */
  readonly collisionProxy: THREE.Mesh;
  readonly size: number;
  readonly segments: number;
  readonly res: number;
  private readonly heights: Float32Array;
  private readonly step: number;
  private readonly half: number;
  private waterUniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
  } | null = null;
  private readonly detailTexture: THREE.Texture;

  constructor(size = 320, segments = 128) {
    this.size = size;
    this.segments = segments;
    this.res = segments + 1;
    this.step = size / segments;
    this.half = size / 2;
    this.heights = new Float32Array(this.res * this.res);

    this.detailTexture = this.buildDetailTexture();

    const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
    geometry.rotateX(-Math.PI / 2);

    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(position.count * 3);
    const color = new THREE.Color();
    const grassLow = new THREE.Color(0x4f7a3f);
    const grassHigh = new THREE.Color(0x6f9455);
    const rock = new THREE.Color(0x6a6a72);
    const sand = new THREE.Color(0x9c9068);
    const dirt = new THREE.Color(0x6b5a3e);

    for (let iy = 0; iy < this.res; iy++) {
      for (let ix = 0; ix < this.res; ix++) {
        const x = -this.half + ix * this.step;
        const z = -this.half + iy * this.step;
        const h = this.computeHeight(x, z);
        const index = iy * this.res + ix;
        this.heights[index] = h;
        position.setY(index, h);

        // Slope from finite differences, used to pick rock vs grass.
        const hx = this.computeHeight(x + this.step, z) - this.computeHeight(x - this.step, z);
        const hz = this.computeHeight(x, z + this.step) - this.computeHeight(x, z - this.step);
        const slope = Math.hypot(hx, hz) / (2 * this.step);

        if (h < WATER_LEVEL + 0.55) color.copy(sand);
        else if (slope > 0.55) color.copy(rock).lerp(grassHigh, 0.15);
        else if (h < 1.2) color.copy(dirt).lerp(grassLow, 0.55);
        else color.copy(grassLow).lerp(grassHigh, Math.min(1, (h - 1) / 16));

        // Slight per-vertex noise breaks up the flat vertex-colour bands.
        const jitter = 0.92 + hash2(x * 0.7, z * 0.7) * 0.16;
        colors[index * 3] = color.r * jitter;
        colors[index * 3 + 1] = color.g * jitter;
        colors[index * 3 + 2] = color.b * jitter;
      }
    }
    position.needsUpdate = true;
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();

    this.detailTexture.repeat.set(48, 48);
    this.detailTexture.wrapS = THREE.RepeatWrapping;
    this.detailTexture.wrapT = THREE.RepeatWrapping;

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: this.detailTexture,
      roughness: 0.96,
      metalness: 0,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = 'terrain';
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;

    this.water = this.buildWater();
    this.collisionProxy = this.buildCollisionProxy();
  }

  private buildCollisionProxy(): THREE.Mesh {
    const segments = 32;
    const geometry = new THREE.PlaneGeometry(this.size, this.size, segments, segments);
    geometry.rotateX(-Math.PI / 2);
    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < position.count; i++) {
      position.setY(i, this.sampleHeight(position.getX(i), position.getZ(i)));
    }
    position.needsUpdate = true;
    geometry.computeBoundingSphere();
    const material = new THREE.MeshBasicMaterial({ visible: false });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'terrainCollisionProxy';
    mesh.visible = false;
    return mesh;
  }

  /** 1024² splat/detail mask: soft blobs that read as grass and dirt patches. */
  private buildDetailTexture(): THREE.Texture {
    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return new THREE.Texture();
    ctx.fillStyle = '#8a8a8a';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 2200; i++) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const r = 6 + Math.random() * 46;
      const shade = 90 + Math.floor(Math.random() * 90);
      ctx.fillStyle = `rgba(${shade},${shade},${shade},0.20)`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private buildWater(): THREE.Mesh {
    const geometry = new THREE.PlaneGeometry(this.size, RIVER_HALF_WIDTH * 2.4, 1, 1);
    geometry.rotateX(-Math.PI / 2);

    const uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(0xffffff) },
    };
    this.waterUniforms = uniforms;

    const material = new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorld;
        void main() {
          vUv = uv;
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        varying vec2 vUv;
        varying vec3 vWorld;

        // Two scrolling sine trains stand in for a normal map: cheap, no texture.
        vec3 waveNormal(vec2 p, float t) {
          float dx = 0.0;
          float dz = 0.0;
          dx += cos(p.x * 1.7 + t * 1.3) * 0.06;
          dz += cos(p.y * 2.1 - t * 1.1) * 0.06;
          dx += cos((p.x + p.y) * 3.3 + t * 2.2) * 0.03;
          dz += cos((p.x - p.y) * 2.9 - t * 1.9) * 0.03;
          return normalize(vec3(-dx, 1.0, -dz));
        }

        void main() {
          vec3 n = waveNormal(vWorld.xz, uTime);
          vec3 viewDir = normalize(cameraPosition - vWorld);
          float fresnel = pow(1.0 - clamp(dot(viewDir, n), 0.0, 1.0), 3.0);

          vec3 shallow = vec3(0.16, 0.44, 0.45);
          vec3 deep = vec3(0.03, 0.12, 0.20);
          vec3 col = mix(shallow, deep, clamp(fresnel * 1.6, 0.0, 1.0));

          vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
          float spec = pow(max(dot(n, halfVec), 0.0), 120.0);
          col += uSunColor * spec * 1.6;
          col += uSunColor * pow(max(dot(n, normalize(uSunDir)), 0.0), 6.0) * 0.06;

          float alpha = mix(0.72, 0.94, fresnel);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(0, WATER_LEVEL, RIVER_Z);
    mesh.name = 'water';
    mesh.receiveShadow = false;
    return mesh;
  }

  private computeHeight(x: number, z: number): number {
    // Base rolling hills.
    let h = fbm(x * 0.0075 + 12.3, z * 0.0075 - 4.1, 4);
    h = h * h * 34 - 4;

    // Flatten the village plateau and the dungeon shelf.
    for (const pad of PADS) {
      const d = Math.hypot(x - pad.x, z - pad.z);
      const w = falloff(pad.r * 0.45, pad.r, d);
      h = h * (1 - w) + pad.h * w;
    }

    // Carve the river channel that crosses the northern meadow.
    const wobble = Math.sin(x * 0.022) * 7 + Math.sin(x * 0.061) * 2.5;
    const riverDist = Math.abs(z - RIVER_Z - wobble);
    const riverMask = falloff(RIVER_HALF_WIDTH * 0.35, RIVER_HALF_WIDTH, riverDist);
    h = h * (1 - riverMask) + -3.2 * riverMask;

    return h;
  }

  /** Bilinear height lookup in world space. */
  sampleHeight(x: number, z: number): number {
    const fx = (x + this.half) / this.step;
    const fz = (z + this.half) / this.step;
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    if (ix < 0 || iz < 0 || ix >= this.res - 1 || iz >= this.res - 1) return this.computeHeight(x, z);
    const tx = fx - ix;
    const tz = fz - iz;
    const h00 = this.heights[iz * this.res + ix]!;
    const h10 = this.heights[iz * this.res + ix + 1]!;
    const h01 = this.heights[(iz + 1) * this.res + ix]!;
    const h11 = this.heights[(iz + 1) * this.res + ix + 1]!;
    const a = h00 * (1 - tx) + h10 * tx;
    const b = h01 * (1 - tx) + h11 * tx;
    return a * (1 - tz) + b * tz;
  }

  /** Surface normal from central differences; writes into `out` to avoid allocation. */
  sampleNormal(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const d = 0.6;
    const hx = this.sampleHeight(x + d, z) - this.sampleHeight(x - d, z);
    const hz = this.sampleHeight(x, z + d) - this.sampleHeight(x, z - d);
    return out.set(-hx, 2 * d, -hz).normalize();
  }

  /** Slope in radians (0 = flat). */
  slopeAt(x: number, z: number): number {
    const d = 0.6;
    const hx = this.sampleHeight(x + d, z) - this.sampleHeight(x - d, z);
    const hz = this.sampleHeight(x, z + d) - this.sampleHeight(x, z - d);
    return Math.atan(Math.hypot(hx, hz) / (2 * d));
  }

  update(dt: number, sunDir: THREE.Vector3, sunColor: THREE.Color): void {
    if (!this.waterUniforms) return;
    this.waterUniforms.uTime.value += dt;
    this.waterUniforms.uSunDir.value.copy(sunDir);
    this.waterUniforms.uSunColor.value.copy(sunColor);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.detailTexture.dispose();
    this.water.geometry.dispose();
    (this.water.material as THREE.Material).dispose();
    this.collisionProxy.geometry.dispose();
    (this.collisionProxy.material as THREE.Material).dispose();
  }
}
