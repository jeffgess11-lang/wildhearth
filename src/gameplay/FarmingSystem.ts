import * as THREE from 'three';
import phase2Config from '../../data/phase2-config.json';
import type { EventBus } from '../core/events';
import type {
  BiomeId,
  CropId,
  FarmPlotState,
  ModifierTag,
  ProceduralItem,
  TileKind,
} from '../core/types';
import type { Inventory } from '../items/Inventory';
import type { ItemGenerator } from '../items/ItemGenerator';
import type { ParticleSystem } from '../render/ParticleSystem';
import type { ChunkManager } from '../world/ChunkManager';
import type { WorldItemManager } from './WorldItems';

interface CropConfig {
  name: string;
  seedKey: string;
  seedName: string;
  stageSeconds: number;
  baseYield: number;
  preferredBiome: BiomeId;
  biomeSpeedMult: number;
  primaryColor: string;
  accentColor: string;
  baseValue: number;
  defaultTags: ModifierTag[];
}

interface FarmingConfig {
  waterDurationSec: number;
  dewyAdjacentChance: number;
  rainAutoWaterIntervalSec: number;
  crops: Record<CropId, CropConfig>;
}

interface PlotVisual {
  group: THREE.Group;
  soilMesh: THREE.Mesh;
  soilMat: THREE.MeshStandardMaterial;
  cropMesh: THREE.Mesh | null;
  cropMat: THREE.MeshStandardMaterial | null;
  isWateredVis: boolean;
  elevation: number;
}

const TILLABLE_TILES: ReadonlySet<TileKind> = new Set<TileKind>([
  'grass',
  'meadow_flower',
  'moss',
]);

const MATURE_STAGE = 3;

/**
 * Cozy farming loop (implements `design/phase2-magic-farming.md` Section 1):
 * - Tills walkable grass/meadow_flower/moss tiles into farmland plots
 * - Supports watering (1x1, 3x3 Chebyshev, area spells, rain auto-watering, Dewy synergy)
 * - Plants seeds and grows watered crops across stages 0..3 with preferred-biome speed bonus
 * - Harvests mature crops with Multi-Harvest, Auto-Replant, Dewy synergy, and bonus seed drops
 */
export class FarmingSystem {
  readonly plots = new Map<string, FarmPlotState>();

  private readonly visuals = new Map<string, PlotVisual>();
  private readonly rootGroup = new THREE.Group();
  private readonly soilGeo: THREE.PlaneGeometry;
  private readonly cropGeo: THREE.PlaneGeometry;
  private readonly config: FarmingConfig;

  private readonly events: EventBus;
  private readonly particles: ParticleSystem;
  private readonly itemGen: ItemGenerator;
  private readonly getCropTexture: (cropId: CropId, stage: number) => THREE.CanvasTexture;
  private readonly getSoilTexture: (watered: boolean) => THREE.CanvasTexture;

  private rainTimer = 0;

  constructor(
    scene: THREE.Scene,
    events: EventBus,
    particles: ParticleSystem,
    itemGen: ItemGenerator,
    getCropTexture: (cropId: CropId, stage: number) => THREE.CanvasTexture,
    getSoilTexture: (watered: boolean) => THREE.CanvasTexture
  ) {
    this.events = events;
    this.particles = particles;
    this.itemGen = itemGen;
    this.getCropTexture = getCropTexture;
    this.getSoilTexture = getSoilTexture;
    this.config = phase2Config.farming as unknown as FarmingConfig;

    this.soilGeo = new THREE.PlaneGeometry(0.94, 0.94);
    this.soilGeo.rotateX(-Math.PI / 2);

    // Anchor crop billboard bottom-center at y = 0 for clean ground placement
    this.cropGeo = new THREE.PlaneGeometry(0.92, 0.92);
    this.cropGeo.translate(0, 0.46, 0);

    scene.add(this.rootGroup);
  }

  private static plotKey(wx: number, wz: number): string {
    return `${wx},${wz}`;
  }

  /** Tills a walkable grass, meadow_flower, or moss tile into farmland. */
  till(wx: number, wz: number, chunks: ChunkManager): boolean {
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const key = FarmingSystem.plotKey(ix, iz);
    if (this.plots.has(key)) return false;

    const tile = chunks.getTileAt(ix, iz);
    if (!TILLABLE_TILES.has(tile.kind)) return false;

    const centerX = ix + 0.5;
    const centerZ = iz + 0.5;
    if (!chunks.isWalkable(centerX, centerZ)) return false;

    const nearbyProps = chunks.getNearbySolidProps(centerX, centerZ);
    for (const prop of nearbyProps) {
      if (Math.hypot(prop.x - centerX, prop.z - centerZ) < prop.radius + 0.25) {
        return false;
      }
    }

    const plot: FarmPlotState = {
      wx: ix,
      wz: iz,
      wateredUntil: 0,
      cropId: null,
      stage: 0,
      growthTimer: 0,
    };
    this.plots.set(key, plot);

    const elev = tile.elevation + 0.03;
    const plotGroup = new THREE.Group();
    plotGroup.position.set(centerX, elev, centerZ);

    const soilMat = new THREE.MeshStandardMaterial({
      map: this.getSoilTexture(false),
      transparent: true,
      roughness: 0.92,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const soilMesh = new THREE.Mesh(this.soilGeo, soilMat);
    soilMesh.receiveShadow = true;
    plotGroup.add(soilMesh);

    this.rootGroup.add(plotGroup);
    this.visuals.set(key, {
      group: plotGroup,
      soilMesh,
      soilMat,
      cropMesh: null,
      cropMat: null,
      isWateredVis: false,
      elevation: elev,
    });

    this.events.emit('farm:tilled', { wx: ix, wz: iz });
    this.particles.spawnBurst(centerX, elev + 0.08, centerZ, 10, '#8c5a32', 2.0, 2.2, 9.0, 1.0);
    return true;
  }

  /** Waters tilled plot(s) within Chebyshev radius (default 0 = 1x1; 1 = 3x3). */
  water(wx: number, wz: number, elapsed: number, radius = 0): number {
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const r = Math.max(0, Math.floor(radius));
    let count = 0;

    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const tx = ix + dx;
        const tz = iz + dz;
        const key = FarmingSystem.plotKey(tx, tz);
        const plot = this.plots.get(key);
        if (!plot) continue;

        this.applyWaterToPlot(plot, key, elapsed, true);
        count++;
      }
    }

    return count;
  }

  /** Waters all tilled plots in the square [cx-r..cx+r, cz-r..cz+r]. */
  waterArea(cx: number, cz: number, radiusTiles: number, elapsed: number): number {
    return this.water(cx, cz, elapsed, radiusTiles);
  }

  /** Plants a seed on an empty tilled plot and creates its stage-0 billboard sprite. */
  plant(wx: number, wz: number, cropId: CropId): boolean {
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const key = FarmingSystem.plotKey(ix, iz);
    const plot = this.plots.get(key);
    if (!plot || plot.cropId !== null) return false;

    const cropCfg = this.config.crops[cropId];
    if (!cropCfg) return false;

    plot.cropId = cropId;
    plot.stage = 0;
    plot.growthTimer = 0;

    const vis = this.visuals.get(key);
    if (vis) {
      this.createOrUpdateCropMesh(vis, cropId, 0);
      this.particles.spawnBurst(
        ix + 0.5,
        vis.elevation + 0.12,
        iz + 0.5,
        6,
        cropCfg.accentColor,
        1.4,
        1.8,
        7.5,
        1.05
      );
    }

    this.events.emit('farm:planted', { wx: ix, wz: iz, cropId });
    return true;
  }

  /**
   * Advances planted crops (stage < 3) within Chebyshev radius by +stages (clamped to 3).
   * Used by the Rapid Bloom spell.
   */
  advanceNearbyCrops(
    cx: number,
    cz: number,
    radiusTiles: number,
    stages: number,
    elapsed: number
  ): number {
    const ix = Math.floor(cx);
    const iz = Math.floor(cz);
    const r = Math.max(0, Math.floor(radiusTiles));
    const stageDelta = Math.max(0, Math.floor(stages));
    if (stageDelta === 0) return 0;

    let boosted = 0;
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const tx = ix + dx;
        const tz = iz + dz;
        const key = FarmingSystem.plotKey(tx, tz);
        const plot = this.plots.get(key);
        if (!plot || plot.cropId === null || plot.stage >= MATURE_STAGE) continue;

        plot.stage = Math.min(MATURE_STAGE, plot.stage + stageDelta);
        if (plot.stage >= MATURE_STAGE) {
          plot.growthTimer = 0;
        }
        // Keep boosted mid-growth plots hydrated if currently dry
        if (plot.wateredUntil <= elapsed) {
          this.applyWaterToPlot(plot, key, elapsed, false);
        }

        const vis = this.visuals.get(key);
        if (vis) {
          this.createOrUpdateCropMesh(vis, plot.cropId, plot.stage);
          this.particles.spawnBurst(
            tx + 0.5,
            vis.elevation + 0.35,
            tz + 0.5,
            10,
            '#6ee7a8',
            2.1,
            2.6,
            6.0,
            1.35
          );
        }
        boosted++;
      }
    }

    return boosted;
  }

  /**
   * Harvests a mature (stage >= 3) crop with enchantment & tag synergies:
   * - `multi_harvest`: +1 bonus yield AND harvests adjacent ripe crops
   * - `auto_replant`: resets stage to 0 keeping cropId instead of clearing
   * - `Dewy` tag: waters adjacent tilled plots with probability from config
   */
  harvest(
    wx: number,
    wz: number,
    chunks: ChunkManager,
    tool: ProceduralItem | null,
    elapsed: number,
    inventory: Inventory,
    worldItems: WorldItemManager
  ): boolean {
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const plot = this.plots.get(FarmingSystem.plotKey(ix, iz));
    if (!plot || plot.cropId === null || plot.stage < MATURE_STAGE) return false;

    return this.harvestSinglePlot(plot, chunks, tool, elapsed, inventory, worldItems, true);
  }

  getPlotAt(wx: number, wz: number): FarmPlotState | undefined {
    return this.plots.get(FarmingSystem.plotKey(Math.floor(wx), Math.floor(wz)));
  }

  update(dt: number, elapsed: number, chunks: ChunkManager, isRaining: boolean): void {
    if (isRaining) {
      this.rainTimer += dt;
      if (this.rainTimer >= this.config.rainAutoWaterIntervalSec) {
        this.rainTimer %= this.config.rainAutoWaterIntervalSec;
        for (const [key, plot] of this.plots.entries()) {
          this.applyWaterToPlot(plot, key, elapsed, false);
        }
      }
    } else {
      this.rainTimer = 0;
    }

    for (const [key, plot] of this.plots.entries()) {
      const vis = this.visuals.get(key);
      const isWatered = plot.wateredUntil > 0 && elapsed <= plot.wateredUntil;

      if (vis && vis.isWateredVis !== isWatered) {
        this.setSoilWateredVisual(vis, isWatered);
      }

      if (plot.cropId !== null && plot.stage < MATURE_STAGE && isWatered) {
        const cropCfg = this.config.crops[plot.cropId];
        const biome = chunks.getBiomeAt(plot.wx + 0.5, plot.wz + 0.5);
        const speedMult = biome === cropCfg.preferredBiome ? cropCfg.biomeSpeedMult : 1.0;

        plot.growthTimer += dt * speedMult;
        let stageChanged = false;
        while (plot.growthTimer >= cropCfg.stageSeconds && plot.stage < MATURE_STAGE) {
          plot.growthTimer -= cropCfg.stageSeconds;
          plot.stage += 1;
          stageChanged = true;
        }
        if (plot.stage >= MATURE_STAGE) {
          plot.growthTimer = 0;
        }

        if (stageChanged && vis) {
          this.createOrUpdateCropMesh(vis, plot.cropId, plot.stage);
          if (plot.stage >= MATURE_STAGE) {
            this.particles.spawnBurst(
              plot.wx + 0.5,
              vis.elevation + 0.45,
              plot.wz + 0.5,
              8,
              cropCfg.accentColor,
              1.6,
              2.2,
              5.5,
              1.3
            );
          }
        }
      }

      if (vis?.cropMesh && plot.cropId !== null) {
        vis.cropMesh.rotation.z =
          plot.stage >= MATURE_STAGE
            ? Math.sin(elapsed * 2.2 + plot.wx * 0.7 + plot.wz * 0.5) * 0.08
            : 0;
      }
    }
  }

  private applyWaterToPlot(
    plot: FarmPlotState,
    key: string,
    elapsed: number,
    spawnSplash: boolean
  ): void {
    const wasDry = plot.wateredUntil <= elapsed;
    plot.wateredUntil = elapsed + this.config.waterDurationSec;

    const vis = this.visuals.get(key);
    if (vis && !vis.isWateredVis) {
      this.setSoilWateredVisual(vis, true);
    }

    if (spawnSplash || wasDry) {
      this.events.emit('farm:watered', { wx: plot.wx, wz: plot.wz });
    }
    if (spawnSplash && vis) {
      this.particles.spawnBurst(
        plot.wx + 0.5,
        vis.elevation + 0.12,
        plot.wz + 0.5,
        8,
        '#66ccff',
        1.8,
        2.4,
        8.5,
        1.1
      );
    }
  }

  private setSoilWateredVisual(vis: PlotVisual, watered: boolean): void {
    vis.isWateredVis = watered;
    vis.soilMat.map = this.getSoilTexture(watered);
    vis.soilMat.roughness = watered ? 0.45 : 0.92;
    vis.soilMat.needsUpdate = true;
  }

  private createOrUpdateCropMesh(vis: PlotVisual, cropId: CropId, stage: number): void {
    const tex = this.getCropTexture(cropId, stage);
    if (!vis.cropMesh || !vis.cropMat) {
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        alphaTest: 0.35,
        side: THREE.DoubleSide,
        roughness: 0.75,
        metalness: 0.02,
      });
      const mesh = new THREE.Mesh(this.cropGeo, mat);
      mesh.rotation.x = -0.22;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      vis.group.add(mesh);
      vis.cropMesh = mesh;
      vis.cropMat = mat;
    } else {
      vis.cropMat.map = tex;
      vis.cropMat.needsUpdate = true;
    }
  }

  private clearCropMesh(vis: PlotVisual): void {
    if (vis.cropMesh) {
      vis.group.remove(vis.cropMesh);
      vis.cropMesh = null;
    }
    if (vis.cropMat) {
      vis.cropMat.dispose();
      vis.cropMat = null;
    }
  }

  private harvestSinglePlot(
    plot: FarmPlotState,
    chunks: ChunkManager,
    tool: ProceduralItem | null,
    elapsed: number,
    inventory: Inventory,
    worldItems: WorldItemManager,
    allowAdjacentMulti: boolean
  ): boolean {
    const cropId = plot.cropId;
    if (!cropId || plot.stage < MATURE_STAGE) return false;

    const cropCfg = this.config.crops[cropId];
    const enchants = tool?.enchantments ?? [];
    const hasMultiHarvest = enchants.includes('multi_harvest');
    const hasAutoReplant = enchants.includes('auto_replant');

    const centerX = plot.wx + 0.5;
    const centerZ = plot.wz + 0.5;
    const tile = chunks.getTileAt(plot.wx, plot.wz);
    const luckBonus = inventory.getLuckBonus();
    const yieldCount = cropCfg.baseYield + (hasMultiHarvest ? 1 : 0);

    let hasDewy = cropCfg.defaultTags.includes('Dewy');
    for (let i = 0; i < yieldCount; i++) {
      const harvestedItem = this.itemGen.createHarvestedCrop(cropId, tile.biome, luckBonus);
      if (harvestedItem.tags.includes('Dewy')) hasDewy = true;
      this.spawnPopItem(worldItems, harvestedItem, centerX, tile.elevation, centerZ);
    }

    // Drop 1-2 seeds on chance so players never run out of seeds
    const bonusSeedCount = 1 + (Math.random() < this.config.dewyAdjacentChance ? 1 : 0);
    const seedPacket = this.itemGen.createSeedPacket(cropId, bonusSeedCount);
    this.spawnPopItem(worldItems, seedPacket, centerX, tile.elevation, centerZ);

    // Dewy tag synergy: chance to water each adjacent tilled plot
    if (hasDewy) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const adjKey = FarmingSystem.plotKey(plot.wx + dx, plot.wz + dz);
          const adjPlot = this.plots.get(adjKey);
          if (adjPlot && Math.random() < this.config.dewyAdjacentChance) {
            this.applyWaterToPlot(adjPlot, adjKey, elapsed, true);
          }
        }
      }
    }

    const key = FarmingSystem.plotKey(plot.wx, plot.wz);
    const vis = this.visuals.get(key);
    if (hasAutoReplant) {
      plot.stage = 0;
      plot.growthTimer = 0;
      if (vis) this.createOrUpdateCropMesh(vis, cropId, 0);
    } else {
      plot.cropId = null;
      plot.stage = 0;
      plot.growthTimer = 0;
      if (vis) this.clearCropMesh(vis);
    }

    if (vis) {
      this.particles.spawnBurst(
        centerX,
        vis.elevation + 0.35,
        centerZ,
        14,
        cropCfg.primaryColor,
        2.6,
        3.0,
        7.5,
        1.25
      );
    }

    this.events.emit('farm:harvested', {
      wx: plot.wx,
      wz: plot.wz,
      cropId,
      count: yieldCount,
      replanted: hasAutoReplant,
    });

    if (allowAdjacentMulti && hasMultiHarvest) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const adjPlot = this.plots.get(FarmingSystem.plotKey(plot.wx + dx, plot.wz + dz));
          if (adjPlot && adjPlot.cropId !== null && adjPlot.stage >= MATURE_STAGE) {
            this.harvestSinglePlot(adjPlot, chunks, tool, elapsed, inventory, worldItems, false);
          }
        }
      }
    }

    return true;
  }

  private spawnPopItem(
    worldItems: WorldItemManager,
    item: ProceduralItem,
    x: number,
    y: number,
    z: number
  ): void {
    const angle = Math.random() * Math.PI * 2;
    const hSpeed = 1.1 + Math.random() * 1.3;
    const vy = 3.2 + Math.random() * 1.2;
    worldItems.spawnWorldItem(
      item,
      x,
      y,
      z,
      Math.cos(angle) * hSpeed,
      vy,
      Math.sin(angle) * hSpeed,
      0.28
    );
  }
}
