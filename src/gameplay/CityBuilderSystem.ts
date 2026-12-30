import * as THREE from 'three';
import phase4Config from '../../data/phase4-config.json';
import type { EventBus } from '../core/events';
import {
  WATER_LEVEL,
  type BuildingKind,
  type PlacedBuilding,
  type PlayerState,
  type SkillId,
} from '../core/types';
import type { ParticleSystem } from '../render/ParticleSystem';
import type { PixelArtAtlas } from '../render/PixelArtAtlas';
import type { ChunkManager } from '../world/ChunkManager';

interface BuildingDef {
  id: BuildingKind;
  name: string;
  icon: string;
  width: number;
  height: number;
  solidRadius: number;
  lightColor?: string;
  lightIntensity?: number;
  walkableBridge?: boolean;
  manaCost: number;
  requiresSkill: SkillId | null;
}

interface BuildingVisual {
  group: THREE.Group;
  animNode: THREE.Object3D;
  isFlat: boolean;
  light: THREE.PointLight | null;
  baseIntensity: number;
  flickerPhase: number;
  animTimer: number;
  settled: boolean;
}

interface GenesisPiece {
  kind: BuildingKind;
  dx: number;
  dz: number;
}

const RISE_DURATION_SEC = 0.48;
const BUILD_SPRITE_TILT_X = -0.22;
const AURA_RADIUS = 11.0;
const BASE_TOWN_REGEN = 0.35;
const BASE_TOWN_REGEN_CAP = 1.4;
const CONJURER_BASE_REGEN = 2.0;
const CONJURER_PER_BUILDING_REGEN = 0.7;
const CONJURER_REGEN_CAP = 7.5;

const CITY_GENESIS_LAYOUT: readonly GenesisPiece[] = [
  // Walkable cobblestone approach & fountain plaza
  { kind: 'plaza_tile', dx: 0, dz: -1.8 },
  { kind: 'plaza_tile', dx: 0, dz: -5.4 },
  // Central illuminated fountain
  { kind: 'fountain', dx: 0, dz: -3.5 },
  // Grand Castle Keep on the northern skyline
  { kind: 'castle_keep', dx: 0, dz: -9.5 },
  // 4 warm-lit cottages framing the east & west streets
  { kind: 'cottage', dx: -4.8, dz: -2.2 },
  { kind: 'cottage', dx: 4.8, dz: -2.2 },
  { kind: 'cottage', dx: -5.2, dz: -6.2 },
  { kind: 'cottage', dx: 5.2, dz: -6.2 },
  // 2 Wizard Spires & 1 Meadow Windmill crowning the skyline
  { kind: 'wizard_tower', dx: -4.2, dz: -9.2 },
  { kind: 'wizard_tower', dx: 4.2, dz: -9.2 },
  { kind: 'windmill', dx: 8.0, dz: -8.2 },
  // 4 glowing Hearth Streetlamps lighting the town square
  { kind: 'lamp_post', dx: -2.4, dz: -2.2 },
  { kind: 'lamp_post', dx: 2.4, dz: -2.2 },
  { kind: 'lamp_post', dx: -2.4, dz: -5.2 },
  { kind: 'lamp_post', dx: 2.4, dz: -5.2 },
];

/**
 * Phase 4 Geomancy City Builder System:
 * - Conjures HD-2D billboard structures, warm/arcane PointLights, and walkable cobblestone bridges
 * - Supports single-structure conjuration with Master Mason unlocks and mana costs
 * - Supports the 15-piece City Genesis ultimate town layout
 * - Radiates cozy mana regen auras for District Conjurers
 */
export class CityBuilderSystem {
  readonly buildings: PlacedBuilding[] = [];

  private readonly atlas: PixelArtAtlas;
  private readonly events: EventBus;
  private readonly particles: ParticleSystem;
  private readonly defs: Record<BuildingKind, BuildingDef>;
  private readonly rootGroup = new THREE.Group();
  private readonly visuals: BuildingVisual[] = [];

  private readonly sharedUnitGeo: THREE.PlaneGeometry;
  private readonly sharedFlatGeo: THREE.PlaneGeometry;
  private readonly contactShadowMat: THREE.MeshBasicMaterial;
  private readonly buildingMats = new Map<BuildingKind, THREE.MeshStandardMaterial>();
  private readonly disposables: THREE.BufferGeometry[] = [];

  private nextId = 0;

  constructor(
    scene: THREE.Scene,
    atlas: PixelArtAtlas,
    events: EventBus,
    particles: ParticleSystem
  ) {
    this.atlas = atlas;
    this.events = events;
    this.particles = particles;
    this.defs = phase4Config.buildings as unknown as Record<BuildingKind, BuildingDef>;

    // Upright quad anchored at bottom-center (0, 0, 0)
    this.sharedUnitGeo = new THREE.PlaneGeometry(1, 1);
    this.sharedUnitGeo.translate(0, 0.5, 0);

    // Flat XZ quad for cobblestone plazas/bridges and contact shadows
    this.sharedFlatGeo = new THREE.PlaneGeometry(1, 1);
    this.sharedFlatGeo.rotateX(-Math.PI / 2);

    this.contactShadowMat = new THREE.MeshBasicMaterial({
      map: this.atlas.contactShadowTex,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });

    scene.add(this.rootGroup);
  }

  getBuildingDef(kind: BuildingKind): Readonly<BuildingDef> | undefined {
    return this.defs[kind];
  }

  placeBuilding(
    kind: BuildingKind,
    x: number,
    z: number,
    player: PlayerState,
    chunks: ChunkManager,
    hasMasterMason: boolean,
    free = false
  ): PlacedBuilding | null {
    const def = this.defs[kind];
    if (!def) return null;

    if (!free) {
      if (def.requiresSkill && !(def.requiresSkill === 'master_mason' && hasMasterMason)) {
        return null;
      }
      if (player.mana < def.manaCost) {
        return null;
      }
      player.mana -= def.manaCost;
    }

    const placed = this.spawnBuildingInternal(kind, x, z, player.name, chunks, 0);
    this.particles.spawnBurst(
      placed.x,
      placed.y + 0.5,
      placed.z,
      20,
      def.lightColor ?? '#ffd875',
      2.6,
      3.1,
      7.5,
      1.35
    );

    this.events.emit('city:built', {
      kind,
      x: placed.x,
      z: placed.z,
    });

    return placed;
  }

  /**
   * ULTIMATE CITY GENESIS: conjures a complete 15-piece illuminated medieval-cozy
   * town layout around (centerX, centerZ) with staggered spring-in animation.
   */
  conjureEntireCity(
    centerX: number,
    centerZ: number,
    player: PlayerState,
    chunks: ChunkManager
  ): number {
    let count = 0;
    for (let i = 0; i < CITY_GENESIS_LAYOUT.length; i++) {
      const piece = CITY_GENESIS_LAYOUT[i];
      const def = this.defs[piece.kind];
      if (!def) continue;

      const placed = this.spawnBuildingInternal(
        piece.kind,
        centerX + piece.dx,
        centerZ + piece.dz,
        player.name,
        chunks,
        i * 0.04
      );
      this.particles.spawnBurst(
        placed.x,
        placed.y + 0.55,
        placed.z,
        10,
        def.lightColor ?? '#ffe270',
        2.8,
        3.4,
        7.0,
        1.4
      );
      count += 1;
    }

    this.events.emit('city:built', {
      kind: 'castle_keep',
      x: centerX,
      z: centerZ,
      isCityGenesis: true,
    });

    return count;
  }

  isWalkableBridge(wx: number, wz: number): boolean {
    const plazaDef = this.defs.plaza_tile;
    const halfW = (plazaDef?.width ?? 2.0) * 0.5;
    const halfH = (plazaDef?.height ?? 2.0) * 0.5;

    for (const b of this.buildings) {
      if (b.kind !== 'plaza_tile') continue;
      if (Math.abs(wx - b.x) <= halfW && Math.abs(wz - b.z) <= halfH) {
        return true;
      }
    }
    return false;
  }

  getNearbyAuraRegen(x: number, z: number, hasDistrictConjurer: boolean): number {
    let nearbyCount = 0;
    const radiusSq = AURA_RADIUS * AURA_RADIUS;

    for (const b of this.buildings) {
      if (b.kind === 'plaza_tile') continue;
      const dx = b.x - x;
      const dz = b.z - z;
      if (dx * dx + dz * dz <= radiusSq) {
        nearbyCount += 1;
      }
    }

    if (nearbyCount === 0) return 0;

    if (hasDistrictConjurer) {
      return Math.min(
        CONJURER_REGEN_CAP,
        CONJURER_BASE_REGEN + nearbyCount * CONJURER_PER_BUILDING_REGEN
      );
    }

    return Math.min(BASE_TOWN_REGEN_CAP, nearbyCount * BASE_TOWN_REGEN);
  }

  update(dt: number, elapsed: number): void {
    for (const vis of this.visuals) {
      if (!vis.settled) {
        vis.animTimer += dt;
        if (vis.animTimer < 0) {
          vis.group.visible = false;
        } else {
          vis.group.visible = true;
          const t = Math.min(1, vis.animTimer / RISE_DURATION_SEC);
          const spring = easeOutBack(t);

          if (vis.isFlat) {
            const s = Math.max(0.05, spring);
            vis.animNode.scale.set(s, 1, s);
            vis.animNode.position.y = 0;
          } else {
            const sy = Math.max(0.05, spring);
            const sxz = Math.max(0.2, 1 + (1 - spring) * 0.22);
            vis.animNode.scale.set(sxz, sy, sxz);
            vis.animNode.position.y = (1 - t) * -0.32;
          }

          if (t >= 1) {
            vis.animNode.scale.set(1, 1, 1);
            vis.animNode.position.y = 0;
            vis.settled = true;
          }
        }
      }

      if (vis.light) {
        const flicker =
          1 +
          Math.sin(elapsed * 4.5 + vis.flickerPhase) * 0.06 +
          Math.sin(elapsed * 10.8 + vis.flickerPhase * 1.7) * 0.03;
        vis.light.intensity = vis.baseIntensity * flicker;
      }
    }
  }

  dispose(): void {
    for (const mat of this.buildingMats.values()) {
      mat.dispose();
    }
    this.buildingMats.clear();
    this.contactShadowMat.dispose();
    this.sharedUnitGeo.dispose();
    this.sharedFlatGeo.dispose();
    for (const geo of this.disposables) {
      geo.dispose();
    }
    this.disposables.length = 0;
    this.rootGroup.clear();
  }

  private spawnBuildingInternal(
    kind: BuildingKind,
    x: number,
    z: number,
    placedBy: string,
    chunks: ChunkManager,
    animDelaySec: number
  ): PlacedBuilding {
    const def = this.defs[kind];
    const rawElev = chunks.getElevationAt(x, z);
    const y = def.walkableBridge
      ? Math.max(rawElev, WATER_LEVEL + 0.04)
      : Math.max(rawElev, WATER_LEVEL + 0.01);

    const placed: PlacedBuilding = {
      id: `bldg_${++this.nextId}_${kind}`,
      kind,
      x,
      y,
      z,
      placedBy,
    };
    this.buildings.push(placed);

    const group = new THREE.Group();
    group.position.set(x, y, z);

    const animNode = new THREE.Group();
    group.add(animNode);

    const mat = this.getOrCreateMaterial(kind, def);
    const isFlat = Boolean(def.walkableBridge);
    let light: THREE.PointLight | null = null;
    const baseIntensity = def.lightIntensity ?? 0;

    if (isFlat) {
      const tileGeo = new THREE.PlaneGeometry(def.width, def.height);
      tileGeo.rotateX(-Math.PI / 2);
      this.disposables.push(tileGeo);

      const tileMesh = new THREE.Mesh(tileGeo, mat);
      tileMesh.position.set(0, 0.04, 0);
      tileMesh.receiveShadow = true;
      tileMesh.castShadow = false;
      tileMesh.renderOrder = 1;
      animNode.add(tileMesh);
    } else {
      const spriteMesh = new THREE.Mesh(this.sharedUnitGeo, mat);
      spriteMesh.scale.set(def.width, def.height, 1);
      spriteMesh.rotation.x = BUILD_SPRITE_TILT_X;
      spriteMesh.castShadow = true;
      spriteMesh.receiveShadow = true;
      animNode.add(spriteMesh);

      const shadowRadius = def.solidRadius > 0 ? def.solidRadius * 2.3 : def.width * 0.75;
      const shadowMesh = new THREE.Mesh(this.sharedFlatGeo, this.contactShadowMat);
      shadowMesh.scale.set(shadowRadius, 1, shadowRadius * 0.75);
      shadowMesh.position.set(0, 0.03, 0.06);
      shadowMesh.renderOrder = 1;
      group.add(shadowMesh);

      if (def.lightColor && baseIntensity > 0) {
        light = new THREE.PointLight(def.lightColor, baseIntensity, 12, 1.8);
        light.position.set(0, Math.min(def.height * 0.65, 2.6), 0.55);
        light.castShadow = false;
        group.add(light);
      }
    }

    if (animDelaySec > 0) {
      group.visible = false;
    } else {
      animNode.scale.set(1.15, 0.05, 1.15);
    }

    this.rootGroup.add(group);
    this.visuals.push({
      group,
      animNode,
      isFlat,
      light,
      baseIntensity,
      flickerPhase: x * 0.73 + z * 0.41,
      animTimer: -animDelaySec,
      settled: false,
    });

    return placed;
  }

  private getOrCreateMaterial(
    kind: BuildingKind,
    def: BuildingDef
  ): THREE.MeshStandardMaterial {
    let mat = this.buildingMats.get(kind);
    if (!mat) {
      const tex = this.atlas.getBuildingTexture(kind);
      if (def.walkableBridge) {
        mat = new THREE.MeshStandardMaterial({
          map: tex,
          transparent: true,
          alphaTest: 0.15,
          roughness: 0.9,
          metalness: 0.04,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
      } else {
        mat = new THREE.MeshStandardMaterial({
          map: tex,
          alphaTest: 0.45,
          side: THREE.DoubleSide,
          roughness: 0.85,
          metalness: 0.02,
        });
      }
      this.buildingMats.set(kind, mat);
    }
    return mat;
  }
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const u = t - 1;
  return 1 + c3 * u * u * u + c1 * u * u;
}
