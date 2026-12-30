import { CHUNK_SIZE, type BiomeId, type ChunkData, type ChunkTile, type PropData } from '../core/types';
import { WorldGenerator } from './WorldGenerator';

export interface ChunkLifecycleCallbacks {
  onChunkLoaded: (chunk: ChunkData) => void;
  onChunkUnloaded: (key: string, chunk: ChunkData) => void;
}

/**
 * Streams 16x16 chunks dynamically around the player's world position,
 * caches generated chunk data, and provides fast spatial queries for
 * physics, fishing water depth, collision, and biome detection.
 */
export class ChunkManager {
  readonly generator: WorldGenerator;
  readonly chunks = new Map<string, ChunkData>();
  readonly loadRadius: number;
  private lastCenterCx = Number.NaN;
  private lastCenterCz = Number.NaN;
  private callbacks: ChunkLifecycleCallbacks;

  private walkableOverride?: (wx: number, wz: number) => boolean;

  constructor(generator: WorldGenerator, loadRadius = 2, callbacks: ChunkLifecycleCallbacks) {
    this.generator = generator;
    this.loadRadius = loadRadius;
    this.callbacks = callbacks;
  }

  setWalkableOverride(fn: (wx: number, wz: number) => boolean): void {
    this.walkableOverride = fn;
  }

  static chunkKey(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  static worldToChunk(wx: number, wz: number): { cx: number; cz: number } {
    return {
      cx: Math.floor(wx / CHUNK_SIZE),
      cz: Math.floor(wz / CHUNK_SIZE),
    };
  }

  updateAround(wx: number, wz: number): void {
    const { cx, cz } = ChunkManager.worldToChunk(wx, wz);
    if (cx === this.lastCenterCx && cz === this.lastCenterCz) return;
    this.lastCenterCx = cx;
    this.lastCenterCz = cz;

    const needed = new Set<string>();
    for (let dz = -this.loadRadius; dz <= this.loadRadius; dz++) {
      for (let dx = -this.loadRadius; dx <= this.loadRadius; dx++) {
        const ncx = cx + dx;
        const ncz = cz + dz;
        const key = ChunkManager.chunkKey(ncx, ncz);
        needed.add(key);
        if (!this.chunks.has(key)) {
          const chunk = this.generator.generateChunk(ncx, ncz);
          this.chunks.set(key, chunk);
          this.callbacks.onChunkLoaded(chunk);
        }
      }
    }

    for (const [key, chunk] of this.chunks.entries()) {
      if (!needed.has(key)) {
        this.chunks.delete(key);
        this.callbacks.onChunkUnloaded(key, chunk);
      }
    }
  }

  getTileAt(wx: number, wz: number): ChunkTile {
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const cx = Math.floor(ix / CHUNK_SIZE);
    const cz = Math.floor(iz / CHUNK_SIZE);
    const chunk = this.chunks.get(ChunkManager.chunkKey(cx, cz));
    if (chunk) {
      const lx = ((ix % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const lz = ((iz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      return chunk.tiles[lz * CHUNK_SIZE + lx];
    }
    return this.generator.sampleTile(ix, iz);
  }

  getElevationAt(wx: number, wz: number): number {
    // Smooth bilinear sample across tile centers for silky-smooth walking over gentle terrain
    const x0 = Math.floor(wx - 0.5);
    const z0 = Math.floor(wz - 0.5);
    const fx = wx - 0.5 - x0;
    const fz = wz - 0.5 - z0;
    const e00 = this.getTileAt(x0, z0).elevation;
    const e10 = this.getTileAt(x0 + 1, z0).elevation;
    const e01 = this.getTileAt(x0, z0 + 1).elevation;
    const e11 = this.getTileAt(x0 + 1, z0 + 1).elevation;
    const a = e00 + (e10 - e00) * fx;
    const b = e01 + (e11 - e01) * fx;
    return a + (b - a) * fz;
  }

  getBiomeAt(wx: number, wz: number): BiomeId {
    return this.getTileAt(wx, wz).biome;
  }

  getWaterDepthAt(wx: number, wz: number): number {
    return this.getTileAt(wx, wz).waterDepth;
  }

  isWalkable(wx: number, wz: number): boolean {
    if (this.walkableOverride?.(wx, wz)) return true;
    const tile = this.getTileAt(wx, wz);
    if (tile.kind === 'deep_water') return false;
    return true;
  }

  /** Returns colliding solid props within nearby chunks for smooth circle resolution */
  getNearbySolidProps(wx: number, wz: number): PropData[] {
    const { cx, cz } = ChunkManager.worldToChunk(wx, wz);
    const result: PropData[] = [];
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const chunk = this.chunks.get(ChunkManager.chunkKey(cx + dx, cz + dz));
        if (!chunk) continue;
        for (const p of chunk.props) {
          if (!p.solid) continue;
          const distSq = (p.x - wx) * (p.x - wx) + (p.z - wz) * (p.z - wz);
          if (distSq < 9.0) result.push(p);
        }
      }
    }
    return result;
  }

  /** Finds nearest water tile along or near a ray/direction for ergonomic fishing */
  findWaterTarget(
    ox: number,
    oz: number,
    dirX: number,
    dirZ: number,
    minDist: number,
    maxDist: number
  ): { x: number; z: number; depth: number; biome: BiomeId } | null {
    const len = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / len;
    const nz = dirZ / len;
    // Sample along aim ray first
    for (let d = minDist; d <= maxDist; d += 0.5) {
      const tx = ox + nx * d;
      const tz = oz + nz * d;
      const tile = this.getTileAt(tx, tz);
      if (tile.kind === 'deep_water' || tile.kind === 'shallow_water') {
        return { x: tx, z: tz, depth: Math.max(0.15, tile.waterDepth), biome: tile.biome };
      }
    }
    // Slight cone fallback (+/- 25 deg) so casting near a shoreline feels forgiving
    for (const angle of [0.35, -0.35, 0.7, -0.7]) {
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const rx = nx * c - nz * s;
      const rz = nx * s + nz * c;
      for (let d = minDist; d <= maxDist; d += 0.6) {
        const tx = ox + rx * d;
        const tz = oz + rz * d;
        const tile = this.getTileAt(tx, tz);
        if (tile.kind === 'deep_water' || tile.kind === 'shallow_water') {
          return { x: tx, z: tz, depth: Math.max(0.15, tile.waterDepth), biome: tile.biome };
        }
      }
    }
    return null;
  }
}
