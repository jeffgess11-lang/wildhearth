import * as THREE from 'three';
import { CHUNK_SIZE, WATER_LEVEL, type ChunkData, type PropData, type PropKind, type TileKind } from '../core/types';
import { PixelArtAtlas } from './PixelArtAtlas';
import { WaterShaderController } from './WaterShader';

interface PropSpec {
  w: number;
  h: number;
  sway: number;
  castShadow: boolean;
  contactRadius: number;
  flat?: boolean;
  emissiveIntensity?: number;
}

const PROP_SPECS: Record<PropKind, PropSpec> = {
  oak_tree: { w: 2.8, h: 3.3, sway: 0.04, castShadow: true, contactRadius: 1.05 },
  pine_tree: { w: 2.4, h: 3.7, sway: 0.035, castShadow: true, contactRadius: 0.95, emissiveIntensity: 0.25 },
  glow_mushroom: { w: 0.95, h: 0.95, sway: 0.02, castShadow: false, contactRadius: 0.35, emissiveIntensity: 1.35 },
  wild_wheat: { w: 1.0, h: 1.0, sway: 0.12, castShadow: false, contactRadius: 0 },
  flower_cluster: { w: 0.9, h: 0.78, sway: 0.08, castShadow: false, contactRadius: 0 },
  boulder: { w: 1.15, h: 0.95, sway: 0, castShadow: true, contactRadius: 0.55 },
  reed: { w: 0.95, h: 1.15, sway: 0.1, castShadow: false, contactRadius: 0 },
  lilypad: { w: 0.85, h: 0.85, sway: 0.02, castShadow: false, contactRadius: 0, flat: true },
  waystone: { w: 1.5, h: 2.4, sway: 0, castShadow: true, contactRadius: 0.75, emissiveIntensity: 1.45 },
  campfire: { w: 1.25, h: 1.25, sway: 0, castShadow: false, contactRadius: 0.65, emissiveIntensity: 1.6 },
  ruin_pillar: { w: 1.35, h: 2.1, sway: 0, castShadow: true, contactRadius: 0.65, emissiveIntensity: 1.15 },
  dock_post: { w: 0.45, h: 0.95, sway: 0, castShadow: true, contactRadius: 0.25 },
  enchanting_table: { w: 1.55, h: 1.85, sway: 0, castShadow: true, contactRadius: 0.72, emissiveIntensity: 1.5 },
  cauldron: { w: 1.25, h: 1.35, sway: 0, castShadow: true, contactRadius: 0.62, emissiveIntensity: 1.45 },
  cactus: { w: 1.25, h: 1.95, sway: 0.015, castShadow: true, contactRadius: 0.5 },
  alpine_pine: { w: 2.5, h: 3.7, sway: 0.03, castShadow: true, contactRadius: 0.95 },
  crystal_ore: { w: 1.3, h: 1.5, sway: 0, castShadow: true, contactRadius: 0.55, emissiveIntensity: 1.5 },
  swamp_willow: { w: 3.0, h: 3.4, sway: 0.05, castShadow: true, contactRadius: 1.05, emissiveIntensity: 0.4 },
  astral_shard: { w: 1.4, h: 2.5, sway: 0.03, castShadow: true, contactRadius: 0.65, emissiveIntensity: 1.75 },
};

const TILE_COLORS: Record<TileKind, string> = {
  deep_water: '#2b4f59',
  shallow_water: '#5b8275',
  sand: '#e3c78a',
  grass: '#78b856',
  meadow_flower: '#86c45a',
  path: '#b8a58c',
  moss: '#2c6b63',
  stone: '#7b8494',
  dock: '#9e6c41',
  snow: '#dcecf5',
  marsh: '#2f6152',
  astral_soil: '#4c3b73',
  hot_spring: '#6be5e8',
};

export interface BuiltChunkVisual {
  key: string;
  group: THREE.Group;
  swaySprites: { mesh: THREE.Mesh; baseRotZ: number; phase: number; amp: number }[];
  campfires: THREE.Mesh[];
  dispose: () => void;
}

/**
 * Builds HD-2D 3D terrain chunks with:
 * - Displaced PBR terrain mesh (albedo noise + normal map + roughness map + baked vertex AO!)
 * - Shared shader water plane with per-vertex shoreline depth
 * - Billboarded crisp pixel-art sprites with grounding contact shadows & real shadow casting
 */
export class ChunkMeshBuilder {
  private readonly atlas: PixelArtAtlas;
  private readonly waterCtrl: WaterShaderController;
  private readonly terrainMaterial: THREE.MeshStandardMaterial;
  private readonly contactShadowMat: THREE.MeshBasicMaterial;
  private readonly sharedQuadGeo: THREE.PlaneGeometry;
  private readonly sharedFlatGeo: THREE.PlaneGeometry;
  private readonly propMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
  private readonly PROP_SPECS_READY = true;

  constructor(atlas: PixelArtAtlas, waterCtrl: WaterShaderController) {
    this.atlas = atlas;
    this.waterCtrl = waterCtrl;

    this.terrainMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: atlas.terrainAlbedo,
      normalMap: atlas.terrainNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: atlas.terrainRoughness,
      roughness: 0.88,
      metalness: 0.03,
    });

    this.contactShadowMat = new THREE.MeshBasicMaterial({
      map: atlas.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });

    // Anchor bottom-center of every upright sprite at y = 0 for effortless ground placement
    this.sharedQuadGeo = new THREE.PlaneGeometry(1, 1);
    this.sharedQuadGeo.translate(0, 0.5, 0);

    this.sharedFlatGeo = new THREE.PlaneGeometry(1, 1);
    this.sharedFlatGeo.rotateX(-Math.PI / 2);
  }

  /** Adjust terrain wetness roughness slightly when raining */
  setRainWetness(rainIntensity: number): void {
    this.terrainMaterial.roughness = 0.88 - rainIntensity * 0.36;
  }

  build(chunk: ChunkData, sampleTileAt: (wx: number, wz: number) => { elevation: number; kind: TileKind; biome: string; waterDepth: number }): BuiltChunkVisual {
    const group = new THREE.Group();
    const disposables: THREE.BufferGeometry[] = [];
    const swaySprites: BuiltChunkVisual['swaySprites'] = [];
    const campfires: THREE.Mesh[] = [];

    const baseX = chunk.cx * CHUNK_SIZE;
    const baseZ = chunk.cz * CHUNK_SIZE;

    // 1. Displaced 16x16 vertex-colored terrain grid with baked AO
    const segs = CHUNK_SIZE;
    const vertsPerSide = segs + 1;
    const positions = new Float32Array(vertsPerSide * vertsPerSide * 3);
    const colors = new Float32Array(vertsPerSide * vertsPerSide * 3);
    const uvs = new Float32Array(vertsPerSide * vertsPerSide * 2);
    const indices: number[] = [];
    const tmpCol = new THREE.Color();

    for (let gz = 0; gz < vertsPerSide; gz++) {
      for (let gx = 0; gx < vertsPerSide; gx++) {
        const wx = baseX + gx;
        const wz = baseZ + gz;
        const t = sampleTileAt(wx, wz);
        const tL = sampleTileAt(wx - 1, wz);
        const tR = sampleTileAt(wx + 1, wz);
        const tU = sampleTileAt(wx, wz - 1);
        const tD = sampleTileAt(wx, wz + 1);

        const idx = gz * vertsPerSide + gx;
        positions[idx * 3] = wx;
        positions[idx * 3 + 1] = t.elevation;
        positions[idx * 3 + 2] = wz;
        uvs[idx * 2] = gx / 4;
        uvs[idx * 2 + 1] = gz / 4;

        tmpCol.set(TILE_COLORS[t.kind] ?? '#78b856');
        if (t.biome === 'amber_dunes' && t.kind === 'sand') tmpCol.set('#ecc279');
        if (t.biome === 'mistwood' && t.kind === 'sand') tmpCol.set('#8ca398');
        if (t.biome === 'astral_hollow' && t.kind === 'stone') tmpCol.set('#64538f');

        // Subtle plank stripe variation on wooden dock
        if (t.kind === 'dock') {
          const plank = (gx + gz) % 2 === 0 ? 1.05 : 0.9;
          tmpCol.multiplyScalar(plank);
        }

        // Stage 2: Baked Vertex Ambient Occlusion on concave slopes & water beds
        const neighborAvg = (tL.elevation + tR.elevation + tU.elevation + tD.elevation) * 0.25;
        const concavity = Math.max(0, neighborAvg - t.elevation);
        const waterShade = t.waterDepth > 0 ? Math.min(0.32, t.waterDepth * 0.28) : 0;
        const ao = Math.max(0.55, 1.0 - concavity * 0.65 - waterShade);
        tmpCol.multiplyScalar(ao);

        colors[idx * 3] = tmpCol.r;
        colors[idx * 3 + 1] = tmpCol.g;
        colors[idx * 3 + 2] = tmpCol.b;
      }
    }

    for (let gz = 0; gz < segs; gz++) {
      for (let gx = 0; gx < segs; gx++) {
        const a = gz * vertsPerSide + gx;
        const b = a + 1;
        const c = (gz + 1) * vertsPerSide + gx;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const terrainGeo = new THREE.BufferGeometry();
    terrainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    terrainGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    terrainGeo.setIndex(indices);
    terrainGeo.computeVertexNormals();
    disposables.push(terrainGeo);

    const terrainMesh = new THREE.Mesh(terrainGeo, this.terrainMaterial);
    terrainMesh.receiveShadow = true;
    terrainMesh.castShadow = false;
    group.add(terrainMesh);

    // 2. Water Plane (only built if this chunk contains water)
    if (chunk.hasWater) {
      const wPos = new Float32Array(vertsPerSide * vertsPerSide * 3);
      const wDepth = new Float32Array(vertsPerSide * vertsPerSide);
      for (let gz = 0; gz < vertsPerSide; gz++) {
        for (let gx = 0; gx < vertsPerSide; gx++) {
          const wx = baseX + gx;
          const wz = baseZ + gz;
          const t = sampleTileAt(wx, wz);
          const idx = gz * vertsPerSide + gx;
          wPos[idx * 3] = wx;
          wPos[idx * 3 + 1] = WATER_LEVEL;
          wPos[idx * 3 + 2] = wz;
          wDepth[idx] = Math.max(0, WATER_LEVEL - t.elevation);
        }
      }
      const waterGeo = new THREE.BufferGeometry();
      waterGeo.setAttribute('position', new THREE.BufferAttribute(wPos, 3));
      waterGeo.setAttribute('aDepth', new THREE.BufferAttribute(wDepth, 1));
      waterGeo.setIndex(indices);
      disposables.push(waterGeo);

      const waterMesh = new THREE.Mesh(waterGeo, this.waterCtrl.material);
      waterMesh.renderOrder = 2;
      group.add(waterMesh);
    }

    // 3. HD-2D Billboard Props & Contact Shadows
    for (const prop of chunk.props) {
      this.addPropToGroup(group, prop, swaySprites, campfires);
    }

    return {
      key: chunk.key,
      group,
      swaySprites,
      campfires,
      dispose: () => {
        for (const g of disposables) g.dispose();
      },
    };
  }

  private getPropMaterial(prop: PropData, spec: PropSpec): THREE.MeshStandardMaterial {
    if (prop.kind === 'campfire') {
      // Campfire uses its own material instance so frame swapping animates smoothly
      const mat = new THREE.MeshStandardMaterial({
        map: this.atlas.campfireFrames[0],
        alphaTest: 0.45,
        side: THREE.DoubleSide,
        roughness: 0.85,
        emissive: new THREE.Color('#ff8c3a'),
        emissiveMap: this.atlas.campfireFrames[0],
        emissiveIntensity: spec.emissiveIntensity ?? 1.4,
      });
      return mat;
    }

    const key = `${prop.kind}_${prop.variant % 3}_${prop.emissiveColor ?? ''}`;
    let mat = this.propMaterialCache.get(key);
    if (!mat) {
      const tex = this.atlas.getPropTexture(prop.kind, prop.variant);
      mat = new THREE.MeshStandardMaterial({
        map: tex,
        alphaTest: 0.45,
        side: THREE.DoubleSide,
        roughness: 0.85,
        metalness: 0.02,
      });
      if (prop.emissiveColor && spec.emissiveIntensity) {
        mat.emissive = new THREE.Color(prop.emissiveColor);
        mat.emissiveMap = tex;
        mat.emissiveIntensity = spec.emissiveIntensity;
      }
      this.propMaterialCache.set(key, mat);
    }
    return mat;
  }

  private addPropToGroup(
    group: THREE.Group,
    prop: PropData,
    swaySprites: BuiltChunkVisual['swaySprites'],
    campfires: THREE.Mesh[]
  ): void {
    const spec = PROP_SPECS[prop.kind];
    const mat = this.getPropMaterial(prop, spec);
    const mesh = new THREE.Mesh(spec.flat ? this.sharedFlatGeo : this.sharedQuadGeo, mat);

    const w = spec.w * prop.scale;
    const h = spec.h * prop.scale;
    mesh.scale.set(w, spec.flat ? 1 : h, spec.flat ? h : 1);
    mesh.position.set(prop.x, prop.y - 0.02, prop.z);

    // Classic HD-2D subtle tilt toward the orthographic camera so tall sprites read cleanly
    if (!spec.flat) {
      mesh.rotation.x = -0.22;
    }
    mesh.castShadow = spec.castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);

    if (prop.kind === 'campfire') {
      campfires.push(mesh);
    }

    if (spec.sway > 0) {
      swaySprites.push({
        mesh,
        baseRotZ: 0,
        phase: prop.x * 0.7 + prop.z * 0.5,
        amp: spec.sway,
      });
    }

    // Stage 2: Grounding Contact Shadow beneath solid props so nothing floats
    if (spec.contactRadius > 0) {
      const sh = new THREE.Mesh(this.sharedFlatGeo, this.contactShadowMat);
      const r = spec.contactRadius * prop.scale * 2;
      sh.scale.set(r, 1, r * 0.78);
      sh.position.set(prop.x, prop.y + 0.03, prop.z + 0.05);
      sh.renderOrder = 1;
      group.add(sh);
    }
  }
}
