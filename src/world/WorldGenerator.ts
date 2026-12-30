import { Noise2D, SeededRNG, clamp01, hash2D, smoothstep } from '../core/rng';
import {
  CHUNK_SIZE,
  WATER_LEVEL,
  type BiomeId,
  type ChunkData,
  type ChunkTile,
  type PropData,
  type TileKind,
} from '../core/types';

/**
 * Seeded procedural open-world generator for Wildhearth — All 6 Biomes!
 * 1. Sunmeadow (golden starter plains, wild wheat, oaks, fishing dock)
 * 2. Mistwood (ancient glowing pines, mushrooms, ruins)
 * 3. Amber Dunes (warm golden sand, emerald oasis ponds, cacti, glass relics)
 * 4. Frostpeak (alpine snow pines, steaming hot springs, crystal ore, ice fishing)
 * 5. Bogwhisper (bioluminescent swamp willows, lilypads, rare reagents)
 * 6. Astral Hollow (high ley-line violet sanctuary, floating shards, mutated crops)
 */
export class WorldGenerator {
  readonly seed: number;
  private readonly elevNoise: Noise2D;
  private readonly moistNoise: Noise2D;
  private readonly tempNoise: Noise2D;
  private readonly riverNoise: Noise2D;
  private readonly leyNoise: Noise2D;
  private readonly detailNoise: Noise2D;

  constructor(seed = 42077) {
    this.seed = seed;
    this.elevNoise = new Noise2D(seed + 101);
    this.moistNoise = new Noise2D(seed + 202);
    this.tempNoise = new Noise2D(seed + 257);
    this.riverNoise = new Noise2D(seed + 303);
    this.leyNoise = new Noise2D(seed + 404);
    this.detailNoise = new Noise2D(seed + 505);
  }

  sampleTile(wx: number, wz: number): ChunkTile {
    const distFromOrigin = Math.hypot(wx, wz);

    // Layered climate + ley-line noise for all 6 biomes
    const moistRaw = this.moistNoise.fbm(wx * 0.014 + 12.4, wz * 0.014 - 7.1, 4);
    const tempRaw = this.tempNoise.fbm(wx * 0.013 - 19.2, wz * 0.013 + 15.6, 4);
    const leyRaw = this.leyNoise.fbm(wx * 0.022 - 4.2, wz * 0.022 + 9.8, 3);

    // Gentle directional anchors so each Waystone region cleanly represents its signature biome
    const spawnBias = smoothstep(22, 8, distFromOrigin);
    let biome: BiomeId;
    const leyDensity = clamp01(leyRaw + (Math.hypot(wx + 48, wz + 48) < 22 ? 0.55 : 0));

    if (spawnBias > 0.45) {
      biome = 'sunmeadow';
    } else if (Math.hypot(wx + 48, wz + 48) < 20 || leyDensity > 0.78) {
      biome = 'astral_hollow';
    } else if (Math.hypot(wx - 36, wz - 24) < 18) {
      biome = 'amber_dunes';
    } else if (Math.hypot(wx + 28, wz - 34) < 18) {
      biome = 'frostpeak';
    } else if (Math.hypot(wx - 30, wz + 30) < 18) {
      biome = 'bogwhisper';
    } else if (Math.hypot(wx + 22, wz + 22) < 18) {
      biome = 'mistwood';
    } else if (tempRaw > 0.63 && moistRaw < 0.46) {
      biome = 'amber_dunes';
    } else if (tempRaw < 0.37) {
      biome = 'frostpeak';
    } else if (moistRaw > 0.66 && tempRaw > 0.48) {
      biome = 'bogwhisper';
    } else if (moistRaw > 0.52) {
      biome = 'mistwood';
    } else {
      biome = 'sunmeadow';
    }

    const moisture = clamp01(moistRaw);

    // Base rolling terrain elevation
    let elev = this.elevNoise.fbm(wx * 0.024, wz * 0.024, 4) * 1.45 - 0.18;
    if (biome === 'frostpeak') elev += 0.25;
    if (biome === 'bogwhisper') elev -= 0.16;

    // Winding rivers carved via inverted ridge noise
    const riverWarpX = this.detailNoise.noise(wx * 0.02, wz * 0.02) * 8.0;
    const riverWarpZ = this.detailNoise.noise(wx * 0.02 + 31, wz * 0.02 - 19) * 8.0;
    const riverBand = Math.abs(
      this.riverNoise.noise((wx + riverWarpX) * 0.022, (wz + riverWarpZ) * 0.022)
    );
    if (riverBand < 0.115) {
      const carve = smoothstep(0.115, 0.0, riverBand);
      elev -= carve * 1.25;
    }

    // Keep starter clearing & all 6 biome waystone plazas gently flattened & walkable
    if (distFromOrigin < 11) {
      const t = smoothstep(11, 3.5, distFromOrigin);
      elev = elev * (1 - t) + 0.42 * t;
    }
    const waystoneAnchors: [number, number][] = [
      [-22, -22],
      [36, 24],
      [-28, 34],
      [30, -30],
      [-48, -48],
    ];
    for (const [ax, az] of waystoneAnchors) {
      const d = Math.hypot(wx - ax, wz - az);
      if (d < 7) {
        const t = smoothstep(7, 2.5, d);
        elev = elev * (1 - t) + 0.42 * t;
      }
    }

    // Scenic starter fishing pond at (10.5, 7.0) + Amber Dunes oasis + Frostpeak hot spring
    const pondDist = Math.hypot((wx - 10.5) * 0.82, (wz - 7.0) * 1.05);
    if (pondDist < 7.2) {
      elev -= smoothstep(7.2, 2.2, pondDist) * 1.45;
    }
    const oasisDist = Math.hypot(wx - 42, wz - 27);
    if (oasisDist < 5.8) {
      elev -= smoothstep(5.8, 1.8, oasisDist) * 1.35;
    }

    const micro = this.detailNoise.noise(wx * 0.14, wz * 0.14) * 0.08;
    elev += micro;

    // Cozy cobblestone path & wooden dock at starter homestead
    const isStarterDock = wx >= 4 && wx <= 7 && wz >= 5 && wz <= 6;
    const distToPath = Math.abs(wz - 0.85 * wx) / 1.31;
    const isStarterPath = wx >= -1 && wx <= 5 && wz >= -1 && wz <= 6 && distToPath < 1.05;

    // Frostpeak steaming hot spring pool at (-23, 36)
    const isHotSpring = biome === 'frostpeak' && Math.hypot(wx + 23, wz - 36) < 3.6;

    let kind: TileKind;
    let waterDepth = 0;

    if (isStarterDock) {
      kind = 'dock';
      waterDepth = Math.max(0, WATER_LEVEL - elev);
      elev = Math.max(elev, 0.24);
    } else if (isHotSpring) {
      kind = 'hot_spring';
      elev = Math.min(elev, -0.08);
      waterDepth = Math.max(0.1, WATER_LEVEL - elev);
    } else if (elev < WATER_LEVEL - 0.22) {
      kind = 'deep_water';
      waterDepth = WATER_LEVEL - elev;
    } else if (elev < WATER_LEVEL) {
      kind = 'shallow_water';
      waterDepth = WATER_LEVEL - elev;
    } else if (isStarterPath && elev >= WATER_LEVEL) {
      kind = 'path';
    } else if (biome === 'amber_dunes') {
      kind = elev > 1.05 ? 'stone' : 'sand';
    } else if (biome === 'frostpeak') {
      kind = elev > 1.25 ? 'stone' : 'snow';
    } else if (biome === 'bogwhisper') {
      kind = elev < 0.12 ? 'sand' : 'marsh';
    } else if (biome === 'astral_hollow') {
      kind = elev > 1.0 ? 'stone' : 'astral_soil';
    } else if (elev < 0.14) {
      kind = 'sand';
    } else if (biome === 'mistwood') {
      kind = elev > 0.92 ? 'stone' : 'moss';
    } else {
      const flowerVal = hash2D(wx, wz, this.seed + 777);
      if (elev > 0.98) kind = 'stone';
      else if (flowerVal > 0.86) kind = 'meadow_flower';
      else kind = 'grass';
    }

    return {
      kind,
      biome,
      elevation: elev,
      waterDepth,
      moisture,
      leyDensity,
    };
  }

  generateChunk(cx: number, cz: number): ChunkData {
    const size = CHUNK_SIZE;
    const tiles: ChunkTile[] = new Array(size * size);
    const props: PropData[] = [];
    const biomeCounts = new Map<BiomeId, number>();
    let hasWater = false;

    const baseX = cx * size;
    const baseZ = cz * size;
    const chunkRng = new SeededRNG(this.seed ^ ((cx * 73856093) ^ (cz * 19349663)));

    for (let lz = 0; lz < size; lz++) {
      for (let lx = 0; lx < size; lx++) {
        const wx = baseX + lx;
        const wz = baseZ + lz;
        const tile = this.sampleTile(wx, wz);
        tiles[lz * size + lx] = tile;
        biomeCounts.set(tile.biome, (biomeCounts.get(tile.biome) ?? 0) + 1);
        if (tile.waterDepth > 0) hasWater = true;
      }
    }

    let dominantBiome: BiomeId = 'sunmeadow';
    let bestCount = -1;
    for (const [b, c] of biomeCounts.entries()) {
      if (c > bestCount) {
        bestCount = c;
        dominantBiome = b;
      }
    }

    let poiKind: ChunkData['poiKind'];

    // Starter homestead POIs: campfire, bubbling Hearth Cauldron, Waystone, Arcane Enchanting Table
    if (cx === 0 && cz === 0) {
      poiKind = 'campsite';
      const campTile = this.sampleTile(2, -1);
      props.push({
        id: 'poi_campfire_0_0',
        kind: 'campfire',
        x: 2.0,
        y: Math.max(0.28, campTile.elevation),
        z: -0.6,
        scale: 1.25,
        variant: 0,
        solid: true,
        radius: 0.55,
        emissiveColor: '#ff8a3d',
      });
      const cauldTile = this.sampleTile(1, -1);
      props.push({
        id: 'poi_cauldron_0_0',
        kind: 'cauldron',
        x: 0.6,
        y: Math.max(0.28, cauldTile.elevation),
        z: -1.3,
        scale: 1.2,
        variant: 0,
        solid: true,
        radius: 0.55,
        emissiveColor: '#66f5b0',
      });
      const wsTile = this.sampleTile(4, 1);
      props.push({
        id: 'poi_waystone_0_0',
        kind: 'waystone',
        x: 4.5,
        y: Math.max(0.28, wsTile.elevation),
        z: 0.6,
        scale: 1.35,
        variant: 0,
        solid: true,
        radius: 0.65,
        emissiveColor: '#56e3ff',
      });
    }
    if (cx === -1 && cz === -1) {
      const etTile = this.sampleTile(-2, -2);
      props.push({
        id: 'poi_enchanting_table_home',
        kind: 'enchanting_table',
        x: -1.8,
        y: Math.max(0.28, etTile.elevation),
        z: -1.4,
        scale: 1.25,
        variant: 0,
        solid: true,
        radius: 0.65,
        emissiveColor: '#9c6eff',
      });
    }

    // Place signature Waystones at the 5 outer biome plazas
    const biomeWaystones: [number, number, string][] = [
      [-22, -22, '#62ebd6'],
      [36, 24, '#ffad52'],
      [-28, 34, '#8ee6ff'],
      [30, -30, '#7cf29c'],
      [-48, -48, '#c88aff'],
    ];
    for (const [wx, wz, col] of biomeWaystones) {
      if (wx >= baseX && wx < baseX + size && wz >= baseZ && wz < baseZ + size) {
        const t = this.sampleTile(wx, wz);
        poiKind = 'waystone';
        props.push({
          id: `poi_biome_ws_${wx}_${wz}`,
          kind: 'waystone',
          x: wx,
          y: Math.max(0.28, t.elevation),
          z: wz,
          scale: 1.4,
          variant: 0,
          solid: true,
          radius: 0.65,
          emissiveColor: col,
        });
      }
    }

    if (!poiKind && chunkRng.chance(0.14)) {
      const px = Math.floor(size / 2);
      const pz = Math.floor(size / 2);
      const t = tiles[pz * size + px];
      if (t.waterDepth === 0 && t.kind !== 'dock') {
        poiKind = 'shrine';
        props.push({
          id: `poi_${cx}_${cz}`,
          kind: dominantBiome === 'astral_hollow' ? 'astral_shard' : 'ruin_pillar',
          x: baseX + px + 0.5,
          y: t.elevation,
          z: baseZ + pz + 0.5,
          scale: 1.35,
          variant: chunkRng.int(0, 2),
          solid: true,
          radius: 0.65,
          emissiveColor: dominantBiome === 'astral_hollow' ? '#d18aff' : '#56e3ff',
        });
      }
    }

    // Populate organic 6-biome flora & props
    for (let lz = 0; lz < size; lz++) {
      for (let lx = 0; lx < size; lx++) {
        const wx = baseX + lx;
        const wz = baseZ + lz;
        const tile = tiles[lz * size + lx];

        if (Math.hypot(wx, wz) < 3.6) continue;
        if (tile.kind === 'path' || tile.kind === 'dock' || tile.kind === 'hot_spring') continue;
        if (cx === 0 && cz === 0 && Math.hypot(wx - 4.5, wz - 0.6) < 2.2) continue;
        if (cx === 0 && cz === 0 && Math.hypot(wx - 2.0, wz + 0.6) < 2.2) continue;
        if (cx === 0 && cz === 0 && Math.hypot(wx - 0.6, wz + 1.3) < 2.0) continue;

        const r = hash2D(wx, wz, this.seed + 999);
        const jx = (hash2D(wx, wz, this.seed + 1111) - 0.5) * 0.55;
        const jz = (hash2D(wx, wz, this.seed + 1222) - 0.5) * 0.55;
        const px = wx + 0.5 + jx;
        const pz = wz + 0.5 + jz;

        if (tile.kind === 'shallow_water') {
          if (r > 0.9) {
            props.push({
              id: `reed_${wx}_${wz}`,
              kind: 'reed',
              x: px,
              y: WATER_LEVEL,
              z: pz,
              scale: 0.85 + (r - 0.9) * 3.5,
              variant: Math.floor(r * 100) % 3,
              solid: false,
              radius: 0,
            });
          } else if (r < (tile.biome === 'bogwhisper' ? 0.16 : 0.08)) {
            props.push({
              id: `lily_${wx}_${wz}`,
              kind: 'lilypad',
              x: px,
              y: WATER_LEVEL + 0.02,
              z: pz,
              scale: 0.8 + r * 3,
              variant: Math.floor(r * 100) % 2,
              solid: false,
              radius: 0,
            });
          }
          continue;
        }
        if (tile.kind === 'deep_water') continue;

        switch (tile.biome) {
          case 'sunmeadow':
            if (r > 0.955 && tile.kind !== 'sand') {
              props.push({ id: `oak_${wx}_${wz}`, kind: 'oak_tree', x: px, y: tile.elevation, z: pz, scale: 1.05 + ((r - 0.955) / 0.045) * 0.45, variant: Math.floor(r * 1000) % 3, solid: true, radius: 0.45 });
            } else if (r > 0.82 && r <= 0.92 && tile.kind === 'grass') {
              props.push({ id: `wheat_${wx}_${wz}`, kind: 'wild_wheat', x: px, y: tile.elevation, z: pz, scale: 0.85 + (r - 0.82) * 3.0, variant: Math.floor(r * 1000) % 3, solid: false, radius: 0 });
            } else if (r > 0.72 && r <= 0.78 && tile.kind === 'meadow_flower') {
              props.push({ id: `flw_${wx}_${wz}`, kind: 'flower_cluster', x: px, y: tile.elevation, z: pz, scale: 0.85 + (r - 0.72) * 4, variant: Math.floor(r * 1000) % 3, solid: false, radius: 0 });
            } else if (r < 0.018 && tile.kind !== 'sand') {
              props.push({ id: `rock_${wx}_${wz}`, kind: 'boulder', x: px, y: tile.elevation, z: pz, scale: 0.75 + r * 20, variant: 0, solid: true, radius: 0.45 });
            }
            break;

          case 'mistwood':
            if (r > 0.925 && tile.kind !== 'sand') {
              props.push({ id: `pine_${wx}_${wz}`, kind: 'pine_tree', x: px, y: tile.elevation, z: pz, scale: 1.15 + ((r - 0.925) / 0.075) * 0.55, variant: Math.floor(r * 1000) % 3, solid: true, radius: 0.45 });
            } else if (r > 0.84 && r <= 0.905 && tile.kind !== 'sand') {
              props.push({ id: `mush_${wx}_${wz}`, kind: 'glow_mushroom', x: px, y: tile.elevation, z: pz, scale: 0.8 + (r - 0.84) * 5.0, variant: Math.floor(r * 1000) % 3, solid: false, radius: 0, emissiveColor: r > 0.875 ? '#5ef2d6' : '#b77bff' });
            } else if (r < 0.016) {
              props.push({ id: `ruin_${wx}_${wz}`, kind: r < 0.006 ? 'ruin_pillar' : 'boulder', x: px, y: tile.elevation, z: pz, scale: 0.85 + r * 20, variant: 1, solid: true, radius: 0.5, emissiveColor: r < 0.006 ? '#8b74ff' : undefined });
            }
            break;

          case 'amber_dunes':
            if (r > 0.945) {
              props.push({ id: `cactus_${wx}_${wz}`, kind: 'cactus', x: px, y: tile.elevation, z: pz, scale: 0.95 + (r - 0.945) * 8, variant: Math.floor(r * 1000) % 3, solid: true, radius: 0.4 });
            } else if (r < 0.022) {
              props.push({ id: `drock_${wx}_${wz}`, kind: 'boulder', x: px, y: tile.elevation, z: pz, scale: 0.8 + r * 18, variant: 0, solid: true, radius: 0.45 });
            }
            break;

          case 'frostpeak':
            if (r > 0.93) {
              props.push({ id: `apine_${wx}_${wz}`, kind: 'alpine_pine', x: px, y: tile.elevation, z: pz, scale: 1.1 + (r - 0.93) * 6, variant: Math.floor(r * 1000) % 3, solid: true, radius: 0.45 });
            } else if (r > 0.875 && r <= 0.905) {
              props.push({ id: `core_${wx}_${wz}`, kind: 'crystal_ore', x: px, y: tile.elevation, z: pz, scale: 0.95 + (r - 0.875) * 10, variant: Math.floor(r * 1000) % 3, solid: true, radius: 0.45, emissiveColor: '#7be8ff' });
            }
            break;

          case 'bogwhisper':
            if (r > 0.935) {
              props.push({ id: `willow_${wx}_${wz}`, kind: 'swamp_willow', x: px, y: tile.elevation, z: pz, scale: 1.15 + (r - 0.935) * 6, variant: Math.floor(r * 1000) % 3, solid: true, radius: 0.48, emissiveColor: '#66ffaa' });
            } else if (r > 0.84 && r <= 0.905) {
              props.push({ id: `bmush_${wx}_${wz}`, kind: 'glow_mushroom', x: px, y: tile.elevation, z: pz, scale: 0.85 + (r - 0.84) * 5, variant: 0, solid: false, radius: 0, emissiveColor: '#56ffab' });
            }
            break;

          case 'astral_hollow':
            if (r > 0.925) {
              props.push({ id: `ashard_${wx}_${wz}`, kind: 'astral_shard', x: px, y: tile.elevation, z: pz, scale: 1.05 + (r - 0.925) * 7, variant: Math.floor(r * 1000) % 3, solid: true, radius: 0.48, emissiveColor: '#c98aff' });
            } else if (r > 0.85 && r <= 0.895) {
              props.push({ id: `amush_${wx}_${wz}`, kind: 'glow_mushroom', x: px, y: tile.elevation, z: pz, scale: 0.9 + (r - 0.85) * 6, variant: 1, solid: false, radius: 0, emissiveColor: '#d48aff' });
            }
            break;
        }
      }
    }

    return {
      cx,
      cz,
      key: `${cx},${cz}`,
      size,
      tiles,
      props,
      dominantBiome,
      hasWater,
      poiKind,
    };
  }
}
