import * as THREE from 'three';
import phase3Config from '../../data/phase3-config.json';
import type { EventBus } from '../core/events';
import {
  BIOME_LABELS,
  WATER_LEVEL,
  type BiomeId,
  type CropId,
  type PlayerState,
  type ProceduralItem,
  type WaystoneEntry,
} from '../core/types';
import type { Inventory } from '../items/Inventory';
import type { ItemGenerator } from '../items/ItemGenerator';
import type { ParticleSystem } from '../render/ParticleSystem';
import type { PixelArtAtlas } from '../render/PixelArtAtlas';
import type { ChunkManager } from '../world/ChunkManager';

export interface MerchantOffer {
  id: string;
  kind: 'seed' | 'ley_shard' | 'waystone_kit';
  cropId?: CropId;
  count: number;
  price: number;
  label: string;
}

interface StarterWaystoneConfig {
  id: string;
  name: string;
  biome: BiomeId;
  x: number;
  z: number;
}

interface WaystonesConfig {
  placeCostGold: number;
  interactRadius?: number;
  starterWaystones: StarterWaystoneConfig[];
}

interface RoutePoint {
  x: number;
  z: number;
}

interface MerchantConfig {
  name: string;
  speed: number;
  pauseSeconds: number;
  interactRadius: number;
  route: RoutePoint[];
  shopItems: MerchantOffer[];
}

interface DynamicWaystoneVisual {
  entry: WaystoneEntry;
  group: THREE.Group;
  spriteMesh: THREE.Mesh;
  light: THREE.PointLight;
}

type MerchantMoveState = 'paused' | 'moving';

const TELEPORT_Z_OFFSET = 1.4;
const CART_TILT_RAD = -0.22;
const WAYSTONE_LIGHT_COLOR = '#52e5ff';
const WARP_GOLD_COLOR = '#ffe078';
const MERCHANT_LANTERN_COLOR = '#ffbe55';

let customWaystoneSeq = 1;
let merchantItemSeq = 1;

/**
 * World-life system for Wildhearth Phase 3:
 * - Fast-travel Waystone Network across all 6 biomes + player-placed Waystones
 * - Wandering Merchant Caravan ("Bramble the Wandering Peddler") with 3D lantern-lit cart
 */
export class WorldLifeSystem {
  private readonly scene: THREE.Scene;
  private readonly atlas: PixelArtAtlas;
  private readonly events: EventBus;
  private readonly particles: ParticleSystem;
  private readonly itemGen: ItemGenerator;

  private readonly waystonesConfig: WaystonesConfig;
  private readonly merchantConfig: MerchantConfig;
  private readonly starterWaystoneIds: ReadonlySet<string>;
  private readonly waystoneInteractRadius: number;

  private readonly waystones: WaystoneEntry[] = [];
  private readonly dynamicWaystones: DynamicWaystoneVisual[] = [];
  private readonly offers: MerchantOffer[];

  private merchantX: number;
  private merchantY = 0.4;
  private merchantZ: number;
  private merchantState: MerchantMoveState = 'paused';
  private routeIndex = 0;
  private pauseTimer: number;
  private merchantFacingDir = 1;
  private merchantWalkCycle = 0;
  private lanternSparkTimer = 0;

  private readonly merchantGroup: THREE.Group;
  private readonly merchantSprite: THREE.Mesh;
  private readonly merchantLight: THREE.PointLight;

  constructor(
    scene: THREE.Scene,
    atlas: PixelArtAtlas,
    events: EventBus,
    particles: ParticleSystem,
    itemGen: ItemGenerator
  ) {
    this.scene = scene;
    this.atlas = atlas;
    this.events = events;
    this.particles = particles;
    this.itemGen = itemGen;

    this.waystonesConfig = phase3Config.waystones as WaystonesConfig;
    this.merchantConfig = phase3Config.merchant as MerchantConfig;
    this.waystoneInteractRadius =
      this.waystonesConfig.interactRadius ?? phase3Config.cauldron.interactRadius;

    this.starterWaystoneIds = new Set(this.waystonesConfig.starterWaystones.map((w) => w.id));
    for (const starter of this.waystonesConfig.starterWaystones) {
      this.waystones.push({
        id: starter.id,
        name: starter.name,
        biome: starter.biome,
        x: starter.x,
        z: starter.z,
        discovered: true,
      });
    }

    this.offers = this.merchantConfig.shopItems.map((offer) => ({ ...offer }));

    const firstStop = this.merchantConfig.route[0] ?? { x: -3.2, z: 3.5 };
    this.merchantX = firstStop.x;
    this.merchantZ = firstStop.z;
    this.pauseTimer = this.merchantConfig.pauseSeconds;

    const { group, sprite, light } = this.createMerchantVisuals();
    this.merchantGroup = group;
    this.merchantSprite = sprite;
    this.merchantLight = light;
    this.merchantGroup.position.set(this.merchantX, this.merchantY, this.merchantZ);
    this.scene.add(this.merchantGroup);
  }

  getWaystones(): readonly WaystoneEntry[] {
    return this.waystones;
  }

  isNearAnyWaystone(x: number, z: number): boolean {
    for (const ws of this.waystones) {
      if (Math.hypot(x - ws.x, z - ws.z) <= this.waystoneInteractRadius) {
        return true;
      }
    }
    return false;
  }

  addWaystone(ws: WaystoneEntry): void {
    const existing = this.waystones.find((entry) => entry.id === ws.id);
    if (existing) {
      existing.discovered = existing.discovered || ws.discovered;
      return;
    }

    const entry: WaystoneEntry = { ...ws };
    this.waystones.push(entry);

    if (!this.starterWaystoneIds.has(entry.id) || entry.placedBy) {
      this.spawnDynamicWaystoneVisual(entry);
    }
  }

  placeWaystoneAt(
    x: number,
    z: number,
    biome: BiomeId,
    playerName: string,
    player: PlayerState,
    inventory?: Inventory
  ): WaystoneEntry | null {
    let paidWithKit = false;
    if (inventory) {
      const kitIdx = inventory.slots.findIndex(
        (s) => s !== null && (s.templateKey === 'waystone_kit' || s.iconShape === 'waystone')
      );
      if (kitIdx !== -1) {
        paidWithKit = inventory.consumeOneAt(kitIdx);
      }
    }

    if (!paidWithKit) {
      const cost = this.waystonesConfig.placeCostGold;
      if (player.gold < cost) {
        return null;
      }
      player.gold -= cost;
    }

    const biomeName = BIOME_LABELS[biome]?.name ?? biome;
    const entry: WaystoneEntry = {
      id: `ws_custom_${Date.now()}_${customWaystoneSeq++}`,
      name: `${biomeName} Spire`,
      biome,
      x: Math.round(x * 10) / 10,
      z: Math.round(z * 10) / 10,
      discovered: true,
      placedBy: playerName,
    };

    this.addWaystone(entry);
    this.particles.spawnBurst(entry.x, Math.max(0.6, player.y + 0.8), entry.z, 22, WAYSTONE_LIGHT_COLOR, 3.2, 3.4, 5.2, 1.65);
    this.particles.spawnBurst(entry.x, Math.max(0.6, player.y + 0.8), entry.z, 14, WARP_GOLD_COLOR, 2.5, 3.0, 4.8, 1.7);
    this.events.emit('waystone:placed', { waystone: entry });
    return entry;
  }

  teleportTo(waystoneId: string, player: PlayerState, chunks: ChunkManager): WaystoneEntry | null {
    const ws = this.waystones.find((entry) => entry.id === waystoneId && entry.discovered);
    if (!ws) return null;

    const destX = ws.x;
    const destZ = ws.z + TELEPORT_Z_OFFSET;

    this.particles.spawnBurst(player.x, player.y + 0.7, player.z, 20, WAYSTONE_LIGHT_COLOR, 3.0, 3.2, 4.5, 1.65);
    this.particles.spawnBurst(player.x, player.y + 0.7, player.z, 12, WARP_GOLD_COLOR, 2.4, 2.8, 4.2, 1.7);

    chunks.updateAround(destX, destZ);
    const elev = chunks.getElevationAt(destX, destZ);

    player.x = destX;
    player.y = Math.max(WATER_LEVEL, elev);
    player.z = destZ;
    player.vx = 0;
    player.vz = 0;

    this.particles.spawnBurst(destX, player.y + 0.8, destZ, 26, WAYSTONE_LIGHT_COLOR, 3.4, 3.6, 4.5, 1.75);
    this.particles.spawnBurst(destX, player.y + 0.8, destZ, 16, WARP_GOLD_COLOR, 2.8, 3.2, 4.2, 1.8);

    this.events.emit('waystone:teleported', { waystone: ws });
    return ws;
  }

  getMerchantPosition(): { x: number; z: number } {
    return { x: this.merchantX, z: this.merchantZ };
  }

  isNearMerchant(x: number, z: number): boolean {
    return Math.hypot(x - this.merchantX, z - this.merchantZ) <= this.merchantConfig.interactRadius;
  }

  getShopOffers(): readonly MerchantOffer[] {
    return this.offers;
  }

  buyOffer(
    offerId: string,
    inventory: Inventory,
    player: PlayerState
  ): { success: boolean; message: string } {
    const offer = this.offers.find((o) => o.id === offerId);
    if (!offer) {
      return { success: false, message: 'Merchant offer not found.' };
    }
    if (player.gold < offer.price) {
      return {
        success: false,
        message: `Not enough gold (requires ${offer.price}g, have ${player.gold}g).`,
      };
    }

    const item = this.createOfferItem(offer);
    if (!inventory.addItem(item)) {
      return { success: false, message: 'Inventory is full!' };
    }

    player.gold -= offer.price;
    this.events.emit('merchant:trade', {
      kind: 'buy',
      label: offer.label,
      goldDelta: -offer.price,
    });
    return { success: true, message: `Purchased ${offer.label} for ${offer.price}g.` };
  }

  sellSlot(
    slotIndex: number,
    inventory: Inventory,
    player: PlayerState
  ): { success: boolean; earned: number; name?: string } {
    if (slotIndex < 0 || slotIndex >= inventory.slots.length) {
      return { success: false, earned: 0 };
    }
    const existing = inventory.slots[slotIndex];
    if (!existing || existing.category === 'tool') {
      return { success: false, earned: 0 };
    }

    const removed = inventory.removeOneAt(slotIndex);
    if (!removed) {
      return { success: false, earned: 0 };
    }

    const earned = Math.max(1, Math.round(removed.value));
    player.gold += earned;

    this.events.emit('merchant:trade', {
      kind: 'sell',
      label: removed.name,
      goldDelta: earned,
    });
    return { success: true, earned, name: removed.name };
  }

  update(dt: number, elapsed: number, chunks: ChunkManager): void {
    this.updateMerchantCaravan(dt, elapsed, chunks);
    this.updateDynamicWaystones(elapsed, chunks);
  }

  private updateMerchantCaravan(dt: number, elapsed: number, chunks: ChunkManager): void {
    const route = this.merchantConfig.route;
    if (route.length > 0) {
      if (this.merchantState === 'paused') {
        this.pauseTimer -= dt;
        if (this.pauseTimer <= 0) {
          this.routeIndex = (this.routeIndex + 1) % route.length;
          this.merchantState = 'moving';
        }
      } else {
        const target = route[this.routeIndex];
        const dx = target.x - this.merchantX;
        const dz = target.z - this.merchantZ;
        const dist = Math.hypot(dx, dz);
        const step = this.merchantConfig.speed * dt;

        if (dist <= step || dist < 0.04) {
          this.merchantX = target.x;
          this.merchantZ = target.z;
          this.merchantState = 'paused';
          this.pauseTimer = this.merchantConfig.pauseSeconds;
        } else {
          this.merchantX += (dx / dist) * step;
          this.merchantZ += (dz / dist) * step;
          if (Math.abs(dx) > 0.02) {
            this.merchantFacingDir = dx < 0 ? -1 : 1;
          }
          this.merchantWalkCycle += dt * 7.5;
        }
      }
    }

    const elev = chunks.getElevationAt(this.merchantX, this.merchantZ);
    this.merchantY = Math.max(WATER_LEVEL + 0.04, elev);

    const bob =
      this.merchantState === 'moving'
        ? Math.abs(Math.sin(this.merchantWalkCycle)) * 0.07
        : Math.sin(elapsed * 2.0) * 0.015;
    this.merchantGroup.position.set(this.merchantX, this.merchantY, this.merchantZ);
    this.merchantSprite.position.y = bob;
    this.merchantSprite.scale.x = this.merchantFacingDir;

    this.merchantLight.intensity = 2.2 + Math.sin(elapsed * 4.4) * 0.25;

    this.lanternSparkTimer -= dt;
    if (this.lanternSparkTimer <= 0) {
      this.lanternSparkTimer = 0.65;
      this.particles.spawnBurst(
        this.merchantX + this.merchantFacingDir * 0.65,
        this.merchantY + 1.45,
        this.merchantZ + 0.1,
        1,
        MERCHANT_LANTERN_COLOR,
        0.35,
        0.65,
        -0.4,
        1.4
      );
    }
  }

  private updateDynamicWaystones(elapsed: number, chunks: ChunkManager): void {
    for (let i = 0; i < this.dynamicWaystones.length; i++) {
      const visual = this.dynamicWaystones[i];
      const elev = chunks.getElevationAt(visual.entry.x, visual.entry.z);
      visual.group.position.set(visual.entry.x, Math.max(WATER_LEVEL, elev), visual.entry.z);
      const pulse = 1.4 + Math.sin(elapsed * 2.8 + i) * 0.25;
      visual.light.intensity = pulse;
      const mat = visual.spriteMesh.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = 1.3 + Math.sin(elapsed * 2.8 + i) * 0.2;
    }
  }

  private spawnDynamicWaystoneVisual(entry: WaystoneEntry): void {
    const group = new THREE.Group();
    const tex = this.atlas.getPropTexture('waystone', 0);

    const geo = new THREE.PlaneGeometry(1.5, 2.4);
    geo.translate(0, 1.2, 0);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      roughness: 0.85,
      emissive: new THREE.Color(WAYSTONE_LIGHT_COLOR),
      emissiveMap: tex,
      emissiveIntensity: 1.45,
    });
    const spriteMesh = new THREE.Mesh(geo, mat);
    spriteMesh.rotation.x = CART_TILT_RAD;
    spriteMesh.castShadow = true;
    spriteMesh.receiveShadow = true;
    group.add(spriteMesh);

    const shadowGeo = new THREE.PlaneGeometry(1.5, 1.05);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.atlas.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.y = 0.03;
    shadowMesh.renderOrder = 1;
    group.add(shadowMesh);

    const light = new THREE.PointLight(WAYSTONE_LIGHT_COLOR, 1.6, 9, 1.7);
    light.position.set(0, 1.7, 0.2);
    group.add(light);

    group.position.set(entry.x, 0.4, entry.z);
    this.scene.add(group);
    this.dynamicWaystones.push({ entry, group, spriteMesh, light });
  }

  private createOfferItem(offer: MerchantOffer): ProceduralItem {
    if (offer.kind === 'seed') {
      return this.itemGen.createSeedPacket(offer.cropId ?? 'sunwheat', offer.count);
    }
    if (offer.kind === 'ley_shard') {
      return {
        id: `merchant_ley_${merchantItemSeq++}`,
        templateKey: 'ley_shard',
        name: 'Ley Crystal Shard',
        baseType: 'Ley Crystal Shard',
        category: 'reagent',
        iconShape: 'crystal',
        biomeOrigin: 'mistwood',
        rarity: 'rare',
        tags: ['Ley-Touched', 'Magnetic'],
        primaryColor: '#69d9ff',
        accentColor: '#f5d0ff',
        value: 48,
        stackable: true,
        count: offer.count,
        description: 'Humming prism of wild magic — catalyst for enchanting and cauldron alchemy.',
      };
    }

    return {
      id: `merchant_ws_${merchantItemSeq++}`,
      templateKey: 'waystone_kit',
      name: 'Portable Waystone',
      baseType: 'Portable Waystone',
      category: 'relic',
      iconShape: 'waystone',
      biomeOrigin: 'astral_hollow',
      rarity: 'rare',
      tags: ['Ley-Touched', 'Ancient'],
      primaryColor: '#6ce8ff',
      accentColor: '#ffe082',
      value: offer.price,
      stackable: true,
      count: offer.count,
      description: 'Place anywhere in the world to anchor a new fast-travel Waystone Spire.',
    };
  }

  private createMerchantVisuals(): {
    group: THREE.Group;
    sprite: THREE.Mesh;
    light: THREE.PointLight;
  } {
    const group = new THREE.Group();
    const tex = this.buildMerchantCartTexture();

    const geo = new THREE.PlaneGeometry(2.5, 2.05);
    geo.translate(0, 1.0, 0);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      roughness: 0.85,
      emissive: new THREE.Color('#ffb84d'),
      emissiveMap: this.buildMerchantEmissiveTexture(),
      emissiveIntensity: 1.15,
    });
    const sprite = new THREE.Mesh(geo, mat);
    sprite.rotation.x = CART_TILT_RAD;
    sprite.castShadow = true;
    sprite.receiveShadow = true;
    group.add(sprite);

    const shadowGeo = new THREE.PlaneGeometry(2.2, 1.3);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.atlas.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.78,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.y = 0.03;
    shadowMesh.renderOrder = 1;
    group.add(shadowMesh);

    const light = new THREE.PointLight(MERCHANT_LANTERN_COLOR, 2.2, 9.5, 1.6);
    light.position.set(0.65, 1.55, 0.25);
    group.add(light);

    return { group, sprite, light };
  }

  private buildMerchantCartTexture(): THREE.Texture {
    if (typeof document === 'undefined') {
      return new THREE.Texture();
    }
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 26;
    const ctx = canvas.getContext('2d');
    if (!ctx) return new THREE.Texture();

    const px = (x: number, y: number, w: number, h: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    };

    // Arched cloth canopy
    px(4, 3, 18, 8, '#3f6e62');
    px(5, 2, 16, 2, '#548c7d');
    px(4, 9, 18, 2, '#d4a359');
    px(7, 4, 2, 5, '#e8c47c');
    px(13, 4, 2, 5, '#e8c47c');
    px(19, 4, 2, 5, '#e8c47c');

    // Wooden wagon body & goods
    px(3, 11, 20, 7, '#6b4226');
    px(4, 12, 18, 5, '#8c5832');
    px(6, 10, 3, 3, '#72e6ff'); // potion bottle
    px(10, 10, 4, 3, '#e8b056'); // crate

    // Bramble the Peddler beside cart front
    px(22, 8, 5, 4, '#6e459c'); // wizard hood
    px(23, 10, 3, 2, '#f5d2b0'); // face
    px(21, 12, 7, 7, '#4e7d63'); // cozy cloak
    px(23, 13, 3, 5, '#d49a4a'); // satchel strap

    // Hanging lantern pole & lantern
    px(20, 5, 1, 7, '#54351e');
    px(21, 5, 4, 1, '#54351e');
    px(24, 6, 3, 4, '#ffdf78');
    px(25, 7, 1, 2, '#ffffff');

    // Spoked wooden wheels
    px(5, 17, 6, 6, '#3d2414');
    px(6, 18, 4, 4, '#8f5d38');
    px(7, 19, 2, 2, '#d9b066');

    px(15, 17, 6, 6, '#3d2414');
    px(16, 18, 4, 4, '#8f5d38');
    px(17, 19, 2, 2, '#d9b066');

    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private buildMerchantEmissiveTexture(): THREE.Texture {
    if (typeof document === 'undefined') {
      return new THREE.Texture();
    }
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 26;
    const ctx = canvas.getContext('2d');
    if (!ctx) return new THREE.Texture();

    ctx.fillStyle = '#ffdf78';
    ctx.fillRect(24, 6, 3, 4);
    ctx.fillStyle = '#72e6ff';
    ctx.fillRect(6, 10, 3, 3);

    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }
}
