import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

/**
 * Asset pipeline.
 *
 * Real GLB/KTX2 loading runs through GLTFLoader + DRACOLoader + KTX2Loader +
 * MeshoptDecoder, driven by public/assets/manifest.json. Anything that is not in
 * the manifest — or that fails to download — falls back to a procedural stand-in
 * built here, so the game never hard-fails on a missing file.
 *
 * The procedural characters are single-draw-call SkinnedMeshes: every body part
 * is merged into one geometry with skin weights, driven by a 12-bone skeleton.
 */

export type CharacterId =
  | 'player'
  | 'villager_a'
  | 'villager_b'
  | 'villager_c'
  | 'villager_d'
  | 'elder'
  | 'goblin'
  | 'hound'
  | 'warden'
  | 'archer'
  | 'bog'
  | 'cultist'
  | 'choir'
  | 'knight';

export interface CharacterAsset {
  root: THREE.Object3D;
  clips: THREE.AnimationClip[];
  procedural: boolean;
}

interface ManifestEntry {
  id: string;
  url: string;
  kind: 'model' | 'texture';
}

interface Manifest {
  items: ManifestEntry[];
}

const BASE = import.meta.env.BASE_URL ?? '/';

// ---------------------------------------------------------------------------
// Rig description
// ---------------------------------------------------------------------------

interface BoneSpec {
  name: string;
  parent: number;
  pos: [number, number, number];
  part?: { size: [number, number, number]; offset: [number, number, number]; color: number };
}

interface Palette {
  skin: number;
  cloth: number;
  accent: number;
  metal: number;
  dark: number;
}

const HERO_PALETTE: Palette = {
  skin: 0xe0b48c,
  cloth: 0x3f5f8a,
  accent: 0xb8c4d0,
  metal: 0x9aa6b2,
  dark: 0x2a3038,
};

const VILLAGER_PALETTES: Palette[] = [
  { skin: 0xd9a97c, cloth: 0x6b7f4a, accent: 0xa8763f, metal: 0x8a8f96, dark: 0x33302b },
  { skin: 0xb98358, cloth: 0x8a4f52, accent: 0xd9c48a, metal: 0x8a8f96, dark: 0x2e2622 },
  { skin: 0xf0c8a0, cloth: 0x4a6f74, accent: 0xc9b06a, metal: 0x8a8f96, dark: 0x2b2f33 },
];

const ELDER_PALETTE: Palette = {
  skin: 0xdcc0a4,
  cloth: 0x5a4a7a,
  accent: 0xe8c479,
  metal: 0xa8a29a,
  dark: 0x2c2836,
};

const GOBLIN_PALETTE: Palette = {
  skin: 0x6f9a4e,
  cloth: 0x4a3a2a,
  accent: 0x8a6a3a,
  metal: 0x77706a,
  dark: 0x2a2620,
};

/** Leaner, taller goblin with a bone-white accent — the archer. */
const ARCHER_PALETTE: Palette = {
  skin: 0x7fa35a,
  cloth: 0x3c3326,
  accent: 0xc9bfa0,
  metal: 0x6f6a5e,
  dark: 0x27231c,
};

/** Robed, pale, cold — the far bank's frost caster. */
const CULTIST_PALETTE: Palette = {
  skin: 0xb9c4cc,
  cloth: 0x2f3a52,
  accent: 0x8fd6ff,
  metal: 0x5a6b7d,
  dark: 0x1a2230,
};

/** Steel plate and a tower shield — the shielded knight. */
const KNIGHT_PALETTE: Palette = {
  skin: 0xc9a382,
  cloth: 0x4a5560,
  accent: 0xb8c4cf,
  metal: 0x9aa6b2,
  dark: 0x232b33,
};

/** Tall, robed, frost-white — the third boss. */
const CHOIR_PALETTE: Palette = {
  skin: 0xdfe7ee,
  cloth: 0x2b3550,
  accent: 0xbfe6ff,
  metal: 0x7f93a8,
  dark: 0x141b2a,
};

/** Waterlogged and bloated — the second boss. */
const BOG_PALETTE: Palette = {
  skin: 0x6f8f84,
  cloth: 0x2e4a44,
  accent: 0x9fc0a8,
  metal: 0x4a5f58,
  dark: 0x1b2a26,
};

/** Hunched, grey, fast — reads as a beast at gameplay distance. */
const HOUND_PALETTE: Palette = {
  skin: 0x6b6b63,
  cloth: 0x55554e,
  accent: 0x8a8a80,
  metal: 0x4a4a44,
  dark: 0x30302b,
};

/** Armoured, red-trimmed, tall — the dungeon boss. */
const WARDEN_PALETTE: Palette = {
  skin: 0x9a8f86,
  cloth: 0x2f2f38,
  accent: 0x8c2f2f,
  metal: 0x5a5a66,
  dark: 0x1e1e24,
};

/**
 * 12 bones: hips, spine, chest, head, 2x upper arm, 2x forearm, 2x thigh, 2x shin.
 * Every "part" box is baked into bind pose and weighted 100% to its own bone, so
 * the mesh deforms exactly like a rigid-jointed low-poly character.
 */
function humanoidBones(p: Palette, bulk = 1): BoneSpec[] {
  const w = bulk;
  return [
    {
      name: 'hips',
      parent: -1,
      pos: [0, 0.92, 0],
      part: { size: [0.34 * w, 0.26, 0.22], offset: [0, 0, 0], color: p.cloth },
    },
    {
      name: 'spine',
      parent: 0,
      pos: [0, 0.2, 0],
      part: { size: [0.38 * w, 0.26, 0.24], offset: [0, 0.1, 0], color: p.cloth },
    },
    {
      name: 'chest',
      parent: 1,
      pos: [0, 0.26, 0],
      part: { size: [0.46 * w, 0.24, 0.26], offset: [0, 0.08, 0], color: p.accent },
    },
    {
      name: 'head',
      parent: 2,
      pos: [0, 0.26, 0],
      part: { size: [0.26, 0.28, 0.26], offset: [0, 0.13, 0], color: p.skin },
    },
    {
      name: 'upperArmL',
      parent: 2,
      pos: [0.27 * w, 0.14, 0],
      part: { size: [0.11, 0.28, 0.11], offset: [0, -0.13, 0], color: p.cloth },
    },
    {
      name: 'forearmL',
      parent: 4,
      pos: [0, -0.28, 0],
      part: { size: [0.1, 0.26, 0.1], offset: [0, -0.12, 0], color: p.skin },
    },
    {
      name: 'upperArmR',
      parent: 2,
      pos: [-0.27 * w, 0.14, 0],
      part: { size: [0.11, 0.28, 0.11], offset: [0, -0.13, 0], color: p.cloth },
    },
    {
      name: 'forearmR',
      parent: 6,
      pos: [0, -0.28, 0],
      part: { size: [0.1, 0.26, 0.1], offset: [0, -0.12, 0], color: p.skin },
    },
    {
      name: 'thighL',
      parent: 0,
      pos: [0.12, -0.11, 0],
      part: { size: [0.15, 0.36, 0.15], offset: [0, -0.18, 0], color: p.dark },
    },
    {
      name: 'shinL',
      parent: 8,
      pos: [0, -0.36, 0],
      part: { size: [0.13, 0.34, 0.14], offset: [0, -0.16, 0], color: p.dark },
    },
    {
      name: 'thighR',
      parent: 0,
      pos: [-0.12, -0.11, 0],
      part: { size: [0.15, 0.36, 0.15], offset: [0, -0.18, 0], color: p.dark },
    },
    {
      name: 'shinR',
      parent: 10,
      pos: [0, -0.36, 0],
      part: { size: [0.13, 0.34, 0.14], offset: [0, -0.16, 0], color: p.dark },
    },
  ];
}

// ---------------------------------------------------------------------------
// Animation clips (procedural keyframes)
// ---------------------------------------------------------------------------

type Pose = Record<string, [number, number, number]>;

interface PoseKey {
  t: number;
  pose: Pose;
  hipsY?: number;
}

const DEG = Math.PI / 180;

function makeClip(name: string, duration: number, keys: PoseKey[]): THREE.AnimationClip {
  const times = keys.map((k) => k.t);
  const names = new Set<string>();
  for (const k of keys) for (const n of Object.keys(k.pose)) names.add(n);

  const tracks: THREE.KeyframeTrack[] = [];
  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();

  for (const boneName of names) {
    const values: number[] = [];
    for (const key of keys) {
      const rot = key.pose[boneName] ?? [0, 0, 0];
      euler.set(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG, 'XYZ');
      quat.setFromEuler(euler);
      values.push(quat.x, quat.y, quat.z, quat.w);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, values));
  }

  // Vertical bob lives on the hips bone so locomotion reads with weight.
  if (keys.some((k) => k.hipsY !== undefined)) {
    const posValues: number[] = [];
    for (const key of keys) posValues.push(0, 0.92 + (key.hipsY ?? 0), 0);
    tracks.push(new THREE.VectorKeyframeTrack('hips.position', times, posValues));
  }

  return new THREE.AnimationClip(name, duration, tracks);
}

function buildClips(): THREE.AnimationClip[] {
  const idle = makeClip('idle', 3, [
    {
      t: 0,
      pose: { upperArmL: [0, 0, 7], upperArmR: [0, 0, -7], forearmL: [-9, 0, 0], forearmR: [-9, 0, 0] },
      hipsY: 0,
    },
    {
      t: 1.5,
      pose: {
        chest: [-2, 0, 0],
        head: [2, 6, 0],
        upperArmL: [-2, 0, 10],
        upperArmR: [-2, 0, -10],
        forearmL: [-13, 0, 0],
        forearmR: [-13, 0, 0],
      },
      hipsY: -0.012,
    },
    {
      t: 3,
      pose: { upperArmL: [0, 0, 7], upperArmR: [0, 0, -7], forearmL: [-9, 0, 0], forearmR: [-9, 0, 0] },
      hipsY: 0,
    },
  ]);

  const walk = makeClip('walk', 0.9, [
    {
      t: 0,
      pose: {
        thighL: [-26, 0, 0],
        shinL: [18, 0, 0],
        thighR: [24, 0, 0],
        shinR: [8, 0, 0],
        upperArmL: [22, 0, 6],
        forearmL: [-18, 0, 0],
        upperArmR: [-22, 0, -6],
        forearmR: [-24, 0, 0],
        chest: [2, 0, 0],
      },
      hipsY: 0,
    },
    {
      t: 0.225,
      pose: {
        thighL: [-4, 0, 0],
        shinL: [8, 0, 0],
        thighR: [4, 0, 0],
        shinR: [30, 0, 0],
        upperArmL: [6, 0, 6],
        forearmL: [-14, 0, 0],
        upperArmR: [-6, 0, -6],
        forearmR: [-16, 0, 0],
      },
      hipsY: 0.045,
    },
    {
      t: 0.45,
      pose: {
        thighL: [24, 0, 0],
        shinL: [8, 0, 0],
        thighR: [-26, 0, 0],
        shinR: [18, 0, 0],
        upperArmL: [-22, 0, 6],
        forearmL: [-24, 0, 0],
        upperArmR: [22, 0, -6],
        forearmR: [-18, 0, 0],
        chest: [2, 0, 0],
      },
      hipsY: 0,
    },
    {
      t: 0.675,
      pose: {
        thighL: [4, 0, 0],
        shinL: [30, 0, 0],
        thighR: [-4, 0, 0],
        shinR: [8, 0, 0],
        upperArmL: [-6, 0, 6],
        forearmL: [-16, 0, 0],
        upperArmR: [6, 0, -6],
        forearmR: [-14, 0, 0],
      },
      hipsY: 0.045,
    },
    {
      t: 0.9,
      pose: {
        thighL: [-26, 0, 0],
        shinL: [18, 0, 0],
        thighR: [24, 0, 0],
        shinR: [8, 0, 0],
        upperArmL: [22, 0, 6],
        forearmL: [-18, 0, 0],
        upperArmR: [-22, 0, -6],
        forearmR: [-24, 0, 0],
        chest: [2, 0, 0],
      },
      hipsY: 0,
    },
  ]);

  const run = makeClip('run', 0.62, [
    {
      t: 0,
      pose: {
        thighL: [-46, 0, 0],
        shinL: [34, 0, 0],
        thighR: [40, 0, 0],
        shinR: [26, 0, 0],
        upperArmL: [52, 0, 10],
        forearmL: [-72, 0, 0],
        upperArmR: [-52, 0, -10],
        forearmR: [-72, 0, 0],
        chest: [-9, 0, 0],
        head: [7, 0, 0],
      },
      hipsY: -0.02,
    },
    {
      t: 0.155,
      pose: {
        thighL: [-8, 0, 0],
        shinL: [12, 0, 0],
        thighR: [8, 0, 0],
        shinR: [72, 0, 0],
        upperArmL: [10, 0, 10],
        forearmL: [-80, 0, 0],
        upperArmR: [-10, 0, -10],
        forearmR: [-80, 0, 0],
        chest: [-9, 0, 0],
        head: [7, 0, 0],
      },
      hipsY: 0.1,
    },
    {
      t: 0.31,
      pose: {
        thighL: [40, 0, 0],
        shinL: [26, 0, 0],
        thighR: [-46, 0, 0],
        shinR: [34, 0, 0],
        upperArmL: [-52, 0, 10],
        forearmL: [-72, 0, 0],
        upperArmR: [52, 0, -10],
        forearmR: [-72, 0, 0],
        chest: [-9, 0, 0],
        head: [7, 0, 0],
      },
      hipsY: -0.02,
    },
    {
      t: 0.465,
      pose: {
        thighL: [8, 0, 0],
        shinL: [72, 0, 0],
        thighR: [-8, 0, 0],
        shinR: [12, 0, 0],
        upperArmL: [-10, 0, 10],
        forearmL: [-80, 0, 0],
        upperArmR: [10, 0, -10],
        forearmR: [-80, 0, 0],
        chest: [-9, 0, 0],
        head: [7, 0, 0],
      },
      hipsY: 0.1,
    },
    {
      t: 0.62,
      pose: {
        thighL: [-46, 0, 0],
        shinL: [34, 0, 0],
        thighR: [40, 0, 0],
        shinR: [26, 0, 0],
        upperArmL: [52, 0, 10],
        forearmL: [-72, 0, 0],
        upperArmR: [-52, 0, -10],
        forearmR: [-72, 0, 0],
        chest: [-9, 0, 0],
        head: [7, 0, 0],
      },
      hipsY: -0.02,
    },
  ]);

  const jump = makeClip('jump', 0.7, [
    {
      t: 0,
      pose: { thighL: [-34, 0, 0], shinL: [58, 0, 0], thighR: [-34, 0, 0], shinR: [58, 0, 0], chest: [-12, 0, 0], upperArmL: [34, 0, 10], upperArmR: [34, 0, -10] },
      hipsY: -0.16,
    },
    {
      t: 0.16,
      pose: { thighL: [-6, 0, 0], shinL: [6, 0, 0], thighR: [-6, 0, 0], shinR: [6, 0, 0], chest: [4, 0, 0], upperArmL: [-96, 0, 18], upperArmR: [-96, 0, -18], forearmL: [-24, 0, 0], forearmR: [-24, 0, 0] },
      hipsY: 0.04,
    },
    {
      t: 0.42,
      pose: { thighL: [-42, 0, 0], shinL: [66, 0, 0], thighR: [-20, 0, 0], shinR: [38, 0, 0], chest: [-6, 0, 0], upperArmL: [-60, 0, 26], upperArmR: [-60, 0, -26] },
      hipsY: 0,
    },
    {
      t: 0.7,
      pose: { thighL: [-14, 0, 0], shinL: [22, 0, 0], thighR: [-14, 0, 0], shinR: [22, 0, 0], chest: [-4, 0, 0], upperArmL: [10, 0, 12], upperArmR: [10, 0, -12] },
      hipsY: -0.05,
    },
  ]);

  const attack1 = makeClip('attack1', 0.5, [
    { t: 0, pose: { upperArmR: [8, 0, -22], forearmR: [-46, 0, 0], chest: [0, 8, 0], upperArmL: [-6, 0, 12] } },
    { t: 0.12, pose: { upperArmR: [-124, 0, -18], forearmR: [-74, 0, 0], chest: [0, 26, 0], upperArmL: [10, 0, 16], head: [0, 10, 0] } },
    { t: 0.26, pose: { upperArmR: [-18, 0, -8], forearmR: [-8, 0, 0], chest: [4, -22, 0], upperArmL: [-14, 0, 8], head: [4, -8, 0] } },
    { t: 0.5, pose: { upperArmR: [8, 0, -22], forearmR: [-46, 0, 0], chest: [0, 8, 0], upperArmL: [-6, 0, 12] } },
  ]);

  const attack2 = makeClip('attack2', 0.55, [
    { t: 0, pose: { upperArmR: [0, 0, -84], forearmR: [-58, 0, 0], chest: [0, 42, 0], upperArmL: [-10, 0, 20] } },
    { t: 0.14, pose: { upperArmR: [-6, 0, -96], forearmR: [-66, 0, 0], chest: [0, 54, 0], upperArmL: [-6, 0, 24], head: [0, 16, 0] } },
    { t: 0.3, pose: { upperArmR: [-10, 0, 14], forearmR: [-14, 0, 0], chest: [0, -48, 0], upperArmL: [6, 0, 6], head: [0, -18, 0] } },
    { t: 0.55, pose: { upperArmR: [8, 0, -22], forearmR: [-46, 0, 0], chest: [0, 8, 0], upperArmL: [-6, 0, 12] } },
  ]);

  const hit = makeClip('hit', 0.36, [
    { t: 0, pose: { chest: [0, 0, 0], head: [0, 0, 0] } },
    { t: 0.09, pose: { chest: [16, -8, 0], head: [20, -10, 0], upperArmL: [-24, 0, 26], upperArmR: [-24, 0, -26], hips: [8, 0, 0] } },
    { t: 0.36, pose: { chest: [0, 0, 0], head: [0, 0, 0] } },
  ]);

  // Held guard: two identical keys so the clip can loop while block is held.
  const guardPose: Pose = {
    chest: [6, 0, 0],
    head: [4, 0, 0],
    upperArmR: [-74, 0, -18],
    forearmR: [-104, 0, 0],
    upperArmL: [-46, 0, 24],
    forearmL: [-92, 0, 0],
    thighL: [-8, 0, 0],
    shinL: [12, 0, 0],
    thighR: [6, 0, 0],
    shinR: [8, 0, 0],
  };
  const block = makeClip('block', 1, [
    { t: 0, pose: guardPose, hipsY: -0.03 },
    { t: 0.5, pose: guardPose, hipsY: -0.05 },
    { t: 1, pose: guardPose, hipsY: -0.03 },
  ]);

  // Quick evasive roll: duck, tuck, extend. Short enough to read as a dodge.
  const dodge = makeClip('dodge', 0.45, [
    {
      t: 0,
      pose: { chest: [-8, 0, 0], thighL: [-24, 0, 0], shinL: [36, 0, 0], thighR: [-16, 0, 0], shinR: [28, 0, 0], upperArmL: [-20, 0, 14], upperArmR: [-20, 0, -14] },
      hipsY: -0.12,
    },
    {
      t: 0.18,
      pose: { chest: [-34, 0, 0], head: [18, 0, 0], thighL: [-58, 0, 0], shinL: [76, 0, 0], thighR: [-52, 0, 0], shinR: [70, 0, 0], upperArmL: [-52, 0, 20], forearmL: [-70, 0, 0], upperArmR: [-52, 0, -20], forearmR: [-70, 0, 0] },
      hipsY: -0.3,
    },
    {
      t: 0.32,
      pose: { chest: [-16, 0, 0], thighL: [-30, 0, 0], shinL: [40, 0, 0], thighR: [-26, 0, 0], shinR: [34, 0, 0], upperArmL: [-24, 0, 16], upperArmR: [-24, 0, -16] },
      hipsY: -0.16,
    },
    { t: 0.45, pose: {}, hipsY: 0 },
  ]);

  const death = makeClip('death', 1.2, [
    { t: 0, pose: {}, hipsY: 0 },
    { t: 0.28, pose: { chest: [22, 0, 0], head: [26, 0, 0], thighL: [-18, 0, 0], shinL: [40, 0, 0], thighR: [-18, 0, 0], shinR: [40, 0, 0], upperArmL: [-30, 0, 30], upperArmR: [-30, 0, -30] }, hipsY: -0.22 },
    { t: 1.2, pose: { hips: [-84, 0, 0], chest: [12, 0, 0], head: [18, 0, 0], thighL: [-30, 0, 0], shinL: [30, 0, 0], thighR: [-24, 0, 0], shinR: [24, 0, 0], upperArmL: [-40, 0, 42], upperArmR: [-40, 0, -42] }, hipsY: -0.74 },
  ]);

  return [idle, walk, run, jump, attack1, attack2, hit, death, block, dodge];
}

// ---------------------------------------------------------------------------
// Procedural rig construction
// ---------------------------------------------------------------------------

const sharedRigMaterial = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.82,
  metalness: 0.05,
  flatShading: true,
});
// Every character shares this material; disposing one rig must not free it.
sharedRigMaterial.userData.shared = true;

function buildProceduralCharacter(id: CharacterId): CharacterAsset {
  let palette = HERO_PALETTE;
  let bulk = 1;
  let scale = 1;
  if (id === 'villager_a') palette = VILLAGER_PALETTES[0]!;
  else if (id === 'villager_b') palette = VILLAGER_PALETTES[1]!;
  else if (id === 'villager_c') palette = VILLAGER_PALETTES[2]!;
  else if (id === 'villager_d') {
    palette = { skin: 0xc9976a, cloth: 0x3f5a6b, accent: 0x9ab0b8, metal: 0x8a8f96, dark: 0x2a2f34 };
  }
  else if (id === 'elder') {
    palette = ELDER_PALETTE;
    scale = 0.97;
  } else if (id === 'goblin') {
    palette = GOBLIN_PALETTE;
    bulk = 0.82;
    scale = 0.78;
  } else if (id === 'hound') {
    palette = HOUND_PALETTE;
    bulk = 0.78;
    scale = 0.6;
  } else if (id === 'warden') {
    palette = WARDEN_PALETTE;
    bulk = 1.18;
    scale = 1.45;
  } else if (id === 'cultist') {
    palette = CULTIST_PALETTE;
    bulk = 0.86;
    scale = 0.9;
  } else if (id === 'knight') {
    palette = KNIGHT_PALETTE;
    bulk = 1.18;
    scale = 1.06;
  } else if (id === 'choir') {
    palette = CHOIR_PALETTE;
    bulk = 1.05;
    scale = 1.34;
  } else if (id === 'bog') {
    palette = BOG_PALETTE;
    bulk = 1.12;
    scale = 1.38;
  } else if (id === 'archer') {
    palette = ARCHER_PALETTE;
    bulk = 0.88;
    scale = 0.82;
  }

  const specs = humanoidBones(palette, bulk);
  const bones: THREE.Bone[] = specs.map((spec) => {
    const bone = new THREE.Bone();
    bone.name = spec.name;
    bone.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
    return bone;
  });
  specs.forEach((spec, i) => {
    if (spec.parent >= 0) bones[spec.parent]!.add(bones[i]!);
  });

  // Bind-pose world matrices, used to place each part box in mesh space.
  const staging = new THREE.Group();
  staging.add(bones[0]!);
  staging.updateMatrixWorld(true);

  const parts: THREE.BufferGeometry[] = [];
  const color = new THREE.Color();

  specs.forEach((spec, i) => {
    if (!spec.part) return;
    const geo = new THREE.BoxGeometry(spec.part.size[0], spec.part.size[1], spec.part.size[2]);
    geo.translate(spec.part.offset[0], spec.part.offset[1], spec.part.offset[2]);
    geo.applyMatrix4(bones[i]!.matrixWorld);

    const count = geo.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    color.setHex(spec.part.color);
    // Cheap vertical shading so flat boxes still read as volumes.
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let v = 0; v < count; v++) {
      const shade = 0.82 + 0.18 * Math.min(1, Math.max(0, pos.getY(v) / 2));
      colors[v * 3] = color.r * shade;
      colors[v * 3 + 1] = color.g * shade;
      colors[v * 3 + 2] = color.b * shade;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const skinIndex = new Uint16Array(count * 4);
    const skinWeight = new Float32Array(count * 4);
    for (let v = 0; v < count; v++) {
      skinIndex[v * 4] = i;
      skinWeight[v * 4] = 1;
    }
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
    parts.push(geo);
  });

  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!merged) throw new Error('procedural character merge failed');
  merged.computeBoundingSphere();

  const mesh = new THREE.SkinnedMesh(merged, sharedRigMaterial);
  mesh.name = `${id}_mesh`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // Bones move outside the bind-pose bounds; culling on bind bounds pops the mesh.
  mesh.frustumCulled = false;

  mesh.add(bones[0]!);
  mesh.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  mesh.bind(skeleton);

  const root = new THREE.Group();
  root.name = id;
  root.add(mesh);
  root.scale.setScalar(scale);

  // A nose block makes facing direction unambiguous at gameplay distance.
  const nose = new THREE.Mesh(
    new THREE.BoxGeometry(0.07, 0.07, 0.1),
    new THREE.MeshStandardMaterial({ color: palette.dark, roughness: 0.9 }),
  );
  nose.position.set(0, 1.7, 0.16);
  nose.castShadow = false;
  root.add(nose);

  return { root, clips: buildClips(), procedural: true };
}

/** Capsule + box + sphere stand-in used when a manifest model cannot load. */
function buildFallbackPrimitive(id: string): THREE.Object3D {
  const group = new THREE.Group();
  group.name = `fallback_${id}`;
  const mat = new THREE.MeshStandardMaterial({ color: 0xb06cff, roughness: 0.7, metalness: 0.1 });
  const capsule = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 1.1, 4, 8), mat);
  capsule.position.y = 0.9;
  capsule.castShadow = true;
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), mat);
  box.position.set(0.4, 0.5, 0);
  box.castShadow = true;
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), mat);
  sphere.position.set(-0.4, 0.4, 0);
  sphere.castShadow = true;
  group.add(capsule, box, sphere);
  return group;
}

// ---------------------------------------------------------------------------
// AssetManager
// ---------------------------------------------------------------------------

export class AssetManager {
  private renderer: THREE.WebGLRenderer | null = null;
  private gltf: GLTFLoader | null = null;
  private draco: DRACOLoader | null = null;
  private ktx2: KTX2Loader | null = null;
  private readonly manifest = new Map<string, ManifestEntry>();
  private readonly loadedModels = new Map<string, { scene: THREE.Object3D; clips: THREE.AnimationClip[] }>();
  private readonly failed = new Set<string>();
  private manifestLoaded = false;

  attachRenderer(renderer: THREE.WebGLRenderer): void {
    this.renderer = renderer;
    this.draco = new DRACOLoader();
    this.draco.setDecoderPath(`${BASE}draco/`);
    this.ktx2 = new KTX2Loader();
    this.ktx2.setTranscoderPath(`${BASE}basis/`);
    this.ktx2.detectSupport(renderer);
    this.gltf = new GLTFLoader();
    this.gltf.setDRACOLoader(this.draco);
    this.gltf.setKTX2Loader(this.ktx2);
    this.gltf.setMeshoptDecoder(MeshoptDecoder);
  }

  /**
   * Reads the manifest and downloads everything in it. A missing or empty
   * manifest is not an error: the game simply runs on procedural stand-ins.
   */
  async loadAll(onProgress: (fraction: number, label: string) => void): Promise<void> {
    let items: ManifestEntry[] = [];
    try {
      const res = await fetch(`${BASE}assets/manifest.json`, { cache: 'no-cache' });
      if (res.ok) {
        const data = (await res.json()) as Manifest;
        items = Array.isArray(data.items) ? data.items : [];
        this.manifestLoaded = true;
      }
    } catch {
      // Offline or no manifest shipped — procedural path handles everything.
    }

    if (items.length === 0) {
      console.info('[AssetManager] manifest empty — using procedural stand-in assets');
      onProgress(1, 'procedural assets');
      return;
    }

    for (const item of items) this.manifest.set(item.id, item);

    let done = 0;
    const total = items.length;
    await Promise.all(
      items.map(async (item) => {
        try {
          if (item.kind === 'model') await this.loadModel(item);
        } catch (err) {
          this.failed.add(item.id);
          console.warn(`[AssetManager] "${item.id}" failed to load, using procedural stand-in`, err);
        } finally {
          done++;
          onProgress(done / total, item.id);
        }
      }),
    );
  }

  private async loadModel(entry: ManifestEntry): Promise<void> {
    if (!this.gltf) throw new Error('AssetManager.attachRenderer() must run first');
    const gltf = await this.gltf.loadAsync(entry.url);
    this.loadedModels.set(entry.id, { scene: gltf.scene, clips: gltf.animations });
  }

  /** Returns a fresh, independently animated character for the given id. */
  createCharacter(id: CharacterId): CharacterAsset {
    const entry = this.manifest.get(id);
    if (entry && !this.failed.has(id)) {
      const cached = this.loadedModels.get(id);
      if (cached) {
        const root = cloneSkinned(cached.scene);
        root.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.castShadow = true;
            mesh.receiveShadow = true;
          }
        });
        return { root, clips: cached.clips, procedural: false };
      }
    }
    return buildProceduralCharacter(id);
  }

  /** Stand-in for a non-character model (props, pickups) that failed to load. */
  createFallback(id: string): THREE.Object3D {
    console.warn(`[AssetManager] no model for "${id}" — procedural stand-in in use`);
    return buildFallbackPrimitive(id);
  }

  hasManifest(): boolean {
    return this.manifestLoaded;
  }

  dispose(): void {
    this.loadedModels.clear();
    this.draco?.dispose();
    this.ktx2?.dispose();
    this.draco = null;
    this.ktx2 = null;
    this.gltf = null;
    this.renderer = null;
  }
}
