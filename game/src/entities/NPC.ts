import * as THREE from 'three';
import { Entity } from './Entity';
import type { CharacterAsset } from '../core/AssetManager';
import type { Terrain } from '../world/Terrain';

export type QuestMarker = 'none' | 'available' | 'turnin';

let markerTextures: { available: THREE.Texture; turnin: THREE.Texture } | null = null;

function buildMarkerTextures(): { available: THREE.Texture; turnin: THREE.Texture } {
  const make = (glyph: string, color: string): THREE.Texture => {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 128, 128);
      ctx.fillStyle = color;
      ctx.font = 'bold 96px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = color;
      ctx.shadowBlur = 18;
      ctx.fillText(glyph, 64, 68);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  return { available: make('!', '#ffd166'), turnin: make('?', '#7ee0c4') };
}

/**
 * Villager NPC: an idle routine (head look-around plus the animated idle clip)
 * and a floating quest marker mirroring the quest giver's state.
 */
export class NPC extends Entity {
  readonly displayName: string;
  readonly dialogueId: string;
  readonly questGiver: boolean;
  readonly talkRadius = 2.8;

  private readonly mixer: THREE.AnimationMixer;
  private readonly headBone: THREE.Object3D | null;
  private readonly marker: THREE.Sprite;
  private markerKind: QuestMarker = 'none';
  private lookTimer = 0;
  private targetHeadYaw = 0;
  private headYaw = 0;

  constructor(
    asset: CharacterAsset,
    opts: { id: string; name: string; questGiver: boolean; yaw: number },
    terrain: Terrain,
  ) {
    super(opts.id);
    this.displayName = opts.name;
    this.dialogueId = opts.id;
    this.questGiver = opts.questGiver;
    this.radius = 0.4;

    this.root.add(asset.root);
    this.root.rotation.y = opts.yaw;
    this.mixer = new THREE.AnimationMixer(asset.root);
    const idle = asset.clips.find((c) => c.name === 'idle');
    if (idle) {
      const action = this.mixer.clipAction(idle);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.play();
    }
    this.headBone = asset.root.getObjectByName('head') ?? null;

    if (!markerTextures) markerTextures = buildMarkerTextures();
    const material = new THREE.SpriteMaterial({
      map: markerTextures.available,
      transparent: true,
      depthWrite: false,
    });
    this.marker = new THREE.Sprite(material);
    this.marker.scale.set(0.55, 0.55, 0.55);
    this.marker.position.set(0, 2.5, 0);
    this.marker.visible = false;
    this.root.add(this.marker);

    // Snap onto the terrain immediately so the NPC never spawns mid-air.
    this.position.y = terrain.sampleHeight(this.position.x, this.position.z);
    this.root.position.copy(this.position);
  }

  setMarker(kind: QuestMarker): void {
    this.markerKind = kind;
    if (!markerTextures) markerTextures = buildMarkerTextures();
    this.marker.visible = kind !== 'none';
    this.marker.material.map = kind === 'turnin' ? markerTextures.turnin : markerTextures.available;
    this.marker.material.needsUpdate = true;
  }

  get markerState(): QuestMarker {
    return this.markerKind;
  }

  override update(dt: number): void {
    this.prevPosition.copy(this.position);
    this.mixer.update(dt);

    // Look-around routine: pick a new head yaw every 2–5 s and ease towards it.
    this.lookTimer -= dt;
    if (this.lookTimer <= 0) {
      this.lookTimer = 2 + Math.random() * 3;
      this.targetHeadYaw = (Math.random() - 0.5) * 1.4;
    }
    this.headYaw = THREE.MathUtils.lerp(this.headYaw, this.targetHeadYaw, Math.min(1, 2.2 * dt));
    if (this.headBone) {
      // Additive on top of the animated idle rotation.
      this.headBone.rotation.y = this.headYaw;
      this.headBone.rotation.x = Math.sin(performance.now() * 0.0007) * 0.05;
    }

    if (this.marker.visible) {
      this.marker.position.y = 2.45 + Math.sin(performance.now() * 0.0022) * 0.08;
    }
  }

  override dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    super.dispose();
  }
}
