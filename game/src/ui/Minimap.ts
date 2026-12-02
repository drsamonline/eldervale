import type { Enemy } from '../entities/Enemy';
import type { NPC } from '../entities/NPC';
import type { Collider, HerbSpawn } from '../world/WorldBuilder';

export interface MinimapData {
  playerX: number;
  playerZ: number;
  playerYaw: number;
  camYaw: number;
  enemies: Enemy[];
  npcs: NPC[];
  herbs: HerbSpawn[];
  colliders: Collider[];
  /** Tracked-objective pin, in world space. */
  marker?: { x: number; z: number } | null;
}

const RANGE_METRES = 68;
const DUNGEON = { minX: 52, maxX: 72, minZ: -81, maxZ: -39 };

/** Fog of war: a 4 m grid over the 320 m world. */
const WORLD_SIZE = 320;
const GRID = 80;
const CELL = WORLD_SIZE / GRID;
const SIGHT_RADIUS = 26;

/**
 * North-up minimap plus a scrolling compass strip.
 *
 * Redrawn at ~10 Hz (not per frame) because it walks the collider list. The
 * player sits at the centre; everything else is plotted relative to them, so the
 * map never needs a transform stack beyond one translate.
 */
export class Minimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly compass: HTMLCanvasElement;
  private readonly cctx: CanvasRenderingContext2D | null;
  private readonly explored = new Uint8Array(GRID * GRID);
  private readonly mask: HTMLCanvasElement;
  private readonly maskCtx: CanvasRenderingContext2D | null;
  private readonly fog: HTMLCanvasElement;
  private readonly fogCtx: CanvasRenderingContext2D | null;
  private maskDirty = true;
  private colours = { enemy: '#e0574f', boss: '#ff8a3a', npc: '#e8c479', herb: '#6fe3c4' };

  constructor(canvas: HTMLCanvasElement, compass: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.compass = compass;
    this.cctx = compass.getContext('2d');

    this.mask = document.createElement('canvas');
    this.mask.width = GRID;
    this.mask.height = GRID;
    this.maskCtx = this.mask.getContext('2d');

    this.fog = document.createElement('canvas');
    this.fog.width = canvas.width;
    this.fog.height = canvas.height;
    this.fogCtx = this.fog.getContext('2d');
  }

  /** Enemy dots are the ones that matter for colour-blind players. */
  setPalette(palette: 'default' | 'deuteranopia' | 'protanopia'): void {
    if (palette === 'deuteranopia') {
      this.colours = { enemy: '#f3722c', boss: '#ffd166', npc: '#4cc9f0', herb: '#a7f3d0' };
    } else if (palette === 'protanopia') {
      this.colours = { enemy: '#ef476f', boss: '#ffd166', npc: '#06d6a0', herb: '#b8e6ff' };
    } else {
      this.colours = { enemy: '#e0574f', boss: '#ff8a3a', npc: '#e8c479', herb: '#6fe3c4' };
    }
  }

  private cellIndex(x: number, z: number): number {
    const ix = Math.floor((x + WORLD_SIZE / 2) / CELL);
    const iz = Math.floor((z + WORLD_SIZE / 2) / CELL);
    if (ix < 0 || iz < 0 || ix >= GRID || iz >= GRID) return -1;
    return iz * GRID + ix;
  }

  isExplored(x: number, z: number): boolean {
    const index = this.cellIndex(x, z);
    return index >= 0 && this.explored[index] === 1;
  }

  /** Lights up the cells around the player. Cheap: only touches the disc. */
  explore(x: number, z: number, radius = SIGHT_RADIUS): void {
    const cells = Math.ceil(radius / CELL);
    const cx = Math.floor((x + WORLD_SIZE / 2) / CELL);
    const cz = Math.floor((z + WORLD_SIZE / 2) / CELL);
    for (let iz = cz - cells; iz <= cz + cells; iz++) {
      if (iz < 0 || iz >= GRID) continue;
      for (let ix = cx - cells; ix <= cx + cells; ix++) {
        if (ix < 0 || ix >= GRID) continue;
        const wx = (ix + 0.5) * CELL - WORLD_SIZE / 2;
        const wz = (iz + 0.5) * CELL - WORLD_SIZE / 2;
        if ((wx - x) ** 2 + (wz - z) ** 2 > radius * radius) continue;
        const index = iz * GRID + ix;
        if (this.explored[index] === 1) continue;
        this.explored[index] = 1;
        this.maskDirty = true;
      }
    }
  }

  /** Forgets everything — used when a new game starts. */
  resetFog(): void {
    this.explored.fill(0);
    this.maskDirty = true;
  }

  private rebuildMask(): void {
    if (!this.maskDirty || !this.maskCtx) return;
    const image = this.maskCtx.createImageData(GRID, GRID);
    for (let i = 0; i < this.explored.length; i++) {
      if (this.explored[i] !== 1) continue;
      image.data[i * 4 + 3] = 255;
    }
    this.maskCtx.putImageData(image, 0, 0);
    this.maskDirty = false;
  }

  /** Dark overlay everywhere the player has not been, drawn over the base map. */
  private drawFog(data: MinimapData, cx: number, cy: number, scale: number): void {
    const ctx = this.fogCtx;
    if (!ctx) return;
    this.rebuildMask();

    const size = this.fog.width;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, size, this.fog.height);
    ctx.fillStyle = 'rgba(4, 8, 11, 0.94)';
    ctx.fillRect(0, 0, size, this.fog.height);

    // Punch out what has been seen: the mask is world-space, the map is
    // player-relative, so it is positioned from the world origin each frame.
    ctx.globalCompositeOperation = 'destination-out';
    const worldPx = WORLD_SIZE * scale;
    const originX = cx + (-WORLD_SIZE / 2 - data.playerX) * scale;
    const originY = cy + (-WORLD_SIZE / 2 - data.playerZ) * scale;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.mask, originX, originY, worldPx, worldPx);
    ctx.globalCompositeOperation = 'source-over';

    this.ctx?.drawImage(this.fog, 0, 0);
  }

  render(data: MinimapData): void {
    this.explore(data.playerX, data.playerZ);
    this.drawMap(data);
    this.drawCompass(data.camYaw);
  }

  private drawMap(data: MinimapData): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const radius = Math.min(cx, cy) - 2;
    const scale = radius / RANGE_METRES;

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = 'rgba(8, 16, 20, 0.92)';
    ctx.fillRect(0, 0, w, h);

    // Grass tint inside the ring, dungeon slab in stone grey.
    ctx.fillStyle = 'rgba(58, 92, 56, 0.55)';
    ctx.fillRect(0, 0, w, h);
    this.fillRect(ctx, DUNGEON, data, cx, cy, scale, 'rgba(96, 96, 100, 0.9)');

    // Building and wall footprints.
    ctx.fillStyle = 'rgba(196, 178, 138, 0.55)';
    for (const collider of data.colliders) {
      if (!('minX' in collider)) continue;
      const width = (collider.maxX - collider.minX) * scale;
      const height = (collider.maxZ - collider.minZ) * scale;
      if (width < 1.2 && height < 1.2) continue; // skip fence posts
      if (!this.isExplored(collider.minX, collider.minZ)) continue;
      const x = cx + (collider.minX - data.playerX) * scale;
      const y = cy + (collider.minZ - data.playerZ) * scale;
      if (x < -40 || y < -40 || x > w + 40 || y > h + 40) continue;
      ctx.fillRect(x, y, Math.max(1.5, width), Math.max(1.5, height));
    }

    // Herbs.
    ctx.fillStyle = this.colours.herb;
    for (const herb of data.herbs) {
      if (!herb.object.visible) continue;
      if (!this.isExplored(herb.position.x, herb.position.z)) continue;
      this.dot(ctx, herb.position.x, herb.position.z, data, cx, cy, scale, 2.4);
    }

    // NPCs.
    ctx.fillStyle = this.colours.npc;
    for (const npc of data.npcs) {
      if (!this.isExplored(npc.position.x, npc.position.z)) continue;
      this.dot(ctx, npc.position.x, npc.position.z, data, cx, cy, scale, 3);
    }

    // Enemies, bosses larger.
    for (const enemy of data.enemies) {
      if (enemy.isDead) continue;
      if (!this.isExplored(enemy.position.x, enemy.position.z)) continue;
      ctx.fillStyle = enemy.boss ? this.colours.boss : this.colours.enemy;
      this.dot(ctx, enemy.position.x, enemy.position.z, data, cx, cy, scale, enemy.boss ? 4.5 : 3);
    }

    ctx.restore();

    this.drawFog(data, cx, cy, scale);

    // Tracked objective: a gold diamond with a ring, always on top of the fog.
    if (data.marker) {
      const mx = cx + (data.marker.x - data.playerX) * scale;
      const my = cy + (data.marker.z - data.playerZ) * scale;
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#ffd76a';
      ctx.fillRect(-4, -4, 8, 8);
      ctx.strokeStyle = 'rgba(255, 215, 106, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-6.5, -6.5, 13, 13);
      ctx.restore();
    }

    // Player arrow at the centre, pointing where they face.
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.atan2(Math.sin(data.playerYaw), -Math.cos(data.playerYaw)));
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fillStyle = '#f6f2e6';
    ctx.fill();
    ctx.restore();

    // Ring + north marker.
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(232, 196, 121, 0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = 'rgba(232, 196, 121, 0.85)';
    ctx.font = 'bold 11px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', cx, 14);
  }

  private fillRect(
    ctx: CanvasRenderingContext2D,
    rect: { minX: number; maxX: number; minZ: number; maxZ: number },
    data: MinimapData,
    cx: number,
    cy: number,
    scale: number,
    colour: string,
  ): void {
    ctx.fillStyle = colour;
    ctx.fillRect(
      cx + (rect.minX - data.playerX) * scale,
      cy + (rect.minZ - data.playerZ) * scale,
      (rect.maxX - rect.minX) * scale,
      (rect.maxZ - rect.minZ) * scale,
    );
  }

  private dot(
    ctx: CanvasRenderingContext2D,
    x: number,
    z: number,
    data: MinimapData,
    cx: number,
    cy: number,
    scale: number,
    size: number,
  ): void {
    const px = cx + (x - data.playerX) * scale;
    const py = cy + (z - data.playerZ) * scale;
    if (px < 0 || py < 0 || px > this.canvas.width || py > this.canvas.height) return;
    ctx.beginPath();
    ctx.arc(px, py, size, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawCompass(camYaw: number): void {
    const ctx = this.cctx;
    if (!ctx) return;
    const w = this.compass.width;
    const h = this.compass.height;
    const cx = w / 2;
    // camYaw 0 looks north (-Z), so heading in degrees is camYaw rotated into 0..360.
    const heading = ((camYaw * 180) / Math.PI + 360) % 360;
    const pxPerDegree = 2.6;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(8, 16, 20, 0.55)';
    ctx.fillRect(0, 0, w, h);

    const marks: Array<[number, string]> = [
      [0, 'N'],
      [45, 'NE'],
      [90, 'E'],
      [135, 'SE'],
      [180, 'S'],
      [225, 'SW'],
      [270, 'W'],
      [315, 'NW'],
    ];

    for (const [bearing, label] of marks) {
      let rel = ((bearing - heading + 540) % 360) - 180;
      const x = cx + rel * pxPerDegree;
      if (x < 8 || x > w - 8) continue;
      const cardinal = label.length === 1;
      ctx.fillStyle = cardinal ? 'rgba(232, 196, 121, 0.95)' : 'rgba(159, 179, 187, 0.7)';
      ctx.font = `${cardinal ? 'bold 13px' : '10px'} ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(label, x, h / 2 + 5);
      ctx.fillRect(x - 0.5, 0, 1, cardinal ? 6 : 3);
    }

    // Centre needle.
    ctx.fillStyle = 'rgba(246, 242, 230, 0.9)';
    ctx.beginPath();
    ctx.moveTo(cx, h - 1);
    ctx.lineTo(cx - 4, h - 8);
    ctx.lineTo(cx + 4, h - 8);
    ctx.closePath();
    ctx.fill();
    void w;
  }
}
