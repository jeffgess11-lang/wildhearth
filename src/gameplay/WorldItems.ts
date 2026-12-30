import * as THREE from 'three';
import type { EventBus } from '../core/events';
import { SeededRNG } from '../core/rng';
import {
  CHUNK_SIZE,
  RARITY_COLORS,
  type ChunkData,
  type ProceduralItem,
  type WorldItemEntity,
} from '../core/types';
import type { LivingCodex } from '../items/Codex';
import type { Inventory } from '../items/Inventory';
import type { ItemGenerator } from '../items/ItemGenerator';
import type { NetSessionAdapter } from '../net/NetTypes';
import type { ParticleSystem } from '../render/ParticleSystem';
import type { PixelArtAtlas } from '../render/PixelArtAtlas';
import type { ChunkManager } from '../world/ChunkManager';

interface ItemVisual {
  entity: WorldItemEntity;
  group: THREE.Group;
  sprite: THREE.Mesh;
  beam: THREE.Mesh | null;
  chunkKey: string | null;
}

/**
 * Manages procedural forageable & dropped 3D world items:
 * - Spawns biome-appropriate tagged items per chunk + curated starter pickups
 * - Renders crisp floating pixel icons with rarity glow beams & squash-and-stretch arcs
 * - Handles `Bouncy` / `Volatile` physics when tossed (`Q`)
 * - Smooth magnetic loot pull toward the player (scaled by `Magnetic` inventory items!)
 */
export class WorldItemManager {
  private readonly scene: THREE.Scene;
  private readonly atlas: PixelArtAtlas;
  private readonly itemGen: ItemGenerator;
  private readonly events: EventBus;
  private readonly particles: ParticleSystem;
  private readonly items = new Map<string, ItemVisual>();
  private readonly spawnedChunks = new Set<string>();
  private readonly sharedQuadGeo: THREE.PlaneGeometry;
  private readonly sharedShadowGeo: THREE.PlaneGeometry;
  private readonly sharedBeamGeo: THREE.CylinderGeometry;
  private readonly shadowMat: THREE.MeshBasicMaterial;

  constructor(
    scene: THREE.Scene,
    atlas: PixelArtAtlas,
    itemGen: ItemGenerator,
    events: EventBus,
    particles: ParticleSystem
  ) {
    this.scene = scene;
    this.atlas = atlas;
    this.itemGen = itemGen;
    this.events = events;
    this.particles = particles;

    this.sharedQuadGeo = new THREE.PlaneGeometry(0.76, 0.76);
    this.sharedShadowGeo = new THREE.PlaneGeometry(0.68, 0.48);
    this.sharedShadowGeo.rotateX(-Math.PI / 2);
    this.sharedBeamGeo = new THREE.CylinderGeometry(0.08, 0.24, 1.8, 8, 1, true);
    this.sharedBeamGeo.translate(0, 0.9, 0);

    this.shadowMat = new THREE.MeshBasicMaterial({
      map: atlas.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.65,
    });
  }

  /** Spawns organic forageable pickups when a new chunk streams in (once per chunk per session) */
  populateChunk(chunk: ChunkData): void {
    if (this.spawnedChunks.has(chunk.key)) return;
    this.spawnedChunks.add(chunk.key);

    const rng = new SeededRNG(chunk.cx * 92821 ^ chunk.cz * 68917 ^ 55109);
    const count = chunk.cx === 0 && chunk.cz === 0 ? 7 : rng.int(3, 5);

    // Guaranteed scenic starter pickups near the spawn clearing & path to dock
    if (chunk.cx === 0 && chunk.cz === 0) {
      const spots: [number, number][] = [
        [-2.2, 1.5],
        [2.6, -1.8],
        [-1.4, -2.6],
        [3.1, 3.3],
        [5.6, 2.2],
      ];
      for (const [sx, sz] of spots) {
        const ix = Math.floor(sx);
        const iz = Math.floor(sz);
        const lx = ((ix % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const lz = ((iz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
        const t = chunk.tiles[lz * CHUNK_SIZE + lx];
        if (t.waterDepth === 0) {
          const item = this.itemGen.generateForageItem(t.biome, 0.15, rng);
          this.spawnWorldItem(item, sx, t.elevation, sz, 0, 0, 0, 0, chunk.key);
        }
      }
      return;
    }

    let placed = 0;
    for (let tries = 0; tries < 28 && placed < count; tries++) {
      const lx = rng.int(1, CHUNK_SIZE - 2);
      const lz = rng.int(1, CHUNK_SIZE - 2);
      const t = chunk.tiles[lz * CHUNK_SIZE + lx];
      if (t.waterDepth > 0 || t.kind === 'dock') continue;
      const wx = chunk.cx * CHUNK_SIZE + lx + 0.5;
      const wz = chunk.cz * CHUNK_SIZE + lz + 0.5;
      const item = this.itemGen.generateForageItem(t.biome, t.leyDensity * 0.25, rng);
      this.spawnWorldItem(item, wx, t.elevation, wz, 0, 0, 0, 0, chunk.key);
      placed++;
    }
  }

  /** Spawns a physical dropped/popped item with velocity & optional toss delay */
  spawnWorldItem(
    item: ProceduralItem,
    x: number,
    y: number,
    z: number,
    vx = 0,
    vy = 0,
    vz = 0,
    pickupDelay = 0,
    chunkKey: string | null = null
  ): WorldItemEntity {
    const entity: WorldItemEntity = {
      id: `${item.id}_${Math.random().toString(36).slice(2, 7)}`,
      item,
      x,
      y: y + 0.35,
      z,
      vx,
      vy,
      vz,
      age: Math.random() * 6,
      pickupDelay,
      bounces: 0,
      magnetized: false,
    };

    const group = new THREE.Group();
    const tex = this.atlas.getItemTexture(item.iconShape, item.primaryColor, item.accentColor);
    const isGlowing =
      item.rarity === 'rare' ||
      item.rarity === 'epic' ||
      item.rarity === 'mythic' ||
      item.tags.includes('Bioluminescent') ||
      item.tags.includes('Ley-Touched');

    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.5,
      emissive: isGlowing ? new THREE.Color(RARITY_COLORS[item.rarity]) : new THREE.Color('#000000'),
      emissiveMap: isGlowing ? tex : null,
      emissiveIntensity: item.rarity === 'mythic' ? 1.5 : item.rarity === 'epic' ? 1.15 : isGlowing ? 0.65 : 0,
    });
    const sprite = new THREE.Mesh(this.sharedQuadGeo, mat);
    sprite.rotation.x = -0.25;
    sprite.castShadow = true;
    group.add(sprite);

    const shadow = new THREE.Mesh(this.sharedShadowGeo, this.shadowMat);
    shadow.position.y = -0.32;
    shadow.renderOrder = 1;
    group.add(shadow);

    // Subtle rarity light beam for Rare+ pickups
    let beam: THREE.Mesh | null = null;
    if (item.rarity === 'rare' || item.rarity === 'epic' || item.rarity === 'mythic') {
      const bMat = new THREE.MeshBasicMaterial({
        color: RARITY_COLORS[item.rarity],
        transparent: true,
        opacity: item.rarity === 'mythic' ? 0.32 : 0.2,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      beam = new THREE.Mesh(this.sharedBeamGeo, bMat);
      beam.position.y = -0.35;
      group.add(beam);
    }

    group.position.set(entity.x, entity.y, entity.z);
    this.scene.add(group);
    this.items.set(entity.id, { entity, group, sprite, beam, chunkKey });
    return entity;
  }

  update(
    dt: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    chunks: ChunkManager,
    inventory: Inventory,
    codex: LivingCodex,
    net: NetSessionAdapter,
    onBounceSound: () => void
  ): void {
    const magnetRadius = inventory.getMagnetRadius();

    for (const [id, vis] of this.items.entries()) {
      const e = vis.entity;
      e.age += dt;
      if (e.pickupDelay > 0) e.pickupDelay -= dt;

      const groundY = chunks.getElevationAt(e.x, e.z);
      const restY = groundY + 0.42;

      // Apply toss / pop gravity & Bouncy / Volatile tag physics!
      if (e.y > restY || Math.abs(e.vx) > 0.04 || Math.abs(e.vz) > 0.04 || e.vy > 0.05) {
        e.vy -= 14.5 * dt;
        e.x += e.vx * dt;
        e.y += e.vy * dt;
        e.z += e.vz * dt;
        e.vx *= Math.exp(-dt * 2.2);
        e.vz *= Math.exp(-dt * 2.2);

        if (e.y <= restY) {
          e.y = restY;
          const isBouncy = e.item.tags.includes('Bouncy');
          const isVolatile = e.item.tags.includes('Volatile');
          if (Math.abs(e.vy) > 1.8 && e.bounces < (isBouncy ? 4 : 2)) {
            e.vy = -e.vy * (isBouncy ? 0.72 : 0.35);
            e.bounces++;
            onBounceSound();
            if (isVolatile) {
              this.particles.spawnBurst(e.x, e.y, e.z, 12, '#ff8e42', 3.4, 2.8, 7.5, 1.8);
            }
          } else {
            e.vy = 0;
            e.vx *= 0.4;
            e.vz *= 0.4;
          }
        }
      }

      // Magnetic loot vacuum pull toward player
      const dx = playerX - e.x;
      const dz = playerZ - e.z;
      const dist = Math.hypot(dx, dz);
      const effectiveRadius = e.item.tags.includes('Magnetic') ? magnetRadius + 1.2 : magnetRadius;

      if (e.pickupDelay <= 0 && dist < effectiveRadius) {
        e.magnetized = true;
        const pullSpeed = 7.5 + (1 - dist / effectiveRadius) * 9.0;
        if (dist > 0.01) {
          e.x += (dx / dist) * pullSpeed * dt;
          e.z += (dz / dist) * pullSpeed * dt;
          e.y += (playerY + 0.75 - e.y) * Math.min(1, dt * 10);
        }
      }

      // Pickup completion!
      if (e.pickupDelay <= 0 && dist < 0.62) {
        if (inventory.addItem(e.item)) {
          const biome = chunks.getBiomeAt(playerX, playerZ);
          const { entry, isNew } = codex.recordDiscovery(e.item, net.playerName, biome);
          net.broadcastItemPickup(e.id, e.item, biome);
          if (isNew) {
            net.broadcastCodexDiscovery(entry);
            this.events.emit('codex:discovered', { entry });
          }
          this.particles.spawnBurst(
            playerX,
            playerY + 0.7,
            playerZ,
            e.item.rarity === 'mythic' ? 22 : 10,
            RARITY_COLORS[e.item.rarity],
            2.6,
            3.1,
            6.5,
            1.6
          );
          this.events.emit('item:pickedUp', { item: e.item, isNewCodex: isNew });
          this.removeVisual(id, vis);
          continue;
        }
      }

      // Gentle bobbing + squash-and-stretch scale pulse
      const bob = Math.sin(e.age * 3.1) * 0.1;
      vis.group.position.set(e.x, e.y + bob, e.z);
      const stretch = e.magnetized ? 1.18 : 1 + Math.sin(e.age * 4.5) * 0.05;
      vis.sprite.scale.set(1 / Math.sqrt(stretch), stretch, 1);
      if (vis.beam) {
        vis.beam.rotation.y += dt * 1.4;
      }
    }
  }

  private removeVisual(id: string, vis: ItemVisual): void {
    this.scene.remove(vis.group);
    (vis.sprite.material as THREE.Material).dispose();
    if (vis.beam) (vis.beam.material as THREE.Material).dispose();
    this.items.delete(id);
  }

  getActiveCount(): number {
    return this.items.size;
  }

  /** Cooks raw dropped fish, crops, or forage items caught in a Hearth Fireball blast */
  cookItemsNear(x: number, z: number, radius: number): number {
    let cookedCount = 0;
    const rSq = radius * radius;
    for (const vis of this.items.values()) {
      const e = vis.entity;
      if (
        e.item.category !== 'fish' &&
        e.item.category !== 'crop' &&
        e.item.category !== 'forage'
      ) {
        continue;
      }
      if (e.item.tags.includes('Hearth-Cooked')) continue;
      const dx = e.x - x;
      const dz = e.z - z;
      if (dx * dx + dz * dz > rSq) continue;

      const cooked = this.itemGen.createCookedItem(e.item);
      e.item = cooked;
      e.vy = 4.2;
      const tex = this.atlas.getItemTexture(cooked.iconShape, cooked.primaryColor, cooked.accentColor);
      const mat = vis.sprite.material as THREE.MeshStandardMaterial;
      mat.map = tex;
      mat.emissive = new THREE.Color('#ffae42');
      mat.emissiveMap = tex;
      mat.emissiveIntensity = 0.8;
      mat.needsUpdate = true;

      this.particles.spawnBurst(e.x, e.y + 0.3, e.z, 14, '#ffae42', 2.4, 3.2, 6.5, 1.8);
      this.events.emit('item:cooked', { item: cooked, x: e.x, z: e.z });
      cookedCount++;
    }
    return cookedCount;
  }
}
