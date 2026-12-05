import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import structuresJson from '../data/structures.json';
import { NavGrid } from './NavGrid';
import { hashSeed, scatter } from './seeded';
import type { Terrain } from './Terrain';
import type { DayNight, Lantern } from './DayNight';

/**
 * Builds the whole static world: village, dungeon, forest.
 *
 * Everything static is merged into a handful of meshes (one material each) so
 * the frame stays inside the 150 draw-call budget, and foliage is instanced with
 * three LOD tiers re-bucketed only when the player has moved far enough.
 */

export interface ColliderBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
}

export interface ColliderCyl {
  x: number;
  z: number;
  r: number;
  minY: number;
  maxY: number;
}

export type Collider = ColliderBox | ColliderCyl;

export interface HerbSpawn {
  id: string;
  position: THREE.Vector3;
  object: THREE.Object3D;
}

export type EnemySpawnType =
  | 'goblin'
  | 'hound'
  | 'warden'
  | 'archer'
  | 'brute'
  | 'alpha'
  | 'bog'
  | 'cultist'
  | 'choir'
  | 'knight'
  | 'ferryman'
  | 'debt'
  | 'dummy'
  | 'keeper';

export interface EnemySpawn {
  id: string;
  type: EnemySpawnType;
  position: THREE.Vector3;
  patrolRadius: number;
  /** Optional authored loop; enemies walk it while idle. */
  patrolRoute?: Array<{ x: number; z: number }>;
  boss?: boolean;
  /** Bosses sleep until the player walks into this circle. */
  arena?: { x: number; z: number; r: number };
}

export interface NpcSpawn {
  id: string;
  name: string;
  position: THREE.Vector3;
  yaw: number;
  questGiver: boolean;
}

export interface Lever {
  position: THREE.Vector3;
  handle: THREE.Object3D;
  opened: boolean;
}

const PROP_MATERIAL = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.92,
  metalness: 0.02,
  flatShading: true,
});

const FOLIAGE_MATERIAL = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.95,
  metalness: 0,
  flatShading: true,
});

PROP_MATERIAL.userData.shared = true;
FOLIAGE_MATERIAL.userData.shared = true;

/**
 * W-05: wind on the foliage. The offset is applied in the vertex shader and
 * scaled by height above the instance origin, so trunks stay planted and only
 * the canopy sways. One uniform drives every instanced tree at once.
 */
const windUniform = { value: 0 };
FOLIAGE_MATERIAL.onBeforeCompile = (shader) => {
  shader.uniforms.uWindTime = windUniform;
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
       uniform float uWindTime;`,
    )
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       // Height above the instance origin drives the sway amount.
       float sway = max(0.0, position.y) * 0.06;
       float phase = uWindTime * 1.6 + instanceMatrix[3].x * 0.35 + instanceMatrix[3].z * 0.27;
       transformed.x += sin(phase) * sway;
       transformed.z += cos(phase * 0.8) * sway * 0.6;`,
    );
};

/**
 * P-01: merges geometry into spatial chunks instead of one mesh, so the camera
 * frustum can drop the parts that are behind you. A cell of 32 m keeps the draw
 * count in the low tens while letting most of a village cull away.
 */
function mergeChunked(
  parts: THREE.BufferGeometry[],
  cell = 32,
): Array<{ geometry: THREE.BufferGeometry; centre: THREE.Vector3 }> {
  const buckets = new Map<string, { geometries: THREE.BufferGeometry[]; cx: number; cz: number }>();
  for (const part of parts) {
    part.computeBoundingBox();
    const box = part.boundingBox;
    if (!box) continue;
    const cx = (box.min.x + box.max.x) / 2;
    const cz = (box.min.z + box.max.z) / 2;
    const key = `${Math.floor(cx / cell)}:${Math.floor(cz / cell)}`;
    const bucket = buckets.get(key) ?? { geometries: [], cx: 0, cz: 0 };
    bucket.geometries.push(part);
    bucket.cx = cx;
    bucket.cz = cz;
    buckets.set(key, bucket);
  }

  const out: Array<{ geometry: THREE.BufferGeometry; centre: THREE.Vector3 }> = [];
  for (const bucket of buckets.values()) {
    const merged = mergeGeometries(bucket.geometries, false);
    if (merged) out.push({ geometry: merged, centre: new THREE.Vector3(bucket.cx, 0, bucket.cz) });
  }
  return out;
}

/** Moonpetal sites. Exported so a test can check the world can supply the quests. */
export const HERB_SPOTS: Array<[number, number]> = [
  [-28, 26],
  [34, 18],
  [-14, -34],
  [40, 44],
  [-46, -18],
  // Three more so the six-herb quest is a single trip, not a wait.
  [22, 34],
  [-38, 44],
  [58, 22],
];

/** Deterministic PRNG so the forest is identical across reloads. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function paint(geo: THREE.BufferGeometry, hex: number, shadeTop = true): THREE.BufferGeometry {
  const color = new THREE.Color(hex);
  const count = geo.getAttribute('position').count;
  const arr = new Float32Array(count * 3);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < count; i++) {
    const y = pos.getY(i);
    const k = shadeTop ? 0.84 + 0.16 * Math.min(1, Math.max(0, y / 4)) : 1;
    arr[i * 3] = color.r * k;
    arr[i * 3 + 1] = color.g * k;
    arr[i * 3 + 2] = color.b * k;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return paint(g, hex);
}

function cone(r: number, h: number, seg: number, x: number, y: number, z: number, hex: number): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(r, h, seg);
  g.translate(x, y, z);
  return paint(g, hex);
}

function cyl(
  rt: number,
  rb: number,
  h: number,
  seg: number,
  x: number,
  y: number,
  z: number,
  hex: number,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  g.translate(x, y, z);
  return paint(g, hex);
}

export class WorldBuilder {
  readonly group = new THREE.Group();
  readonly colliders: Collider[] = [];
  readonly cameraObstacles: THREE.Object3D[] = [];
  readonly groundMeshes: THREE.Object3D[] = [];
  readonly herbs: HerbSpawn[] = [];
  readonly enemySpawns: EnemySpawn[] = [];
  /** Authored patrol loops, referenced by name from the spawn table. */
  private readonly patrolRoutes: Record<string, Array<{ x: number; z: number }>> = {
    village_east: [
      { x: 38, z: 30 },
      { x: 52, z: 30 },
      { x: 52, z: 42 },
      { x: 38, z: 42 },
    ],
    bridge_north: [
      { x: -4, z: 10 },
      { x: 4, z: 10 },
      { x: 4, z: -6 },
      { x: -4, z: -6 },
    ],
    ridge_road: [
      { x: 100, z: 26 },
      { x: 112, z: 26 },
      { x: 112, z: 38 },
      { x: 100, z: 38 },
    ],
    dungeon_hall: [
      { x: 58, z: -50 },
      { x: 66, z: -50 },
      { x: 66, z: -60 },
      { x: 58, z: -60 },
    ],
  };
  /** Wind phase driving the foliage sway, exposed for tests and debug. */
  get windPhase(): number {
    return windUniform.value;
  }

  /** Coarse navigation for the dungeon; null until build() has run. */
  nav: NavGrid | null = null;
  readonly npcSpawns: NpcSpawn[] = [];
  /** One entry per cottage door; every door leads to the same shared room. */
  readonly doors: Array<{ name: string; x: number; z: number; y: number; yaw: number }> = [];
  /** Where the player appears inside, and the door that leads back out. */
  /** One entry per cottage room; doors[i] leads to interiors[i]. */
  readonly interiors: Array<{
    name: string;
    spawn: THREE.Vector3;
    exit: THREE.Vector3;
    hearth: THREE.Vector3;
  }> = [];
  /** Kept for the first room so older call sites still work. */
  readonly interiorSpawn = new THREE.Vector3(-140, 3.6, 132);
  private interiorLight: THREE.PointLight | null = null;

  /** Lights the room the player is standing in; call with -1 when outside. */
  placeInteriorLight(index: number): void {
    const light = this.interiorLight;
    if (!light) return;
    const room = this.interiors[index];
    if (!room) {
      light.intensity = 0;
      return;
    }
    light.intensity = 12;
    light.position.set(room.hearth.x, room.hearth.y + 1.3, room.hearth.z);
  }

  /** Village stash chest, beside the well. */
  readonly stashChest = { x: 3.4, z: 15.2 };
  /** Trader stall, opposite the stash. */
  readonly shopSpot = { x: -4.2, z: 16.0 };
  /** Second stall, up at the eastern hamlet. */
  readonly hamletShopSpot = { x: 110, z: 52 };
  /** Dungeon meshes tagged by zone, for P-05 zone culling. */
  private readonly dungeonMeshes: Array<{ mesh: THREE.Mesh; zone: string }> = [];
  /** Dungeon ceiling; fades when the camera rises above it. */
  private ceilingMesh: THREE.Mesh | null = null;
  /** Where the River's Debt surfaces once the far-bank chain is done. */
  readonly debtSite = { x: -34, z: 104 };
  /** Rune circle at the north cairn: lights when the snow ritual starts. */
  private ritualRune: THREE.Mesh | null = null;
  readonly ritualSite = { x: 12, z: 128 };
  /** Shrine at the village edge — dark until the vale quest completes. */
  private shrineGroup: THREE.Group | null = null;
  private shrineLight: THREE.PointLight | null = null;
  private shrineLit = false;
  /** Loot chest on the Warden's platform; sealed until the boss dies. */
  arenaChest = { x: 62, y: 8.4, z: -80, opened: false, unlocked: false };
  private chestLid: THREE.Object3D | null = null;
  /** Where the player stands to use the cottage hearth. */
  interiorHearth = new THREE.Vector3(-140, 3.6, 132);
  /** Top of the dungeon's second level, where the Warden waits. */
  upperPlatform = { x: 62, y: 8.4, z: -74 };
  /** Portcullis at the stair head; closed while the arena fight runs. */
  private gateMesh: THREE.Mesh | null = null;
  private gateCollider: ColliderBox | null = null;
  private gateClosed = false;
  readonly interiorExit = new THREE.Vector3(-140, 3.6, 143.4);
  readonly worldRadius = 148;
  lever: Lever = { position: new THREE.Vector3(), handle: new THREE.Object3D(), opened: false };
  /** The barrow's inner door: a slab that drops its collider when the keeper dies. */
  private barrowDoor: THREE.Mesh | null = null;
  private barrowCollider: Collider | null = null;
  barrowOpened = false;

  private readonly lanterns: Lantern[] = [];
  private readonly trees: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [];
  private readonly treeTiers: THREE.InstancedMesh[] = [];
  private readonly bucketOrigin = new THREE.Vector3(9999, 0, 9999);
  private doorMesh: THREE.Object3D | null = null;
  private doorCollider: ColliderBox | null = null;
  private readonly tempMatrix = new THREE.Matrix4();
  private readonly tempQuat = new THREE.Quaternion();
  private readonly tempVec = new THREE.Vector3();
  private readonly tempScale = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly rng = mulberry32(0x5eed1234);

  /**
   * Seed for the barrow's interior layout. Set before build(); the same seed
   * produces the same room, which is what makes the save mean anything.
   */
  worldSeed = 1;

  build(terrain: Terrain, dayNight: DayNight): void {
    this.buildVillage(terrain, dayNight);
    this.buildShrine(terrain);
    this.buildStashChest(terrain);
    this.buildShopStall(terrain);
    this.buildHamletStall(terrain);
    this.buildRitualRune(terrain);
    this.buildStructures(terrain);
    // The dungeon is the only place where walking straight at the player fails,
    // so the navigation grid covers just its footprint.
    this.nav = new NavGrid({ minX: 48, maxX: 76, minZ: -86, maxZ: -44 }, this.colliders);
    this.buildDungeonUpper();
    this.buildBarrowSeal();
    this.buildBarrowInterior();
    this.buildDungeonCeiling();
    this.buildBridge();
    this.buildNorthVillage(terrain);
    this.buildInteriors(terrain);
    this.buildDungeon();
    this.buildForest(terrain);
    this.buildHerbs(terrain);
    this.buildSpawns(terrain);
    this.groundMeshes.push(terrain.mesh);
  }

  // ---------------------------------------------------------------- village
  private buildVillage(terrain: Terrain, dayNight: DayNight): void {
    const parts: THREE.BufferGeometry[] = [];
    const wallColours = [0xcfc0a4, 0xbfae90, 0xd6cbb2, 0xc4b299];
    const roofColours = [0x8a4a3c, 0x6a4a34, 0x7a5540, 0x5f4436];

    // Eight cottages on a ring, each turned to face the village well.
    const count = 8;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + 0.22;
      const radius = 21 + this.rng() * 5;
      const cx = Math.cos(angle) * radius;
      const cz = Math.sin(angle) * radius;
      const w = 5 + this.rng() * 2.5;
      const d = 4.4 + this.rng() * 2;
      const h = 3 + this.rng() * 1.2;
      const groundY = terrain.sampleHeight(cx, cz);
      const yaw = -angle + Math.PI / 2;

      const local: THREE.BufferGeometry[] = [];
      local.push(box(w, h, d, 0, h / 2, 0, wallColours[i % wallColours.length]!));
      // Roof: four-sided pyramid rotated 45° to sit on the box.
      const roof = new THREE.ConeGeometry(Math.hypot(w, d) * 0.56, 1.9, 4);
      roof.rotateY(Math.PI / 4);
      roof.translate(0, h + 0.95, 0);
      local.push(paint(roof, roofColours[i % roofColours.length]!));
      // Door + windows so the facade reads from a distance.
      local.push(box(1.1, 2, 0.16, 0, 1, d / 2 + 0.02, 0x4a3524));
      local.push(box(0.9, 0.9, 0.12, w * 0.28, h * 0.62, d / 2 + 0.02, 0xf0d68a));
      local.push(box(0.9, 0.9, 0.12, -w * 0.28, h * 0.62, d / 2 + 0.02, 0xf0d68a));

      const merged = mergeGeometries(local, false);
      local.forEach((g) => g.dispose());
      if (!merged) continue;
      const m = new THREE.Matrix4().makeRotationY(yaw);
      m.setPosition(cx, groundY, cz);
      merged.applyMatrix4(m);
      parts.push(merged);

      // AABB of the rotated footprint — slightly generous, never lets you through.
      const c = Math.abs(Math.cos(yaw));
      const s = Math.abs(Math.sin(yaw));
      const halfX = (w / 2) * c + (d / 2) * s;
      const halfZ = (w / 2) * s + (d / 2) * c;
      this.colliders.push({
        minX: cx - halfX,
        maxX: cx + halfX,
        minZ: cz - halfZ,
        maxZ: cz + halfZ,
        minY: groundY - 1,
        maxY: groundY + h + 2,
      });

      // The door sits on the local +Z face; rotate it into the world.
      const doorLocalZ = d / 2 + 0.6;
      this.doors.push({
        name: `Cottage ${i + 1}`,
        x: cx + Math.sin(yaw) * doorLocalZ,
        z: cz + Math.cos(yaw) * doorLocalZ,
        y: groundY,
        yaw,
      });
    }

    // Well at the centre of the village.
    const wellY = terrain.sampleHeight(0, 0);
    parts.push(cyl(1.5, 1.7, 1.1, 10, 0, wellY + 0.55, 0, 0x8b8377));
    parts.push(cyl(1.25, 1.25, 0.12, 10, 0, wellY + 1.12, 0, 0x1c2a33));
    parts.push(cyl(0.12, 0.12, 2.6, 5, 1.5, wellY + 1.3, 0, 0x5a4632));
    parts.push(cyl(0.12, 0.12, 2.6, 5, -1.5, wellY + 1.3, 0, 0x5a4632));
    parts.push(cone(2.1, 1.1, 4, 0, wellY + 2.9, 0, 0x6a4a34));
    this.colliders.push({ x: 0, z: 0, r: 1.8, minY: wellY - 1, maxY: wellY + 3 });

    // Fence ring with two gaps, so the village reads as enclosed but walkable.
    const fenceRadius = 31;
    for (let i = 0; i < 74; i++) {
      const a = (i / 74) * Math.PI * 2;
      if (a > 0.55 && a < 0.95) continue; // gap
      if (a > 3.5 && a < 3.9) continue; // gap
      const fx = Math.cos(a) * fenceRadius;
      const fz = Math.sin(a) * fenceRadius;
      const fy = terrain.sampleHeight(fx, fz);
      parts.push(box(0.16, 1.15, 0.16, fx, fy + 0.58, fz, 0x6b5638));
      if (i % 2 === 0) {
        const nx = Math.cos(a + 0.042) * fenceRadius;
        const nz = Math.sin(a + 0.042) * fenceRadius;
        const ny = terrain.sampleHeight(nx, nz);
        const rail = box(0.1, 0.1, 1.9, 0, 0, 0, 0x7a6440);
        rail.rotateY(-a);
        rail.translate((fx + nx) / 2, (fy + ny) / 2 + 0.72, (fz + nz) / 2);
        parts.push(rail);
      }
    }

    // Lantern posts around the well.
    const lanternGlobes: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.4;
      const lx = Math.cos(a) * 9;
      const lz = Math.sin(a) * 9;
      const ly = terrain.sampleHeight(lx, lz);
      parts.push(box(0.16, 2.6, 0.16, lx, ly + 1.3, lz, 0x3d3428));
      parts.push(box(0.44, 0.44, 0.44, lx, ly + 2.72, lz, 0x2c2620));
      lanternGlobes.push(new THREE.SphereGeometry(0.19, 8, 6).translate(lx, ly + 2.72, lz));

      // Only three of the six cast real light — point lights are expensive.
      if (i % 2 === 0) {
        const light = new THREE.PointLight(0xffb066, 0, 17, 2);
        light.position.set(lx, ly + 2.7, lz);
        this.group.add(light);
        const mat = new THREE.MeshStandardMaterial({
          color: 0xffd9a0,
          emissive: new THREE.Color(0xffb066),
          emissiveIntensity: 0.3,
          roughness: 0.6,
        });
        const lantern: Lantern = { light, emissive: [mat], intensity: 16 };
        this.lanterns.push(lantern);
        dayNight.registerLantern(lantern);
      }
    }

    const villageChunks = mergeChunked(parts, 32);
    parts.forEach((g) => g.dispose());
    for (const [index, chunk] of villageChunks.entries()) {
      const mesh = new THREE.Mesh(chunk.geometry, PROP_MATERIAL);
      mesh.name = `village_chunk_${index}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.cameraObstacles.push(mesh);
    }

    const globeMat = new THREE.MeshStandardMaterial({
      color: 0xffd9a0,
      emissive: new THREE.Color(0xffb066),
      emissiveIntensity: 0.4,
      roughness: 0.5,
    });
    globeMat.userData.shared = true;
    const globeGeo = mergeGeometries(lanternGlobes, false);
    lanternGlobes.forEach((g) => g.dispose());
    if (globeGeo) {
      const mesh = new THREE.Mesh(globeGeo, globeMat);
      mesh.name = 'lanternGlobes';
      this.group.add(mesh);
      // Registered so the day/night cycle can drive the emissive at dusk.
      const lantern = this.lanterns[0];
      if (lantern) lantern.emissive.push(globeMat);
      else {
        dayNight.registerLantern({
          light: new THREE.PointLight(0xffb066, 0, 1, 2),
          emissive: [globeMat],
          intensity: 0,
        });
      }
    }
  }

  /**
   * Second dungeon level: a stair out of room B onto a platform above it, where
   * the Warden waits. Every piece is a thin slab (minY near its own top) so the
   * platform does not block the room underneath.
   */
  private buildDungeonUpper(): void {
    const originX = 62;
    const originZ = -56;
    const baseY = 2.4;
    const parts: THREE.BufferGeometry[] = [];
    const stairs: Array<{ x: number; z: number; top: number }> = [];

    // 20 steps climbing north along the east side of room B.
    const steps = 20;
    const rise = 0.3;
    const run = 0.4;
    for (let i = 0; i < steps; i++) {
      const top = baseY + (i + 1) * rise;
      const z = originZ - 14 - i * run;
      parts.push(box(2.4, 0.3, run + 0.02, originX + 4.6, top - 0.15, z, i % 2 ? 0x6d6455 : 0x76705f));
      stairs.push({ x: originX + 4.6, z, top });
    }

    const platformY = baseY + steps * rise; // 8.4
    parts.push(box(12, 0.4, 12, originX, platformY - 0.2, originZ - 18, 0x6a6255));
    // A low parapet so the platform reads as a place, not a floating slab.
    parts.push(box(12, 0.9, 0.4, originX, platformY + 0.45, originZ - 24, 0x5c564a));
    parts.push(box(0.4, 0.9, 12, originX - 5.8, platformY + 0.45, originZ - 18, 0x5c564a));
    parts.push(box(0.4, 0.9, 12, originX + 5.8, platformY + 0.45, originZ - 18, 0x5c564a));
    // Two braziers to light the arena.
    for (const dx of [-3.4, 3.4]) {
      parts.push(cyl(0.22, 0.3, 1.1, 6, originX + dx, platformY + 0.55, originZ - 22.5, 0x4a4238));
      parts.push(box(0.5, 0.35, 0.5, originX + dx, platformY + 1.2, originZ - 22.5, 0xff8a3a));
    }

    const merged = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
    if (merged) {
      const mesh = new THREE.Mesh(merged, PROP_MATERIAL);
      mesh.name = 'dungeonUpper';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.cameraObstacles.push(mesh);
    }

    // Thin colliders: stand on them, walk under them.
    for (const step of stairs) {
      this.colliders.push({
        minX: step.x - 1.2,
        maxX: step.x + 1.2,
        minZ: step.z - run / 2 - 0.01,
        maxZ: step.z + run / 2 + 0.01,
        minY: step.top - 0.3,
        maxY: step.top,
      });
    }
    this.colliders.push({
      minX: originX - 6,
      maxX: originX + 6,
      minZ: originZ - 24,
      maxZ: originZ - 12,
      minY: platformY - 0.4,
      maxY: platformY,
    });
    for (const dx of [-5.8, 5.8]) {
      this.colliders.push({
        minX: originX + dx - 0.2,
        maxX: originX + dx + 0.2,
        minZ: originZ - 24,
        maxZ: originZ - 12,
        minY: platformY,
        maxY: platformY + 0.9,
      });
    }

    // A point light so the arena is not lit by daylight alone.
    const brazier = new THREE.PointLight(0xff8a3a, 16, 18, 2);
    brazier.position.set(originX, platformY + 1.6, originZ - 22);
    this.group.add(brazier);

    this.upperPlatform = { x: originX, y: platformY, z: originZ - 18 };

    // Reward chest against the far parapet.
    const chestX = originX;
    const chestZ = originZ - 23;
    const chest = new THREE.Group();
    chest.position.set(chestX, platformY, chestZ);
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(1.2, 0.7, 0.8),
      new THREE.MeshStandardMaterial({ color: 0x5a4128, roughness: 0.85 }),
    );
    body.position.y = 0.35;
    body.castShadow = true;
    const lid = new THREE.Mesh(
      new THREE.BoxGeometry(1.24, 0.24, 0.84),
      new THREE.MeshStandardMaterial({ color: 0x6d5033, roughness: 0.8 }),
    );
    lid.position.set(0, 0.76, -0.4);
    // Hinge the lid at its back edge so it can swing open.
    lid.geometry.translate(0, 0, 0.42);
    lid.position.set(0, 0.76, -0.02);
    lid.castShadow = true;
    chest.add(body, lid);
    this.group.add(chest);
    this.chestLid = lid;
    this.arenaChest = { x: chestX, y: platformY, z: chestZ, opened: false, unlocked: false };

    // Portcullis across the stair head, hidden until the fight starts.
    const gateGeometry = new THREE.BoxGeometry(3.2, 2.6, 0.3);
    const gateMaterial = new THREE.MeshStandardMaterial({ color: 0x4a4038, roughness: 0.7, metalness: 0.4 });
    const gate = new THREE.Mesh(gateGeometry, gateMaterial);
    gate.position.set(originX + 4.6, platformY + 1.3, originZ - 12.6);
    gate.visible = false;
    gate.castShadow = true;
    this.group.add(gate);
    this.gateMesh = gate;
    this.gateCollider = {
      minX: originX + 3.0,
      maxX: originX + 6.2,
      minZ: originZ - 12.8,
      maxZ: originZ - 12.4,
      minY: platformY,
      maxY: platformY + 2.6,
    };
  }

  /**
   * One shared cottage interior, parked in the far corner of the heightfield
   * (a flat pad at -140, 140). Every door teleports here; the exit teleports you
   * back to the door you used, which is cheaper and steadier than eight rooms.
   */
  /**
   * Eight cottage interiors, one per door, laid out on pads beyond the map ring.
   * Each room shares the shell (walls, ceiling, doorway) but takes its own
   * furniture layout, wall colour and hearth position, so no two doors lead to
   * the same place.
   */
  private buildInteriors(terrain: Terrain): void {
    const w = 12;
    const d = 10;
    const h = 3.4;

    for (let i = 0; i < 8; i++) {
      const cx = -148 + (i % 2) * 20;
      const cz = 112 + Math.floor(i / 2) * 14;
      const baseY = terrain.sampleHeight(cx, cz);
      const parts: THREE.BufferGeometry[] = [];
      // Alternate the timber tone so rooms read as different houses.
      const wallColour = i % 2 === 0 ? 0x8a7256 : 0x7d6a52;
      const floorColour = i % 3 === 0 ? 0x6b5540 : 0x5f4c39;

      parts.push(box(w + 1.2, 0.4, d + 1.2, 0, 0.2, 0, floorColour));
      parts.push(box(w, h, 0.4, 0, h / 2, -d / 2, wallColour));
      parts.push(box(0.4, h, d, -w / 2, h / 2, 0, wallColour));
      parts.push(box(0.4, h, d, w / 2, h / 2, 0, wallColour));
      parts.push(box(4.4, h, 0.4, -3.8, h / 2, d / 2, wallColour));
      parts.push(box(4.4, h, 0.4, 3.8, h / 2, d / 2, wallColour));
      parts.push(box(3.2, 0.9, 0.4, 0, h - 0.45, d / 2, wallColour));
      parts.push(box(13, 0.4, 11, 0, h + 0.2, 0, 0x5a4530));

      // Hearth: always on the back wall, but left, centre or right per room.
      const hearthX = [-3.6, 0, 3.6][i % 3]!;
      parts.push(box(2.4, 1.6, 1.2, hearthX, 0.8, -d / 2 + 0.9, 0x6a6258));
      parts.push(box(1.4, 0.9, 0.3, hearthX, 0.9, -d / 2 + 1.55, 0xff8a3a));

      // Furniture variants, cycled so neighbours differ.
      const variant = i % 4;
      if (variant === 0) {
        parts.push(box(2.6, 0.18, 1.4, -3.2, 1.05, 1.4, 0x7a5f42));
        parts.push(box(0.18, 1, 0.18, -4.2, 0.5, 0.9, 0x5a4530));
        parts.push(box(0.18, 1, 0.18, -2.2, 0.5, 1.9, 0x5a4530));
        parts.push(box(2, 0.5, 1.2, 3.6, 0.55, 1.8, 0x8a7a5c));
        parts.push(box(2, 0.25, 0.6, 3.6, 0.85, 1.4, 0xb8ab8c));
      } else if (variant === 1) {
        // Two beds and a shelf — a family room.
        parts.push(box(1.8, 0.5, 1.1, -3.8, 0.55, 2, 0x8a7a5c));
        parts.push(box(1.8, 0.5, 1.1, -3.8, 0.55, -0.6, 0x8a7a5c));
        parts.push(box(3, 0.2, 0.4, 2.6, 1.6, -d / 2 + 0.5, 0x6a4a2a));
      } else if (variant === 2) {
        // Workshop: bench, stool, crate stack.
        parts.push(box(3.4, 0.16, 1.1, 2.4, 1, 0.6, 0x7a5f42));
        parts.push(box(0.4, 1, 0.4, 1.2, 0.5, 0.6, 0x5a4530));
        parts.push(box(0.4, 1, 0.4, 3.6, 0.5, 0.6, 0x5a4530));
        parts.push(box(1, 1, 1, -4, 0.5, 0.8, 0x6a4a2a));
        parts.push(box(0.8, 0.8, 0.8, -4, 1.4, 0.8, 0x7a5a36));
      } else {
        // Storeroom: barrels and a long table.
        parts.push(box(2.8, 0.18, 1.2, 0, 1.05, 1.2, 0x7a5f42));
        parts.push(cyl(0.45, 0.45, 1.1, 8, -3.6, 0.55, -1.4, 0x6a4a2a));
        parts.push(cyl(0.45, 0.45, 1.1, 8, -2.5, 0.55, -1.9, 0x6a4a2a));
        parts.push(box(1.1, 0.8, 0.8, 4.4, 0.7, -1.6, 0x6a4a2a));
      }

      const merged = mergeGeometries(parts, false);
      parts.forEach((g) => g.dispose());
      if (merged) {
        merged.translate(cx, baseY, cz);
        const mesh = new THREE.Mesh(merged, PROP_MATERIAL);
        mesh.name = `interior-${i}`;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.group.add(mesh);
        this.cameraObstacles.push(mesh);
      }

      const wall = (minX: number, maxX: number, minZ: number, maxZ: number) => {
        this.colliders.push({
          minX: cx + minX,
          maxX: cx + maxX,
          minZ: cz + minZ,
          maxZ: cz + maxZ,
          minY: baseY,
          maxY: baseY + h,
        });
      };
      wall(-w / 2 - 0.2, w / 2 + 0.2, -d / 2 - 0.2, -d / 2 + 0.2);
      wall(-w / 2 - 0.2, -w / 2 + 0.2, -d / 2, d / 2);
      wall(w / 2 - 0.2, w / 2 + 0.2, -d / 2, d / 2);
      wall(-w / 2, -1.6, d / 2 - 0.2, d / 2 + 0.2);
      wall(1.6, w / 2, d / 2 - 0.2, d / 2 + 0.2);

      this.interiors.push({
        name: `Room ${i + 1}`,
        spawn: new THREE.Vector3(cx, baseY + 0.1, cz + d / 2 - 1.6),
        exit: new THREE.Vector3(cx, baseY + 0.1, cz + d / 2 - 0.4),
        hearth: new THREE.Vector3(cx + hearthX, baseY + 0.1, cz - d / 2 + 1.8),
      });
    }

    // One light, moved to whichever room the player is in: eight live point
    // lights would cost every material in the scene, indoors or not.
    this.interiorLight = new THREE.PointLight(0xff9a4a, 0, 14, 2);
    this.group.add(this.interiorLight);

    const first = this.interiors[0]!;
    this.interiorSpawn.copy(first.spawn);
    this.interiorExit.copy(first.exit);
    this.interiorHearth.copy(first.hearth);
  }

  /** Stone span across the river — the only dry way to the far bank. */
  private buildBridge(): void {
    const parts: THREE.BufferGeometry[] = [];
    const deckY = 1.0;
    const zFrom = 50;
    const zTo = 94;
    const span = zTo - zFrom;
    const midZ = (zFrom + zTo) / 2;

    parts.push(box(10, 0.4, span, 0, deckY, midZ, 0x7d7466));
    // Railings, plus a stone pier at each end.
    parts.push(box(0.35, 1.0, span, -4.8, deckY + 0.6, midZ, 0x6d6455));
    parts.push(box(0.35, 1.0, span, 4.8, deckY + 0.6, midZ, 0x6d6455));
    parts.push(box(11, 1.6, 3, 0, deckY - 0.6, zFrom + 1.5, 0x6a6255));
    parts.push(box(11, 1.6, 3, 0, deckY - 0.6, zTo - 1.5, 0x6a6255));
    // Loose planks so the deck does not read as one flat slab.
    for (let i = 0; i < 18; i++) {
      const z = zFrom + 2 + i * ((span - 4) / 18);
      parts.push(box(9.6, 0.08, 0.5, 0, deckY + 0.22, z, i % 2 ? 0x8a8071 : 0x847a6b));
    }

    const merged = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
    if (merged) {
      const mesh = new THREE.Mesh(merged, PROP_MATERIAL);
      mesh.name = 'bridge';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.cameraObstacles.push(mesh);
    }

    // The deck is walkable: a collider whose top is the surface you stand on.
    this.colliders.push({
      minX: -5,
      maxX: 5,
      minZ: zFrom,
      maxZ: zTo,
      minY: -3,
      maxY: deckY + 0.2,
    });
    // Railings stop you walking off the side.
    for (const x of [-4.8, 4.8]) {
      this.colliders.push({
        minX: x - 0.2,
        maxX: x + 0.2,
        minZ: zFrom,
        maxZ: zTo,
        minY: deckY,
        maxY: deckY + 1.1,
      });
    }
  }

  /**
   * Data-driven props from structures.json: a list of primitives per structure,
   * merged into one mesh (one draw call) with a collider per solid part. This is
   * the authoring path for new world geometry — no code changes needed.
   */
  private buildStructures(terrain: Terrain): void {
    type Part = {
      shape: 'box' | 'cyl' | 'cone';
      size: number[];
      offset: number[];
      colour: number;
      solid?: boolean;
    };
    type Structure = { id: string; x: number; z: number; parts: Part[] };
    const file = structuresJson as unknown as { structures: Structure[] };

    for (const structure of file.structures) {
      const groundY = terrain.sampleHeight(structure.x, structure.z);
      const geometries: THREE.BufferGeometry[] = [];

      for (const part of structure.parts) {
        const [a = 1, b = 1, c = 1, d = 8] = part.size;
        let geometry: THREE.BufferGeometry;
        if (part.shape === 'box') geometry = new THREE.BoxGeometry(a, b, c);
        else if (part.shape === 'cyl') geometry = new THREE.CylinderGeometry(a, b, c, d);
        else geometry = new THREE.ConeGeometry(a, b, c);

        const [ox = 0, oy = 0, oz = 0] = part.offset;
        geometry.translate(ox, oy, oz);
        geometries.push(paint(geometry, part.colour));

        if (!part.solid) continue;
        // Solid parts get a box collider sized to the primitive's footprint.
        const halfX = part.shape === 'box' ? a / 2 : a;
        const halfZ = part.shape === 'box' ? c / 2 : a;
        const height = part.shape === 'cone' ? b : b === 0 ? c : c;
        this.colliders.push({
          minX: structure.x + ox - halfX,
          maxX: structure.x + ox + halfX,
          minZ: structure.z + oz - halfZ,
          maxZ: structure.z + oz + halfZ,
          minY: groundY - 1,
          maxY: groundY + oy + height,
        });
      }

      const merged = mergeGeometries(geometries, false);
      geometries.forEach((g) => g.dispose());
      if (!merged) continue;
      merged.translate(structure.x, groundY, structure.z);
      const mesh = new THREE.Mesh(merged, PROP_MATERIAL);
      mesh.name = structure.id;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.cameraObstacles.push(mesh);
    }
  }

  /**
   * A slab over the dungeon so it stops being open to the sky. The camera rises
   * above it when you look down the corridor, so the material is transparent and
   * fades out rather than blocking the view.
   */
  private buildDungeonCeiling(): void {
    const geometry = new THREE.PlaneGeometry(30, 44);
    geometry.rotateX(Math.PI / 2);
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        color: 0x3a3730,
        roughness: 0.95,
        metalness: 0,
        transparent: true,
        opacity: 1,
        side: THREE.DoubleSide,
      }),
    );
    mesh.position.set(62, 7.2, -66);
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.ceilingMesh = mesh;
    this.ceilingY = 7.2;
  }

  /**
   * Broad phase for the ground query: true when a solid collider could be under
   * the player. The raycast only runs when this says yes, which is rarely true
   * in the open field.
   */
  hasPropNear(x: number, z: number, radius: number): boolean {
    for (const collider of this.colliders) {
      if ('r' in collider) {
        if (Math.hypot(x - collider.x, z - collider.z) < collider.r + radius) return true;
        continue;
      }
      if (
        x > collider.minX - radius &&
        x < collider.maxX + radius &&
        z > collider.minZ - radius &&
        z < collider.maxZ + radius
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * P-05: hides the dungeon room the player is not standing in. Zone culling,
   * not a depth prepass — the two rooms are separated by a wall, so the far one
   * can never be visible from the near one.
   */
  setDungeonZone(playerZ: number): void {
    for (const entry of this.dungeonMeshes) {
      const inNear = playerZ > -66;
      entry.mesh.visible = entry.zone === 'dungeon_near' ? inNear : !inNear;
    }
  }

  /** Fades the ceiling when the camera is above it, so the view stays clear. */
  setCeilingFade(cameraY: number): void {
    const mesh = this.ceilingMesh;
    if (!mesh) return;
    const material = mesh.material as THREE.MeshStandardMaterial;
    const above = cameraY > this.ceilingY - 0.4;
    const target = above ? 0.12 : 1;
    material.opacity += (target - material.opacity) * 0.15;
    material.depthWrite = material.opacity > 0.6;
  }

  /** Height of the dungeon ceiling slab. */
  ceilingY = 7.2;

  /**
   * The barrow's deep room, seeded: three pillars to fight around and two
   * keepers, both placed from the run's seed so a second visit is not the same
   * room, and a reload is.
   */
  private buildBarrowInterior(): void {
    const roomX = 116;
    const roomZ = 20;
    const half = 4.4;
    const pillars = scatter(hashSeed(this.worldSeed), {
      cx: roomX,
      cz: roomZ,
      halfX: half,
      halfZ: half,
      spacing: 2.6,
      count: 3,
    });

    for (const [index, point] of pillars.entries()) {
      const height = 2.6;
      const geometry = box(0.9, height, 0.9, point.x, 4.6 + height / 2, point.z, 0x4a4a48);
      const mesh = new THREE.Mesh(geometry, PROP_MATERIAL);
      mesh.name = `barrow_pillar_${index}`;
      mesh.castShadow = true;
      this.group.add(mesh);
      this.colliders.push({
        minX: point.x - 0.45,
        maxX: point.x + 0.45,
        minZ: point.z - 0.45,
        maxZ: point.z + 0.45,
        minY: 4.2,
        maxY: 4.6 + height,
      });
    }

    // Two keepers, at seeded points away from the pillars.
    const keepers = scatter(hashSeed(this.worldSeed + 977), {
      cx: roomX,
      cz: roomZ,
      halfX: half,
      halfZ: half,
      spacing: 2.2,
      count: 2,
    });
    for (const [index, point] of keepers.entries()) {
      this.enemySpawns.push({
        id: `barrow_keeper_${index}`,
        type: 'keeper',
        position: new THREE.Vector3(point.x, 4.9, point.z),
        patrolRadius: 2,
      });
    }
  }

  /** A slab between the barrow hall and its deep room. */
  private buildBarrowSeal(): void {
    const geometry = box(3.4, 3, 0.5, 0, 1.5, 0, 0x6d6a63);
    const mesh = new THREE.Mesh(geometry, PROP_MATERIAL);
    mesh.name = 'barrow_seal';
    mesh.position.set(116, 4.6, 26);
    mesh.castShadow = true;
    this.group.add(mesh);
    this.barrowDoor = mesh;
    const collider = {
      minX: 116 - 1.7,
      maxX: 116 + 1.7,
      minZ: 26 - 0.25,
      maxZ: 26 + 0.25,
      minY: 4.6 - 1,
      maxY: 4.6 + 3,
    };
    this.colliders.push(collider);
    this.barrowCollider = collider;
  }

  /** Drops the barrow's seal; called when its keeper falls. */
  openBarrow(): void {
    if (this.barrowOpened) return;
    this.barrowOpened = true;
    if (this.barrowDoor) this.barrowDoor.position.y += 3.2;
    if (this.barrowCollider) {
      const index = this.colliders.indexOf(this.barrowCollider);
      if (index >= 0) this.colliders.splice(index, 1);
      this.barrowCollider = null;
    }
  }

  /** The hamlet's stall: same build, different spot. */
  private buildHamletStall(terrain: Terrain): void {
    const saved = { ...this.shopSpot };
    (this as unknown as { shopSpot: { x: number; z: number } }).shopSpot = this.hamletShopSpot;
    this.buildShopStall(terrain);
    (this as unknown as { shopSpot: { x: number; z: number } }).shopSpot = saved;
  }

  /** A plank stall with a canvas awning — the trader. */
  private buildShopStall(terrain: Terrain): void {
    const y = terrain.sampleHeight(this.shopSpot.x, this.shopSpot.z);
    const parts: THREE.BufferGeometry[] = [];
    parts.push(box(2.4, 0.14, 1, 0, 1, 0, 0x7a5f42));           // counter
    parts.push(box(0.16, 1, 0.16, -1.1, 0.5, -0.4, 0x5a4530));
    parts.push(box(0.16, 1, 0.16, 1.1, 0.5, -0.4, 0x5a4530));
    parts.push(box(2.8, 0.12, 1.6, 0, 2.1, 0, 0x8a4a3a));        // awning
    parts.push(box(0.12, 1.1, 0.12, -1.3, 1.55, -0.7, 0x5a4530));
    parts.push(box(0.12, 1.1, 0.12, 1.3, 1.55, -0.7, 0x5a4530));
    const merged = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
    if (!merged) return;
    merged.translate(this.shopSpot.x, y, this.shopSpot.z);
    const mesh = new THREE.Mesh(merged, PROP_MATERIAL);
    mesh.name = 'shop_stall';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.colliders.push({
      minX: this.shopSpot.x - 1.3,
      maxX: this.shopSpot.x + 1.3,
      minZ: this.shopSpot.z - 0.6,
      maxZ: this.shopSpot.z + 0.6,
      minY: y - 1,
      maxY: y + 1.1,
    });
  }

  /** A banded chest by the well: the village stash. */
  private buildStashChest(terrain: Terrain): void {
    const y = terrain.sampleHeight(this.stashChest.x, this.stashChest.z);
    const parts: THREE.BufferGeometry[] = [];
    parts.push(box(1.3, 0.75, 0.9, 0, 0.38, 0, 0x5a4128));
    parts.push(box(1.36, 0.22, 0.96, 0, 0.82, -0.06, 0x6d5033));
    parts.push(box(0.14, 0.8, 0.96, -0.5, 0.4, 0, 0x8a8f96));
    parts.push(box(0.14, 0.8, 0.96, 0.5, 0.4, 0, 0x8a8f96));
    const merged = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
    if (!merged) return;
    merged.translate(this.stashChest.x, y, this.stashChest.z);
    const mesh = new THREE.Mesh(merged, PROP_MATERIAL);
    mesh.name = 'stash_chest';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.colliders.push({
      minX: this.stashChest.x - 0.75,
      maxX: this.stashChest.x + 0.75,
      minZ: this.stashChest.z - 0.55,
      maxZ: this.stashChest.z + 0.55,
      minY: y - 1,
      maxY: y + 0.9,
    });
  }

  /** A rune circle under the north cairn, lit only while the ritual runs. */
  private buildRitualRune(terrain: Terrain): void {
    const y = terrain.sampleHeight(this.ritualSite.x, this.ritualSite.z);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.6, 3.1, 32),
      new THREE.MeshBasicMaterial({
        color: 0x8fd6ff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(this.ritualSite.x, y + 0.06, this.ritualSite.z);
    ring.visible = false;
    this.group.add(ring);
    this.ritualRune = ring;
  }

  /** Shows or hides the ritual rune and returns nothing useful. */
  setRitualActive(active: boolean): void {
    const rune = this.ritualRune;
    if (!rune) return;
    rune.visible = active;
    (rune.material as THREE.MeshBasicMaterial).opacity = active ? 0.55 : 0;
  }

  /** A stone shrine by the well, dark until 'A Light in the Vale' completes. */
  private buildShrine(terrain: Terrain): void {
    const x = 0;
    const z = 14;
    const y = terrain.sampleHeight(x, z);
    const group = new THREE.Group();
    group.position.set(x, y, z);

    const stone = new THREE.MeshStandardMaterial({ color: 0x8a8378, roughness: 0.9 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.7, 0.4, 8), stone);
    base.position.y = 0.2;
    base.receiveShadow = true;
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 1.8, 6), stone);
    pillar.position.y = 1.2;
    pillar.castShadow = true;

    const orb = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.42, 1),
      new THREE.MeshStandardMaterial({
        color: 0xffd76a,
        emissive: new THREE.Color(0xffb43a),
        emissiveIntensity: 0,
        roughness: 0.3,
      }),
    );
    orb.position.y = 2.5;

    const light = new THREE.PointLight(0xffc266, 0, 20, 2);
    light.position.y = 2.6;

    group.add(base, pillar, orb, light);
    this.group.add(group);
    this.shrineGroup = group;
    this.shrineLight = light;
    this.colliders.push({ x, z, r: 1.6, minY: y - 1, maxY: y + 1.2 });
  }

  /** Lights the shrine; safe to call more than once. */
  activateShrine(): void {
    if (this.shrineLit) return;
    this.shrineLit = true;
    if (this.shrineLight) this.shrineLight.intensity = 22;
    this.shrineGroup?.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      const material = mesh.material as THREE.MeshStandardMaterial;
      if (material.emissive) material.emissiveIntensity = 1.6;
    });
  }

  get isShrineLit(): boolean {
    return this.shrineLit;
  }

  /** Called when the Warden dies: the chest becomes lootable. */
  unlockArenaChest(): void {
    this.arenaChest.unlocked = true;
  }

  /** Swings the lid open; returns false if it was already emptied. */
  openArenaChest(): boolean {
    if (!this.arenaChest.unlocked || this.arenaChest.opened) return false;
    this.arenaChest.opened = true;
    if (this.chestLid) this.chestLid.rotation.x = -1.15;
    return true;
  }

  /** Drops or lifts the arena portcullis. */
  setGateClosed(closed: boolean): void {
    if (closed === this.gateClosed) return;
    this.gateClosed = closed;
    if (this.gateMesh) this.gateMesh.visible = closed;
    if (!this.gateCollider) return;
    const index = this.colliders.indexOf(this.gateCollider);
    if (closed && index < 0) this.colliders.push(this.gateCollider);
    if (!closed && index >= 0) this.colliders.splice(index, 1);
  }

  get isGateClosed(): boolean {
    return this.gateClosed;
  }

  /** True inside the bridge corridor — the river is lethal everywhere else. */
  isOnBridge(x: number, z: number): boolean {
    return x > -5.2 && x < 5.2 && z > 48 && z < 96;
  }

  /** Four cottages, a dock and a well on the far bank. */
  private buildNorthVillage(terrain: Terrain): void {
    const parts: THREE.BufferGeometry[] = [];
    const walls = [0xc9bba0, 0xb9a98c, 0xd0c4ab];
    const roofs = [0x6a4a3a, 0x7a5540, 0x5f4436];
    const cz = 108;

    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2 + 0.6;
      const cx = Math.cos(angle) * 13;
      const czz = cz + Math.sin(angle) * 13;
      const w = 5.4;
      const d = 4.6;
      const h = 3.1;
      const groundY = terrain.sampleHeight(cx, czz);
      const yaw = -angle + Math.PI / 2;

      const local: THREE.BufferGeometry[] = [
        box(w, h, d, 0, h / 2, 0, walls[i % walls.length]!),
        box(1.1, 2, 0.16, 0, 1, d / 2 + 0.02, 0x4a3524),
        box(0.9, 0.9, 0.12, w * 0.28, h * 0.62, d / 2 + 0.02, 0xf0d68a),
      ];
      const roof = new THREE.ConeGeometry(Math.hypot(w, d) * 0.56, 1.8, 4);
      roof.rotateY(Math.PI / 4);
      roof.translate(0, h + 0.9, 0);
      local.push(paint(roof, roofs[i % roofs.length]!));

      const merged = mergeGeometries(local, false);
      local.forEach((g) => g.dispose());
      if (!merged) continue;
      const m = new THREE.Matrix4().makeRotationY(yaw);
      m.setPosition(cx, groundY, czz);
      merged.applyMatrix4(m);
      parts.push(merged);

      const c = Math.abs(Math.cos(yaw));
      const s2 = Math.abs(Math.sin(yaw));
      const halfX = (w / 2) * c + (d / 2) * s2;
      const halfZ = (w / 2) * s2 + (d / 2) * c;
      this.colliders.push({
        minX: cx - halfX,
        maxX: cx + halfX,
        minZ: czz - halfZ,
        maxZ: czz + halfZ,
        minY: groundY - 1,
        maxY: groundY + h + 2,
      });
    }

    // A well and a couple of lantern posts to make it read as lived in.
    const wellY = terrain.sampleHeight(0, cz);
    parts.push(cyl(1.3, 1.5, 1, 10, 0, wellY + 0.5, cz, 0x8b8377));
    parts.push(cone(1.9, 1, 4, 0, wellY + 2.6, cz, 0x6a4a34));
    for (const dx of [-6, 6]) {
      const ly = terrain.sampleHeight(dx, cz + 4);
      parts.push(box(0.16, 2.4, 0.16, dx, ly + 1.2, cz + 4, 0x3d3428));
    }

    const merged = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
    if (merged) {
      const mesh = new THREE.Mesh(merged, PROP_MATERIAL);
      mesh.name = 'northVillage';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.cameraObstacles.push(mesh);
    }
  }

  // ---------------------------------------------------------------- dungeon
  private buildDungeon(): void {
    const originX = 62;
    const originZ = -56;
    const baseY = 2.4;
    const wallH = 3.6;
    const parts: THREE.BufferGeometry[] = [];
    const stone = 0x6d6a63;
    const stoneDark = 0x55524c;

    const addWall = (w: number, d: number, x: number, z: number, hex = stone): void => {
      parts.push(box(w, wallH, d, x, baseY + wallH / 2, z, hex));
      this.colliders.push({
        minX: originX + x - w / 2,
        maxX: originX + x + w / 2,
        minZ: originZ + z - d / 2,
        maxZ: originZ + z + d / 2,
        minY: baseY - 1,
        maxY: baseY + wallH,
      });
    };

    // Floor slab (corridor + both rooms).
    parts.push(box(20, 0.6, 42, 0, baseY - 0.3, -5, stoneDark));

    // Corridor from the entrance (south) up to room A.
    addWall(0.6, 15, -2.8, 7.5);
    addWall(0.6, 15, 2.8, 7.5);
    // Room A side walls.
    addWall(0.6, 12, -9, -6);
    addWall(0.6, 12, 9, -6);
    // Room A north wall, split around the corridor mouth.
    addWall(6.2, 0.6, -5.9, 0);
    addWall(6.2, 0.6, 5.9, 0);
    // Room A south wall with a doorway to room B.
    addWall(7.5, 0.6, -5.25, -12);
    addWall(7.5, 0.6, 5.25, -12);
    // Room B.
    addWall(0.6, 12, -7, -18);
    addWall(0.6, 12, 7, -18);
    addWall(14.6, 0.6, 0, -24);
    // Partial ceiling over room B only — keeps the camera usable elsewhere.
    parts.push(box(15, 0.4, 12.6, 0, baseY + wallH + 0.2, -18, 0x403e3a));

    // Torch brackets (emissive) inside.
    const torches: Array<[number, number, number]> = [
      [0, 2.5, 8],
      [-8.4, 2.5, -6],
      [8.4, 2.5, -18],
    ];
    const torchGeo: THREE.BufferGeometry[] = [];
    for (const [tx, ty, tz] of torches) {
      parts.push(box(0.22, 0.7, 0.22, tx, baseY + ty, tz, 0x3a2a1c));
      torchGeo.push(new THREE.SphereGeometry(0.2, 7, 5).translate(tx, baseY + ty + 0.42, tz));
      const light = new THREE.PointLight(0xff9a4a, 22, 15, 2);
      light.position.set(originX + tx, baseY + ty + 0.5, originZ + tz);
      this.group.add(light);
      // Torches burn around the clock, so they are deliberately not registered
      // with the day/night cycle (which would switch them off at dawn).
    }

    // P-05: merge per zone rather than as one mesh, so the room you are not in
    // can be hidden. The corridor always stays.
    const zones: Array<{ name: string; test: (z: number) => boolean }> = [
      { name: 'dungeon_near', test: (z) => z > -66 },
      { name: 'dungeon_far', test: (z) => z <= -66 },
    ];
    this.dungeonMeshes.length = 0;
    for (const zone of zones) {
      const zoneParts = parts.filter((part) => {
        part.computeBoundingBox();
        const box = part.boundingBox;
        if (!box) return false;
        return zone.test((box.min.z + box.max.z) / 2 + originZ);
      });
      if (zoneParts.length === 0) continue;
      const merged = mergeGeometries(zoneParts, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, PROP_MATERIAL);
      mesh.name = zone.name;
      mesh.position.set(originX, 0, originZ);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.cameraObstacles.push(mesh);
      this.dungeonMeshes.push({ mesh, zone: zone.name });
    }
    parts.forEach((g) => g.dispose());

    // Emissive torch heads.
    const torchMerged = mergeGeometries(torchGeo, false);
    torchGeo.forEach((g) => g.dispose());
    if (torchMerged) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffc27a,
        emissive: new THREE.Color(0xff8a3a),
        emissiveIntensity: 1.6,
        roughness: 0.7,
      });
      mat.userData.shared = true;
      const mesh = new THREE.Mesh(torchMerged, mat);
      mesh.name = 'torchHeads';
      mesh.position.set(originX, 0, originZ);
      this.group.add(mesh);
    }

    // Lever door between room A and room B.
    const door = new THREE.Mesh(box(3, 3.3, 0.4, 0, 1.65, 0, 0x7a5a34), PROP_MATERIAL);
    door.position.set(originX, baseY, originZ - 12);
    door.castShadow = true;
    door.receiveShadow = true;
    door.name = 'dungeonDoor';
    this.group.add(door);
    this.doorMesh = door;
    this.doorCollider = {
      minX: originX - 1.5,
      maxX: originX + 1.5,
      minZ: originZ - 12.25,
      maxZ: originZ - 11.75,
      minY: baseY - 1,
      maxY: baseY + 3.3,
    };
    this.colliders.push(this.doorCollider);

    // Lever on the room A wall.
    const handle = new THREE.Mesh(box(0.12, 0.8, 0.12, 0, 0.4, 0, 0x9a8a5a), PROP_MATERIAL);
    handle.position.set(originX + 8.4, baseY + 0.9, originZ - 10);
    handle.rotation.x = -0.5;
    handle.castShadow = true;
    this.group.add(handle);
    this.lever.position.set(originX + 8.4, baseY + 0.9, originZ - 10);
    this.lever.handle = handle;
  }

  // ---------------------------------------------------------------- forest
  private buildForest(terrain: Terrain): void {
    // Three LOD tiers, each one merged tree geometry drawn as an InstancedMesh.
    const nearParts = [
      cyl(0.16, 0.26, 2.6, 6, 0, 1.3, 0, 0x5b4530),
      cone(1.7, 2.9, 7, 0, 3.6, 0, 0x3f6b3a),
      cone(1.25, 2.3, 7, 0, 4.9, 0, 0x4a7c42),
    ];
    const midParts = [
      cyl(0.18, 0.3, 2.6, 4, 0, 1.3, 0, 0x5b4530),
      cone(1.8, 3.9, 5, 0, 4, 0, 0x3f6b3a),
    ];
    const farParts = [cone(1.9, 4.6, 4, 0, 3.4, 0, 0x3a6236)];

    const geos = [nearParts, midParts, farParts].map((parts) => mergeGeometries(parts, false));
    nearParts.concat(midParts, farParts).forEach((g) => g.dispose());

    const positions: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [];
    const attempts = 2600;
    for (let i = 0; i < attempts && positions.length < 460; i++) {
      const a = this.rng() * Math.PI * 2;
      const r = 52 + this.rng() * 92;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (Math.hypot(x - 62, z + 56) < 34) continue; // dungeon shelf
      if (Math.abs(z - 72) < 22) continue; // river
      if (Math.hypot(x, z) < 50) continue; // village clearing
      if (Math.hypot(x, z - 108) < 36) continue; // far-bank village
      const y = terrain.sampleHeight(x, z);
      if (y < -0.5) continue; // underwater
      positions.push({ x, y, z, scale: 0.75 + this.rng() * 0.85, rot: this.rng() * Math.PI * 2 });
    }
    this.trees.push(...positions);

    for (let tier = 0; tier < 3; tier++) {
      const geo = geos[tier];
      if (!geo) continue;
      const mesh = new THREE.InstancedMesh(geo, FOLIAGE_MATERIAL, positions.length);
      mesh.name = `trees_tier${tier}`;
      mesh.castShadow = tier < 2;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.group.add(mesh);
      this.treeTiers.push(mesh);
    }

    // Trunk colliders only for trees near the playable ring.
    for (const t of this.trees) {
      if (Math.hypot(t.x, t.z) > 120) continue;
      this.colliders.push({ x: t.x, z: t.z, r: 0.45 * t.scale, minY: t.y - 1, maxY: t.y + 6 });
    }

    // Rocks and bushes.
    const rockGeo = paint(new THREE.IcosahedronGeometry(0.7, 0), 0x76736b);
    const rocks = new THREE.InstancedMesh(rockGeo, FOLIAGE_MATERIAL, 90);
    rocks.name = 'rocks';
    rocks.castShadow = true;
    rocks.receiveShadow = true;
    rocks.frustumCulled = false;
    let rockCount = 0;
    for (let i = 0; i < 240 && rockCount < 90; i++) {
      const a = this.rng() * Math.PI * 2;
      const r = 40 + this.rng() * 100;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (Math.hypot(x, z) < 36) continue;
      if (Math.abs(z - 72) < 20) continue;
      const y = terrain.sampleHeight(x, z);
      if (y < -0.6) continue;
      const s = 0.5 + this.rng() * 1.1;
      this.tempMatrix.compose(
        this.tempVec.set(x, y + s * 0.3, z),
        this.tempQuat.setFromAxisAngle(this.upAxis, this.rng() * 6.28),
        this.tempScale.set(s, s * 0.8, s),
      );
      rocks.setMatrixAt(rockCount++, this.tempMatrix);
    }
    rocks.count = rockCount;
    rocks.instanceMatrix.needsUpdate = true;
    this.group.add(rocks);

    const bushGeo = paint(new THREE.IcosahedronGeometry(0.55, 0), 0x44663a);
    const bushes = new THREE.InstancedMesh(bushGeo, FOLIAGE_MATERIAL, 150);
    bushes.name = 'bushes';
    bushes.castShadow = false;
    bushes.receiveShadow = true;
    bushes.frustumCulled = false;
    let bushCount = 0;
    for (let i = 0; i < 400 && bushCount < 150; i++) {
      const a = this.rng() * Math.PI * 2;
      const r = 34 + this.rng() * 100;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (Math.hypot(x, z) < 30) continue;
      const y = terrain.sampleHeight(x, z);
      if (y < -0.4) continue;
      const s = 0.6 + this.rng() * 0.9;
      this.tempMatrix.compose(
        this.tempVec.set(x, y + s * 0.35, z),
        this.tempQuat.setFromAxisAngle(this.upAxis, this.rng() * 6.28),
        this.tempScale.set(s, s * 0.7, s),
      );
      bushes.setMatrixAt(bushCount++, this.tempMatrix);
    }
    bushes.count = bushCount;
    bushes.instanceMatrix.needsUpdate = true;
    this.group.add(bushes);

    this.rebucketTrees(new THREE.Vector3(0, 0, 0), true);
  }

  /** Distributes every tree into the LOD tier that matches its distance. */
  private rebucketTrees(playerPos: THREE.Vector3, force = false): void {
    if (!force && this.bucketOrigin.distanceToSquared(playerPos) < 64) return;
    this.bucketOrigin.copy(playerPos);
    const counts = [0, 0, 0];

    for (const t of this.trees) {
      const dist = Math.hypot(t.x - playerPos.x, t.z - playerPos.z);
      const tier = dist < 30 ? 0 : dist < 75 ? 1 : 2;
      const mesh = this.treeTiers[tier];
      if (!mesh || counts[tier]! >= mesh.instanceMatrix.count) continue;
      this.tempMatrix.compose(
        this.tempVec.set(t.x, t.y, t.z),
        this.tempQuat.setFromAxisAngle(this.upAxis, t.rot),
        this.tempScale.set(t.scale, t.scale, t.scale),
      );
      mesh.setMatrixAt(counts[tier]!, this.tempMatrix);
      counts[tier]!++;
    }

    for (let i = 0; i < this.treeTiers.length; i++) {
      const mesh = this.treeTiers[i]!;
      mesh.count = counts[i]!;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------- herbs
  private buildHerbs(terrain: Terrain): void {
    const spots = HERB_SPOTS;

    const leafMat = new THREE.MeshStandardMaterial({
      color: 0x6fe3c4,
      emissive: new THREE.Color(0x2a9d8f),
      emissiveIntensity: 0.9,
      roughness: 0.5,
    });
    leafMat.userData.shared = true;

    spots.forEach(([x, z], index) => {
      const y = terrain.sampleHeight(x, z);
      const parts = [
        cyl(0.05, 0.07, 0.5, 5, 0, 0.25, 0, 0x4a7c42),
        cone(0.22, 0.5, 5, 0, 0.62, 0, 0x6fe3c4),
        cone(0.16, 0.38, 5, 0.16, 0.46, 0.06, 0x54c9ad),
        cone(0.16, 0.38, 5, -0.16, 0.44, -0.06, 0x54c9ad),
      ];
      const geo = mergeGeometries(parts, false) ?? new THREE.ConeGeometry(0.2, 0.5, 5);
      parts.forEach((g) => g.dispose());
      const object = new THREE.Mesh(geo, leafMat);
      object.position.set(x, y, z);
      object.castShadow = true;
      object.name = `herb_${index}`;
      this.group.add(object);
      this.herbs.push({ id: `herb_${index}`, position: new THREE.Vector3(x, y, z), object });
    });
  }

  // ---------------------------------------------------------------- spawns
  private buildSpawns(terrain: Terrain): void {
    const npcDefs: Array<{ id: string; name: string; x: number; z: number; yaw: number; questGiver: boolean }> = [
      { id: 'elder', name: 'Elder Maro', x: 4.5, z: -3.5, yaw: Math.PI, questGiver: true },
      { id: 'villager_a', name: 'Bram the Smith', x: -8, z: 6, yaw: -1.2, questGiver: false },
      { id: 'villager_b', name: 'Sena the Herbalist', x: 10, z: 8, yaw: 2.2, questGiver: false },
      { id: 'villager_c', name: 'Old Tavin', x: -11, z: -9, yaw: 0.6, questGiver: false },
      { id: 'villager_d', name: 'Odo the Ferryman', x: 3, z: 104, yaw: Math.PI, questGiver: true },
      { id: 'villager_e', name: 'Wren of the Ridge', x: 104, z: 50, yaw: 0, questGiver: true },
    ];
    for (const def of npcDefs) {
      const y = terrain.sampleHeight(def.x, def.z);
      this.npcSpawns.push({
        id: def.id,
        name: def.name,
        position: new THREE.Vector3(def.x, y, def.z),
        yaw: def.yaw,
        questGiver: def.questGiver,
      });
    }

    const zones: Array<{
      x: number;
      z: number;
      radius: number;
      count: number;
      route?: 'village_east' | 'bridge_north' | 'dungeon_hall' | 'ridge_road';
      type:
        | 'goblin'
        | 'hound'
        | 'archer'
        | 'brute'
        | 'alpha'
        | 'cultist'
        | 'knight'
        | 'ferryman'
  | 'debt'
        | 'dummy';
    }> = [
      { x: 44, z: 34, radius: 9, count: 2, type: 'goblin', route: 'village_east' },
      { x: -46, z: 30, radius: 10, count: 2, type: 'hound' },
      { x: 20, z: -52, radius: 9, count: 2, type: 'goblin' },
      { x: 52, z: -18, radius: 8, count: 2, type: 'archer' },
      { x: -30, z: 96, radius: 7, count: 1, type: 'brute' },
      { x: 34, z: 84, radius: 8, count: 1, type: 'alpha' },
      { x: -22, z: 118, radius: 7, count: 3, type: 'cultist' },
      { x: 56, z: -50, radius: 6, count: 2, type: 'knight' },
      { x: 106, z: 30, radius: 8, count: 2, type: 'hound', route: 'ridge_road' },
      // A practice dummy by the east gate: it swings slowly and cannot kill you.
      { x: 24, z: 24, radius: 1, count: 1, type: 'dummy' },
    ];
    let id = 0;
    for (const zone of zones) {
      for (let i = 0; i < zone.count; i++) {
        const a = (i / zone.count) * Math.PI * 2 + zone.x;
        const x = zone.x + Math.cos(a) * zone.radius * 0.55;
        const z = zone.z + Math.sin(a) * zone.radius * 0.55;
        const y = terrain.sampleHeight(x, z);
        this.enemySpawns.push({
          id: `${zone.type}_${id++}`,
          type: zone.type,
          position: new THREE.Vector3(x, y, z),
          patrolRadius: zone.radius,
          ...(zone.route ? { patrolRoute: this.patrolRoutes[zone.route] } : {}),
        });
      }
    }

    // The barrow above the hamlet: a knight-type keeper, asleep in the hall.
    this.enemySpawns.push({
      id: 'boss_barrow',
      type: 'keeper',
      position: new THREE.Vector3(116, 4.9, 34),
      patrolRadius: 5,
      boss: true,
      arena: { x: 116, z: 34, r: 7 },
    });

    // Fourth boss: the Ferryman holds the bridge, and holds it at range.
    this.enemySpawns.push({
      id: 'boss_ferryman',
      type: 'ferryman',
      // Mid-span on the bridge (deck z 50..94), not on the village approach: he
      // guards the crossing, and the player can reach him or avoid him.
      position: new THREE.Vector3(0, 1.1, 72),
      patrolRadius: 4,
      boss: true,
      arena: { x: 0, z: 72, r: 9 },
    });

    // Third boss: the Pale Choir, on the ridge north of the far-bank village.
    this.enemySpawns.push({
      id: 'boss_choir',
      type: 'choir',
      position: new THREE.Vector3(-26, 0, 132),
      patrolRadius: 5,
      boss: true,
      arena: { x: -26, z: 132, r: 13 },
    });

    // Second boss: Marrow, on the north bank past the far-bank village.
    this.enemySpawns.push({
      id: 'boss_bog',
      type: 'bog',
      position: new THREE.Vector3(0, 0, 126),
      patrolRadius: 6,
      boss: true,
      arena: { x: 0, z: 126, r: 15 },
    });

    // The Warden waits in room B, behind the lever door (dungeon origin 62,-56;
    // room B spans z = -68 … -80 on the shelf at y = 2.4).
    this.enemySpawns.push({
      id: 'warden_0',
      type: 'warden',
      position: new THREE.Vector3(62, 8.4, -74),
      patrolRadius: 5,
      boss: true,
      arena: { x: 62, z: -74, r: 9 },
    });
  }

  // ---------------------------------------------------------------- runtime
  update(dt: number, playerPos: THREE.Vector3): void {
    windUniform.value += dt;
    void dt;
    this.rebucketTrees(playerPos);
  }

  /** Pulls the door up into the ceiling and drops its collider. */
  openDoor(): void {
    if (this.lever.opened) return;
    this.lever.opened = true;
    if (this.doorMesh) this.doorMesh.position.y += 3.4;
    if (this.doorCollider) {
      const index = this.colliders.indexOf(this.doorCollider);
      if (index >= 0) this.colliders.splice(index, 1);
      this.doorCollider = null;
    }
    this.lever.handle.rotation.x = 0.6;
  }

  removeHerb(id: string): void {
    const herb = this.herbs.find((h) => h.id === id);
    if (herb) herb.object.visible = false;
  }

  restoreHerb(id: string): void {
    const herb = this.herbs.find((h) => h.id === id);
    if (herb) herb.object.visible = true;
  }

  /**
   * Highest collider top the player could step up onto at (x, z), or null.
   * Only tops between `feetY` and `feetY + stepHeight` count, so a 20 cm lip is a
   * step while a wall is still a wall.
   */
  probeStep(x: number, z: number, radius: number, feetY: number, stepHeight: number): number | null {
    let best: number | null = null;
    for (const collider of this.colliders) {
      const top = collider.maxY;
      if (top <= feetY + 0.02 || top > feetY + stepHeight) continue;
      if ('r' in collider) {
        if (Math.hypot(x - collider.x, z - collider.z) > collider.r + radius) continue;
      } else if (
        x < collider.minX - radius ||
        x > collider.maxX + radius ||
        z < collider.minZ - radius ||
        z > collider.maxZ + radius
      ) {
        continue;
      }
      if (best === null || top > best) best = top;
    }
    return best;
  }

  /**
   * Footstep surface at a point. The dungeon floor slab spans x 52…72,
   * z −81…−39 (origin 62,−56 plus a 20×42 slab), everything else is meadow.
   */
  /** Set by the weather each frame; above 0.35 grass counts as wet. */
  wetness = 0;

  surfaceAt(x: number, z: number): 'grass' | 'stone' | 'wood' | 'wet' {
    if (x > 52 && x < 72 && z > -81 && z < -39) return 'stone';
    if (this.wetness > 0.35) return 'wet';
    return 'grass';
  }

  /**
   * Highest collider top at or below the feet — what the player can stand on.
   * `tolerance` lets a fast fall still catch a surface it passed through in one
   * step (the bridge deck is 40 cm below a sprinting player's step).
   */
  supportHeight(x: number, z: number, radius: number, feetY: number, tolerance = 0.12): number | null {
    let best: number | null = null;
    for (const collider of this.colliders) {
      const top = collider.maxY;
      if (top > feetY + tolerance) continue;
      if ('r' in collider) {
        if (Math.hypot(x - collider.x, z - collider.z) > collider.r + radius * 0.5) continue;
      } else if (
        x < collider.minX - radius * 0.5 ||
        x > collider.maxX + radius * 0.5 ||
        z < collider.minZ - radius * 0.5 ||
        z > collider.maxZ + radius * 0.5
      ) {
        continue;
      }
      if (best === null || top > best) best = top;
    }
    return best;
  }

  /**
   * Circle-vs-AABB / circle-vs-circle push-out in XZ.
   * Only colliders that overlap the body's vertical span are considered, so you
   * can stand on a crate but not walk through the wall behind it.
   */
  resolveCollision(
    position: THREE.Vector3,
    radius: number,
    feetY: number,
    headY: number,
    /**
     * How far below a collider's top still counts as "on top of it". The player
     * passes its step height so a surface they are about to land on never ejects
     * them sideways in the frame before the ground snap catches them.
     */
    standingTolerance = 0.02,
  ): void {
    for (const collider of this.colliders) {
      if (headY < collider.minY || feetY > collider.maxY - standingTolerance) continue;
      if ('r' in collider) {
        if (headY < collider.minY || feetY > collider.maxY - standingTolerance) continue;
        const dx = position.x - collider.x;
        const dz = position.z - collider.z;
        const minDist = collider.r + radius;
        const distSq = dx * dx + dz * dz;
        if (distSq >= minDist * minDist) continue;
        const dist = Math.sqrt(distSq);
        if (dist < 1e-4) {
          position.x += minDist;
          continue;
        }
        const push = (minDist - dist) / dist;
        position.x += dx * push;
        position.z += dz * push;
      } else {
        if (headY < collider.minY || feetY > collider.maxY - standingTolerance) continue;
        const closestX = Math.min(collider.maxX, Math.max(collider.minX, position.x));
        const closestZ = Math.min(collider.maxZ, Math.max(collider.minZ, position.z));
        const dx = position.x - closestX;
        const dz = position.z - closestZ;
        const distSq = dx * dx + dz * dz;
        if (distSq >= radius * radius) continue;

        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const push = (radius - dist) / dist;
          position.x += dx * push;
          position.z += dz * push;
        } else {
          // Centre is inside the box: eject along the shallowest axis.
          const left = position.x - collider.minX;
          const right = collider.maxX - position.x;
          const back = position.z - collider.minZ;
          const front = collider.maxZ - position.z;
          const min = Math.min(left, right, back, front);
          if (min === left) position.x = collider.minX - radius;
          else if (min === right) position.x = collider.maxX + radius;
          else if (min === back) position.z = collider.minZ - radius;
          else position.z = collider.maxZ + radius;
        }
      }
    }

    // Keep the player inside the authored world — except in the cottage
    // interior, which is parked beyond the ring on its own flat pad.
    const limit = this.worldRadius;
    const d = Math.hypot(position.x, position.z);
    // The eight cottage rooms live outside the ring, in their own zone.
    const inInterior =
      position.x < -96 && position.x > -162 && position.z > 100 && position.z < 166;
    if (d > limit && !inInterior) {
      position.x = (position.x / d) * limit;
      position.z = (position.z / d) * limit;
    }
  }

  dispose(): void {
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry?.dispose();
    });
    PROP_MATERIAL.dispose();
    FOLIAGE_MATERIAL.dispose();
    this.colliders.length = 0;
    this.trees.length = 0;
    this.treeTiers.length = 0;
  }
}
