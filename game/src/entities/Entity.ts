import * as THREE from 'three';

/**
 * Base entity: transform, interpolation state and disposal.
 *
 * Gameplay runs on a fixed 1/60 s step; rendering interpolates between the last
 * two simulated positions so motion stays smooth on higher refresh displays.
 */
export abstract class Entity {
  readonly id: string;
  readonly root = new THREE.Group();
  readonly position = new THREE.Vector3();
  readonly prevPosition = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();

  radius = 0.4;
  height = 1.8;
  alive = true;

  constructor(id: string) {
    this.id = id;
  }

  setPosition(x: number, y: number, z: number): void {
    this.position.set(x, y, z);
    this.prevPosition.copy(this.position);
    this.root.position.copy(this.position);
  }

  abstract update(dt: number): void;

  /** Called once per rendered frame with 0..1 between the last two steps. */
  syncVisual(alpha: number): void {
    this.root.position.lerpVectors(this.prevPosition, this.position, alpha);
  }

  dispose(): void {
    disposeObject(this.root);
    if (this.root.parent) this.root.parent.remove(this.root);
  }
}

/**
 * Frees GPU resources under `root`. Materials flagged `userData.shared` (the
 * character rig material, for example) are left alone because other objects
 * still reference them.
 */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    // Meshes, sprites and points all hold GPU buffers; sprites carry a canvas
    // texture per instance (health bars, quest markers) that leaks without this.
    const renderable = obj as THREE.Mesh & { material?: THREE.Material | THREE.Material[] };
    if (obj instanceof THREE.Mesh) obj.geometry?.dispose();

    const material = renderable.material;
    if (!material) return;
    const disposeOne = (mat: THREE.Material): void => {
      if (mat.userData.shared) return;
      const map = (mat as THREE.MeshStandardMaterial).map;
      if (map) map.dispose();
      mat.dispose();
    };
    if (Array.isArray(material)) material.forEach(disposeOne);
    else disposeOne(material);
  });
}

/** Scratch objects reused by per-frame maths so update loops allocate nothing. */
export const scratch = {
  v1: new THREE.Vector3(),
  v2: new THREE.Vector3(),
  v3: new THREE.Vector3(),
  q1: new THREE.Quaternion(),
  e1: new THREE.Euler(),
  m1: new THREE.Matrix4(),
};
