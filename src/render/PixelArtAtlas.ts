import * as THREE from 'three';
import { Noise2D } from '../core/rng';
import type { CropId, ItemIconShape, PropKind } from '../core/types';

export type PlayerDir = 'down' | 'up' | 'left' | 'right';

/**
 * Generates crisp nearest-neighbor pixel-art textures for HD-2D billboard sprites,
 * dynamic procedural item icons (shared by 3D drops & HTML UI), and Stage-1 PBR
 * terrain detail/normal/roughness maps so no surface looks flat or untextured.
 */
export class PixelArtAtlas {
  readonly terrainAlbedo: THREE.CanvasTexture;
  readonly terrainNormal: THREE.CanvasTexture;
  readonly terrainRoughness: THREE.CanvasTexture;
  readonly contactShadowTex: THREE.CanvasTexture;
  readonly propTextures = new Map<string, THREE.CanvasTexture>();
  readonly playerFrames = new Map<string, THREE.CanvasTexture>();
  readonly campfireFrames: THREE.CanvasTexture[] = [];
  readonly cropTextures = new Map<string, THREE.CanvasTexture>();
  readonly soilDryTex: THREE.CanvasTexture;
  readonly soilWetTex: THREE.CanvasTexture;
  private itemIconDataUrls = new Map<string, string>();
  private itemTextures = new Map<string, THREE.CanvasTexture>();

  constructor() {
    const pbr = this.buildTerrainPBRMaps();
    this.terrainAlbedo = pbr.albedo;
    this.terrainNormal = pbr.normal;
    this.terrainRoughness = pbr.roughness;
    this.contactShadowTex = this.buildContactShadowTexture();
    this.soilDryTex = this.buildSoilTexture(false);
    this.soilWetTex = this.buildSoilTexture(true);

    this.buildPropSprites();
    this.buildCropSprites();
    this.buildPlayerSprites();
  }

  getSoilTexture(watered: boolean): THREE.CanvasTexture {
    return watered ? this.soilWetTex : this.soilDryTex;
  }

  getCropTexture(cropId: CropId, stage: number): THREE.CanvasTexture {
    const clamped = Math.max(0, Math.min(3, Math.floor(stage)));
    return this.cropTextures.get(`${cropId}_${clamped}`) ?? this.cropTextures.get('sunwheat_0')!;
  }

  getPropTexture(kind: PropKind, variant = 0): THREE.CanvasTexture {
    if (kind === 'campfire') return this.campfireFrames[0];
    const key = `${kind}_${variant % 3}`;
    return this.propTextures.get(key) ?? this.propTextures.get(`${kind}_0`)!;
  }

  getPlayerTexture(dir: PlayerDir, frame: number): THREE.CanvasTexture {
    const key = `${dir}_${frame % 3}`;
    return this.playerFrames.get(key) ?? this.playerFrames.get('down_0')!;
  }

  getItemDataUrl(shape: ItemIconShape, primary: string, accent: string): string {
    const key = `${shape}|${primary}|${accent}`;
    let url = this.itemIconDataUrls.get(key);
    if (!url) {
      const canvas = this.drawItemCanvas(shape, primary, accent);
      url = canvas.toDataURL('image/png');
      this.itemIconDataUrls.set(key, url);
    }
    return url;
  }

  getItemTexture(shape: ItemIconShape, primary: string, accent: string): THREE.CanvasTexture {
    const key = `${shape}|${primary}|${accent}`;
    let tex = this.itemTextures.get(key);
    if (!tex) {
      const canvas = this.drawItemCanvas(shape, primary, accent);
      tex = this.makePixelTexture(canvas);
      this.itemTextures.set(key, tex);
    }
    return tex;
  }

  private makePixelTexture(canvas: HTMLCanvasElement, repeat = false): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    if (repeat) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
    }
    tex.needsUpdate = true;
    return tex;
  }

  private buildTerrainPBRMaps(): {
    albedo: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
  } {
    const size = 128;
    const n1 = new Noise2D(1337);
    const n2 = new Noise2D(7331);
    const heights = new Float32Array(size * size);

    const albedoCanvas = document.createElement('canvas');
    albedoCanvas.width = size;
    albedoCanvas.height = size;
    const aCtx = albedoCanvas.getContext('2d')!;
    const aImg = aCtx.createImageData(size, size);

    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = size;
    roughCanvas.height = size;
    const rCtx = roughCanvas.getContext('2d')!;
    const rImg = rCtx.createImageData(size, size);

    // Tileable periodic noise sampling via 2D torus trick
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        // Quantize slightly for subtle HD-2D pixel-grain feel
        const qx = Math.floor(x / 2) * 2;
        const qy = Math.floor(y / 2) * 2;
        const u = (qx / size) * Math.PI * 2;
        const v = (qy / size) * Math.PI * 2;
        const h1 = n1.fbm(Math.cos(u) * 1.4 + 3.1, Math.sin(u) * 1.4 + Math.cos(v) * 1.4, 3);
        const h2 = n2.fbm(Math.sin(v) * 2.8 + 7.2, Math.cos(u) * 2.8 + 1.9, 3);
        const grain = ((qx * 37 + qy * 17) & 7) / 7;
        const h = h1 * 0.55 + h2 * 0.35 + grain * 0.1;
        heights[y * size + x] = h;

        // Subtle brightness modulation multiplied onto vertex colors
        const lum = Math.round(218 + (h - 0.5) * 58);
        const idx = (y * size + x) * 4;
        aImg.data[idx] = Math.min(255, lum);
        aImg.data[idx + 1] = Math.min(255, lum + 2);
        aImg.data[idx + 2] = Math.min(255, lum - 3);
        aImg.data[idx + 3] = 255;

        // Roughness: organic matte grass/earth with tiny dew micro-glints
        const rough = Math.round(188 + (1 - h) * 56);
        rImg.data[idx] = rough;
        rImg.data[idx + 1] = rough;
        rImg.data[idx + 2] = rough;
        rImg.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);

    // Derive tangent-space Normal Map from heightfield
    const normCanvas = document.createElement('canvas');
    normCanvas.width = size;
    normCanvas.height = size;
    const nCtx = normCanvas.getContext('2d')!;
    const nImg = nCtx.createImageData(size, size);
    const strength = 2.6;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const ym = (y - 1 + size) % size;
        const yp = (y + 1) % size;
        const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
        const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
        const nz = 1.0;
        const invLen = 1 / Math.hypot(dx, dy, nz);
        const idx = (y * size + x) * 4;
        nImg.data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
        nImg.data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
        nImg.data[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
        nImg.data[idx + 3] = 255;
      }
    }
    nCtx.putImageData(nImg, 0, 0);

    const albedo = this.makePixelTexture(albedoCanvas, true);
    albedo.repeat.set(4, 4);

    const normal = new THREE.CanvasTexture(normCanvas);
    normal.wrapS = THREE.RepeatWrapping;
    normal.wrapT = THREE.RepeatWrapping;
    normal.repeat.set(4, 4);
    normal.needsUpdate = true;

    const roughness = new THREE.CanvasTexture(roughCanvas);
    roughness.wrapS = THREE.RepeatWrapping;
    roughness.wrapT = THREE.RepeatWrapping;
    roughness.repeat.set(4, 4);
    roughness.needsUpdate = true;

    return { albedo, normal, roughness };
  }

  private buildContactShadowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    g.addColorStop(0, 'rgba(12, 16, 26, 0.58)');
    g.addColorStop(0.55, 'rgba(12, 16, 26, 0.28)');
    g.addColorStop(1, 'rgba(12, 16, 26, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  private createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    return [c, ctx];
  }

  private px(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  private buildPropSprites(): void {
    // 1. Sunmeadow Oak Trees (3 cozy autumn/emerald variants)
    const oakPalettes = [
      { dark: '#275938', mid: '#3f8a4b', light: '#7ec850', hi: '#c9eb6c' },
      { dark: '#2d613b', mid: '#4e964b', light: '#93d152', hi: '#e6f279' },
      { dark: '#5e4326', mid: '#b56e2d', light: '#e8a23c', hi: '#ffd970' }, // warm golden oak
    ];
    oakPalettes.forEach((pal, v) => {
      const [c, ctx] = this.createCanvas(48, 56);
      // Trunk + roots
      this.px(ctx, 20, 34, 8, 20, '#4a2e1f');
      this.px(ctx, 22, 34, 4, 19, '#73482f');
      this.px(ctx, 23, 36, 2, 16, '#8f5d3c');
      this.px(ctx, 18, 51, 12, 4, '#4a2e1f');
      this.px(ctx, 19, 52, 4, 2, '#73482f');
      // Layered leafy puffs
      const puffs = [
        [24, 24, 17, 14, pal.dark],
        [15, 25, 11, 10, pal.dark],
        [33, 25, 11, 10, pal.dark],
        [24, 19, 15, 12, pal.mid],
        [15, 22, 9, 8, pal.mid],
        [33, 22, 9, 8, pal.mid],
        [23, 14, 12, 9, pal.light],
        [17, 19, 7, 6, pal.light],
        [30, 18, 7, 5, pal.light],
        [21, 11, 7, 4, pal.hi],
        [28, 13, 4, 3, pal.hi],
      ] as const;
      for (const [cx, cy, rx, ry, col] of puffs) {
        this.drawPixelEllipse(ctx, cx, cy, rx, ry, col);
      }
      // Subtle warm fruit dots on variant 1
      if (v === 1) {
        this.px(ctx, 16, 24, 2, 2, '#ff6854');
        this.px(ctx, 30, 22, 2, 2, '#ff6854');
        this.px(ctx, 24, 28, 2, 2, '#ff6854');
      }
      this.propTextures.set(`oak_tree_${v}`, this.makePixelTexture(c));
    });

    // 2. Mistwood Ancient Glowing Pines (3 variants)
    const pineGlows = ['#5ef2d6', '#b782ff', '#6cd8ff'];
    pineGlows.forEach((glow, v) => {
      const [c, ctx] = this.createCanvas(44, 64);
      // Tall gnarled trunk
      this.px(ctx, 19, 44, 6, 18, '#2b2538');
      this.px(ctx, 21, 44, 3, 17, '#433854');
      // Layered pine tiers
      const tiers = [
        { y: 44, w: 18, h: 12 },
        { y: 34, w: 15, h: 12 },
        { y: 24, w: 12, h: 12 },
        { y: 14, w: 8, h: 11 },
      ];
      for (const t of tiers) {
        for (let row = 0; row < t.h; row++) {
          const hw = Math.max(1, Math.round((row / t.h) * t.w));
          const col = row < 3 ? '#3b7375' : row < 7 ? '#244f59' : '#183440';
          this.px(ctx, 22 - hw, t.y - t.h + row, hw * 2, 1, col);
          if (row === 3 || row === 6) {
            this.px(ctx, 22 - Math.max(1, hw - 2), t.y - t.h + row, Math.max(1, hw - 1), 1, '#4c9691');
          }
        }
      }
      // Bioluminescent hanging moss & spore specks
      this.px(ctx, 13, 39, 2, 3, glow);
      this.px(ctx, 29, 36, 2, 3, glow);
      this.px(ctx, 17, 26, 2, 2, glow);
      this.px(ctx, 25, 21, 2, 2, glow);
      this.px(ctx, 21, 12, 2, 2, '#d6fff9');
      this.propTextures.set(`pine_tree_${v}`, this.makePixelTexture(c));
    });

    // 3. Glow Mushrooms
    const mushColors = [
      { cap: '#38e8cb', hi: '#c9fff6', stem: '#d7e6e4' },
      { cap: '#a970ff', hi: '#ebd6ff', stem: '#dfd8f0' },
      { cap: '#52c8ff', hi: '#d6f5ff', stem: '#d5e6f0' },
    ];
    mushColors.forEach((m, v) => {
      const [c, ctx] = this.createCanvas(24, 24);
      // Big mushroom
      this.px(ctx, 9, 13, 5, 9, '#9baab5');
      this.px(ctx, 10, 13, 3, 9, m.stem);
      this.drawPixelEllipse(ctx, 11.5, 11, 8, 5, m.cap);
      this.px(ctx, 8, 8, 3, 2, m.hi);
      this.px(ctx, 14, 9, 2, 2, m.hi);
      this.px(ctx, 11, 11, 2, 1, m.hi);
      // Little side mushroom
      this.px(ctx, 17, 17, 3, 5, m.stem);
      this.drawPixelEllipse(ctx, 18.5, 16, 4, 3, m.cap);
      this.px(ctx, 17, 15, 2, 1, m.hi);
      this.propTextures.set(`glow_mushroom_${v}`, this.makePixelTexture(c));
    });

    // 4. Wild Wheat (Sunmeadow)
    for (let v = 0; v < 3; v++) {
      const [c, ctx] = this.createCanvas(24, 24);
      const stalks = [6, 10, 14, 18];
      stalks.forEach((sx, i) => {
        const lean = ((i + v) % 3) - 1;
        this.px(ctx, sx, 12, 1, 11, '#7a8a35');
        this.px(ctx, sx + lean, 7, 2, 6, '#e6b23e');
        this.px(ctx, sx + lean, 5, 2, 3, '#ffe27a');
      });
      this.propTextures.set(`wild_wheat_${v}`, this.makePixelTexture(c));
    }

    // 5. Meadow Flower Clusters
    const flwSets = [
      ['#ff7979', '#ffe066', '#fff5d6'],
      ['#ff9ff3', '#70a1ff', '#fff5d6'],
      ['#ffbe76', '#ff6b6b', '#f9ca24'],
    ];
    flwSets.forEach((cols, v) => {
      const [c, ctx] = this.createCanvas(24, 20);
      const pts = [[6, 12], [11, 9], [16, 13], [9, 15], [14, 10]];
      pts.forEach(([fx, fy], i) => {
        this.px(ctx, fx, fy + 2, 1, 19 - fy, '#3f8a4b');
        this.px(ctx, fx - 1, fy, 3, 3, cols[i % cols.length]);
        this.px(ctx, fx, fy + 1, 1, 1, '#fff5a8');
      });
      this.propTextures.set(`flower_cluster_${v}`, this.makePixelTexture(c));
    });

    // 6. Boulders & Mossy Rocks
    for (let v = 0; v < 3; v++) {
      const [c, ctx] = this.createCanvas(28, 24);
      this.drawPixelEllipse(ctx, 14, 16, 11, 7, '#4c5461');
      this.drawPixelEllipse(ctx, 13, 14, 9, 6, '#758091');
      this.drawPixelEllipse(ctx, 11, 12, 5, 3, '#9da9ba');
      if (v > 0) {
        this.px(ctx, 9, 10, 8, 2, '#4d9658');
        this.px(ctx, 11, 9, 5, 1, '#79c973');
      }
      this.propTextures.set(`boulder_${v}`, this.makePixelTexture(c));
    }

    // 7. Reeds
    for (let v = 0; v < 3; v++) {
      const [c, ctx] = this.createCanvas(24, 28);
      for (let i = 0; i < 4; i++) {
        const rx = 5 + i * 4 + (v % 2);
        this.px(ctx, rx, 9 + (i % 2) * 3, 2, 18, '#3d7d52');
        this.px(ctx, rx, 10 + (i % 2) * 3, 1, 16, '#65b36b');
        if (i === 1 || i === 2) {
          this.px(ctx, rx - 1, 6 + (i % 2) * 3, 3, 5, '#6e452b');
        }
      }
      this.propTextures.set(`reed_${v}`, this.makePixelTexture(c));
    }

    // 8. Lilypads
    for (let v = 0; v < 3; v++) {
      const [c, ctx] = this.createCanvas(24, 24);
      this.drawPixelEllipse(ctx, 12, 12, 9, 7, '#2d7a47');
      this.drawPixelEllipse(ctx, 11, 11, 7, 5, '#4eb364');
      ctx.clearRect(14, 11, 8, 3); // notch
      if (v === 1) {
        this.px(ctx, 9, 9, 4, 4, '#ff9ec4');
        this.px(ctx, 10, 10, 2, 2, '#ffe885');
      }
      this.propTextures.set(`lilypad_${v}`, this.makePixelTexture(c));
    }

    // 9. Ancient Waystone (glowing cyan arcane runes!)
    {
      const [c, ctx] = this.createCanvas(32, 48);
      this.px(ctx, 7, 39, 18, 7, '#3f4959');
      this.px(ctx, 9, 38, 14, 6, '#627085');
      this.px(ctx, 10, 10, 12, 30, '#505c70');
      this.px(ctx, 12, 8, 8, 30, '#72829c');
      this.px(ctx, 14, 6, 4, 4, '#92a4bf');
      // Glowing carved rune channels
      this.px(ctx, 15, 13, 2, 18, '#5ef2ff');
      this.px(ctx, 12, 17, 8, 2, '#5ef2ff');
      this.px(ctx, 13, 23, 6, 2, '#5ef2ff');
      this.px(ctx, 15, 16, 2, 4, '#e0ffff');
      this.propTextures.set('waystone_0', this.makePixelTexture(c));
    }

    // 10. Ruin Pillar (Mistwood Shrine)
    for (let v = 0; v < 3; v++) {
      const [c, ctx] = this.createCanvas(32, 46);
      this.px(ctx, 8, 38, 16, 6, '#394052');
      this.px(ctx, 10, 14, 12, 26, '#565f75');
      this.px(ctx, 12, 12, 8, 26, '#77829c');
      // Moss drape
      this.px(ctx, 10, 13, 10, 4, '#3e856c');
      this.px(ctx, 11, 17, 4, 4, '#56b08a');
      // Glowing arcane gem
      this.px(ctx, 14, 24, 4, 5, '#b67aff');
      this.px(ctx, 15, 25, 2, 3, '#f0d9ff');
      this.propTextures.set(`ruin_pillar_${v}`, this.makePixelTexture(c));
    }

    // 11. Campfire (3 animated flickering flame frames!)
    for (let f = 0; f < 3; f++) {
      const [c, ctx] = this.createCanvas(32, 32);
      // Stone ring
      this.drawPixelEllipse(ctx, 16, 24, 11, 5, '#474f5c');
      this.drawPixelEllipse(ctx, 16, 23, 9, 4, '#291c18');
      // Crossed logs
      this.px(ctx, 9, 21, 14, 3, '#6b3e26');
      this.px(ctx, 11, 20, 10, 2, '#8a5233');
      // Flickering flame tongues
      const sway = f === 0 ? -1 : f === 1 ? 0 : 1;
      const tall = f === 1 ? 2 : 0;
      this.drawPixelEllipse(ctx, 16 + sway * 0.5, 17 - tall * 0.5, 6, 7 + tall, '#ff591c');
      this.drawPixelEllipse(ctx, 16 + sway, 18 - tall * 0.4, 4, 5 + tall * 0.6, '#ffaa2b');
      this.drawPixelEllipse(ctx, 16, 20, 2, 3, '#fff3a8');
      // Rising spark
      this.px(ctx, 14 + f * 2, 7 - f, 2, 2, '#ffd86b');
      this.campfireFrames.push(this.makePixelTexture(c));
    }

    // 12. Arcane Enchanting Table (stone pedestal + velvet cloth + levitating glowing rune crystal!)
    {
      const [c, ctx] = this.createCanvas(36, 42);
      // Pedestal base
      this.px(ctx, 6, 33, 24, 7, '#343a4d');
      this.px(ctx, 8, 31, 20, 6, '#4f5873');
      // Table body
      this.px(ctx, 9, 20, 18, 13, '#3d445c');
      this.px(ctx, 11, 21, 14, 11, '#586282');
      // Royal violet altar runner & gold trim
      this.px(ctx, 7, 17, 22, 5, '#6a3c9e');
      this.px(ctx, 8, 18, 20, 3, '#8c52cc');
      this.px(ctx, 7, 21, 22, 1, '#f5c542');
      // Glowing cyan/lavender levitating crystal + arcane rings
      this.px(ctx, 15, 5, 6, 10, '#62f2ff');
      this.px(ctx, 16, 4, 4, 12, '#c894ff');
      this.px(ctx, 17, 6, 2, 7, '#ffffff');
      this.px(ctx, 11, 11, 2, 2, '#7ef7ff');
      this.px(ctx, 23, 9, 2, 2, '#f5c542');
      this.propTextures.set('enchanting_table_0', this.makePixelTexture(c));
    }

    // 13. Hearth Cauldron (bubbling emerald-gold arcane stew pot)
    {
      const [c, ctx] = this.createCanvas(32, 34);
      this.px(ctx, 8, 28, 16, 4, '#241b1a');
      this.px(ctx, 11, 27, 10, 3, '#ff7726');
      this.drawPixelEllipse(ctx, 16, 21, 10, 8, '#2b303d');
      this.drawPixelEllipse(ctx, 15, 20, 8, 6, '#3f4759');
      this.px(ctx, 7, 13, 18, 3, '#4c556b');
      // Bubbling glowing brew
      this.drawPixelEllipse(ctx, 16, 13, 7, 2.5, '#52f2a8');
      this.px(ctx, 13, 9, 3, 3, '#9effd1');
      this.px(ctx, 18, 7, 2, 2, '#fff5a6');
      this.px(ctx, 15, 4, 2, 2, '#82ffd0');
      this.propTextures.set('cauldron_0', this.makePixelTexture(c));
    }

    // 14. Amber Dunes Cactus (3 variants)
    for (let v = 0; v < 3; v++) {
      const [c, ctx] = this.createCanvas(28, 40);
      this.px(ctx, 11, 10, 6, 28, '#2f7a44');
      this.px(ctx, 12, 10, 3, 27, '#4ca85a');
      this.px(ctx, 5, 17, 6, 4, '#2f7a44');
      this.px(ctx, 5, 12, 4, 9, '#4ca85a');
      if (v !== 1) {
        this.px(ctx, 17, 20, 6, 4, '#2f7a44');
        this.px(ctx, 19, 14, 4, 10, '#4ca85a');
      }
      if (v === 2) this.px(ctx, 12, 7, 4, 3, '#ff7788');
      this.propTextures.set(`cactus_${v}`, this.makePixelTexture(c));
    }

    // 15. Frostpeak Alpine Snow Pine (3 variants)
    for (let v = 0; v < 3; v++) {
      const [c, ctx] = this.createCanvas(44, 62);
      this.px(ctx, 19, 44, 6, 16, '#4a352a');
      const tiers = [{ y: 44, w: 18, h: 12 }, { y: 34, w: 15, h: 12 }, { y: 24, w: 11, h: 12 }, { y: 14, w: 7, h: 10 }];
      for (const t of tiers) {
        for (let row = 0; row < t.h; row++) {
          const hw = Math.max(1, Math.round((row / t.h) * t.w));
          const col = row < 4 ? '#e8f5ff' : row < 6 ? '#a8d5eb' : '#2f5d6b';
          this.px(ctx, 22 - hw, t.y - t.h + row, hw * 2, 1, col);
        }
      }
      this.propTextures.set(`alpine_pine_${v}`, this.makePixelTexture(c));
    }

    // 16. Frostpeak Crystal Ore
    for (let v = 0; v < 3; v++) {
      const [c, ctx] = this.createCanvas(30, 32);
      this.drawPixelEllipse(ctx, 15, 25, 11, 5, '#4c5e75');
      this.px(ctx, 11, 8, 6, 17, '#5ad6ff');
      this.px(ctx, 12, 6, 4, 18, '#b5f3ff');
      this.px(ctx, 18, 12, 5, 13, '#6ce8ff');
      this.px(ctx, 7, 14, 4, 11, '#84c9ff');
      this.px(ctx, 13, 8, 2, 7, '#ffffff');
      this.propTextures.set(`crystal_ore_${v}`, this.makePixelTexture(c));
    }

    // 17. Bogwhisper Swamp Willow
    for (let v = 0; v < 3; v++) {
      const [c, ctx] = this.createCanvas(48, 56);
      this.px(ctx, 20, 30, 8, 24, '#362e29');
      this.px(ctx, 22, 30, 4, 22, '#52463d');
      this.drawPixelEllipse(ctx, 24, 20, 18, 12, '#1e5245');
      this.drawPixelEllipse(ctx, 24, 17, 15, 9, '#317d63');
      // Hanging glowing willow vines
      for (const vx of [10, 15, 21, 28, 34, 38]) {
        this.px(ctx, vx, 24, 2, 16 + (vx % 5), '#3c9674');
        this.px(ctx, vx, 36 + (vx % 4), 2, 3, '#72ffb8');
      }
      this.propTextures.set(`swamp_willow_${v}`, this.makePixelTexture(c));
    }

    // 18. Astral Hollow Floating Crystal Shard
    for (let v = 0; v < 3; v++) {
      const [c, ctx] = this.createCanvas(32, 50);
      // Floating crystal spire hovering above stone plinth
      this.px(ctx, 9, 41, 14, 6, '#3b3254');
      this.px(ctx, 11, 8, 10, 22, '#995cff');
      this.px(ctx, 13, 4, 6, 28, '#d49eff');
      this.px(ctx, 15, 6, 2, 18, '#ffffff');
      this.px(ctx, 7, 16, 3, 3, '#6ef7ff');
      this.px(ctx, 22, 12, 3, 3, '#ffe07a');
      this.propTextures.set(`astral_shard_${v}`, this.makePixelTexture(c));
    }
  }

  private buildSoilTexture(watered: boolean): THREE.CanvasTexture {
    const [c, ctx] = this.createCanvas(24, 24);
    const base = watered ? '#3c291e' : '#78553a';
    const ridge = watered ? '#4f3728' : '#946b4b';
    const groove = watered ? '#261912' : '#573c28';
    this.px(ctx, 1, 1, 22, 22, base);
    // Horizontal tilled furrows
    for (let y = 3; y < 21; y += 4) {
      this.px(ctx, 2, y, 20, 2, ridge);
      this.px(ctx, 2, y + 2, 20, 1, groove);
    }
    if (watered) {
      // Subtle glistening water micro-highlights
      this.px(ctx, 5, 4, 3, 1, '#688ea3');
      this.px(ctx, 14, 12, 3, 1, '#688ea3');
      this.px(ctx, 9, 19, 2, 1, '#688ea3');
    }
    return this.makePixelTexture(c);
  }

  private buildCropSprites(): void {
    const defs: Record<CropId, { stem: string; bud: string; hi: string }> = {
      sunwheat: { stem: '#5d993d', bud: '#f2bf3f', hi: '#fff199' },
      glowcap_crop: { stem: '#c7d9de', bud: '#42edd0', hi: '#d6fff7' },
      starberry: { stem: '#3b8c4c', bud: '#ff6685', hi: '#ffe57a' },
      mist_lotus: { stem: '#3e8a7d', bud: '#a57bff', hi: '#78f7ff' },
    };
    const crops: CropId[] = ['sunwheat', 'glowcap_crop', 'starberry', 'mist_lotus'];
    for (const cropId of crops) {
      const col = defs[cropId];
      for (let stage = 0; stage <= 3; stage++) {
        const [c, ctx] = this.createCanvas(24, 24);
        if (stage === 0) {
          // Fresh planted seeds
          this.px(ctx, 8, 19, 2, 2, col.bud);
          this.px(ctx, 13, 18, 2, 2, col.bud);
          this.px(ctx, 11, 20, 2, 2, col.hi);
        } else if (stage === 1) {
          // Cute green/pale sprout
          this.px(ctx, 11, 16, 2, 7, col.stem);
          this.px(ctx, 8, 14, 4, 3, col.stem);
          this.px(ctx, 12, 14, 4, 3, col.stem);
          this.px(ctx, 11, 13, 2, 2, col.bud);
        } else if (stage === 2) {
          // Medium leafy plant with buds
          this.px(ctx, 11, 11, 2, 12, col.stem);
          this.px(ctx, 7, 13, 5, 4, col.stem);
          this.px(ctx, 12, 12, 5, 4, col.stem);
          this.drawPixelEllipse(ctx, 12, 10, 4, 3, col.bud);
          this.px(ctx, 11, 9, 2, 2, col.hi);
        } else {
          // Lush mature harvestable crop!
          if (cropId === 'sunwheat') {
            for (const sx of [6, 10, 14, 18]) {
              this.px(ctx, sx, 11, 2, 12, col.stem);
              this.px(ctx, sx - 1, 5, 4, 7, col.bud);
              this.px(ctx, sx, 4, 2, 4, col.hi);
            }
          } else if (cropId === 'glowcap_crop') {
            this.px(ctx, 9, 12, 6, 11, col.stem);
            this.drawPixelEllipse(ctx, 12, 10, 9, 6, col.bud);
            this.px(ctx, 8, 7, 3, 2, col.hi);
            this.px(ctx, 14, 8, 3, 2, col.hi);
          } else if (cropId === 'starberry') {
            this.drawPixelEllipse(ctx, 12, 15, 9, 7, '#2f733e');
            this.drawPixelEllipse(ctx, 12, 13, 8, 6, col.stem);
            this.px(ctx, 7, 12, 3, 3, col.bud);
            this.px(ctx, 13, 10, 3, 3, col.bud);
            this.px(ctx, 11, 16, 3, 3, col.bud);
            this.px(ctx, 14, 11, 1, 1, col.hi);
            this.px(ctx, 8, 13, 1, 1, col.hi);
          } else {
            // Mist-Lotus blooming petals
            this.drawPixelEllipse(ctx, 12, 18, 9, 4, col.stem);
            this.drawPixelEllipse(ctx, 12, 12, 8, 6, col.bud);
            this.drawPixelEllipse(ctx, 12, 10, 5, 4, col.hi);
            this.px(ctx, 11, 9, 2, 2, '#ffffff');
          }
        }
        this.cropTextures.set(`${cropId}_${stage}`, this.makePixelTexture(c));
      }
    }
  }

  private buildPlayerSprites(): void {
    const dirs: PlayerDir[] = ['down', 'up', 'left', 'right'];
    for (const dir of dirs) {
      for (let frame = 0; frame < 3; frame++) {
        const [c, ctx] = this.createCanvas(32, 36);
        const bob = frame === 1 ? -1 : frame === 2 ? -1 : 0;
        const leftLegY = frame === 1 ? 28 : 30;
        const rightLegY = frame === 2 ? 28 : 30;

        // Crisp dark outline helper silhouette
        // Boots
        this.px(ctx, 11, leftLegY, 4, 4, '#36221b');
        this.px(ctx, 17, rightLegY, 4, 4, '#36221b');
        this.px(ctx, 12, leftLegY, 2, 3, '#6e4735');
        this.px(ctx, 18, rightLegY, 2, 3, '#6e4735');

        // Cozy adventurer tunic & emerald travel cloak
        this.px(ctx, 9, 17 + bob, 14, 13, '#1e3d34');
        this.px(ctx, 10, 18 + bob, 12, 11, '#2f6b55');
        this.px(ctx, 12, 19 + bob, 8, 9, '#438f6e');
        // Leather belt + warm gold buckle
        this.px(ctx, 10, 25 + bob, 12, 2, '#5c3824');
        this.px(ctx, 15, 25 + bob, 2, 2, '#f5c542');
        // Cozy amber scarf
        this.px(ctx, 10, 16 + bob, 12, 3, '#d96b38');
        this.px(ctx, 12, 16 + bob, 8, 2, '#ff9c52');
        if (dir === 'right') this.px(ctx, 8, 17 + bob, 3, 5, '#d96b38');
        if (dir === 'left') this.px(ctx, 21, 17 + bob, 3, 5, '#d96b38');

        // Head
        this.px(ctx, 11, 9 + bob, 10, 8, '#3b241d');
        this.px(ctx, 12, 10 + bob, 8, 7, '#f7d3b2');
        // Hair & eyes by direction
        if (dir === 'down') {
          this.px(ctx, 13, 13 + bob, 2, 2, '#241c24');
          this.px(ctx, 17, 13 + bob, 2, 2, '#241c24');
          this.px(ctx, 12, 15 + bob, 2, 1, '#f2a29b');
          this.px(ctx, 18, 15 + bob, 2, 1, '#f2a29b');
        } else if (dir === 'up') {
          this.px(ctx, 11, 10 + bob, 10, 7, '#6b432b');
          this.px(ctx, 12, 11 + bob, 8, 5, '#8c5a3a');
        } else if (dir === 'left') {
          this.px(ctx, 13, 13 + bob, 2, 2, '#241c24');
          this.px(ctx, 17, 10 + bob, 4, 6, '#6b432b');
        } else {
          this.px(ctx, 17, 13 + bob, 2, 2, '#241c24');
          this.px(ctx, 11, 10 + bob, 4, 6, '#6b432b');
        }

        // Cozy pointed herbalist/mage sun-hat
        this.px(ctx, 7, 9 + bob, 18, 3, '#3b2518');
        this.px(ctx, 8, 9 + bob, 16, 2, '#5c3c28');
        this.px(ctx, 10, 6 + bob, 12, 4, '#2f5e4d');
        this.px(ctx, 12, 3 + bob, 8, 4, '#438268');
        this.px(ctx, 15, 1 + bob, 4, 3, '#58a383');
        // Hat band + tiny glowing crystal pin
        this.px(ctx, 10, 8 + bob, 12, 1, '#e8a848');
        this.px(ctx, 18, 7 + bob, 2, 2, '#69f0ff');

        // Small glowing hip lantern on right side
        if (dir !== 'left') {
          this.px(ctx, 21, 24 + bob, 3, 4, '#5c3b20');
          this.px(ctx, 22, 25 + bob, 2, 2, '#ffe875');
        }

        this.playerFrames.set(`${dir}_${frame}`, this.makePixelTexture(c));
      }
    }
  }

  private drawItemCanvas(shape: ItemIconShape, primary: string, accent: string): HTMLCanvasElement {
    const [c, ctx] = this.createCanvas(20, 20);
    const dark = '#1f1b24';

    switch (shape) {
      case 'rod':
        for (let i = 0; i < 12; i++) {
          this.px(ctx, 3 + i, 16 - i, 2, 2, i < 4 ? '#59361f' : primary);
        }
        this.px(ctx, 15, 5, 1, 9, '#d8f4ff');
        this.px(ctx, 14, 13, 3, 3, accent);
        break;
      case 'wand':
        for (let i = 0; i < 10; i++) {
          this.px(ctx, 3 + i, 15 - i, 2, 2, i < 3 ? '#5a3a24' : primary);
        }
        // Glowing arcane star crystal tip
        this.px(ctx, 12, 3, 5, 5, dark);
        this.px(ctx, 13, 4, 3, 3, accent);
        this.px(ctx, 14, 5, 1, 1, '#ffffff');
        this.px(ctx, 11, 2, 1, 1, '#ffe885');
        this.px(ctx, 17, 7, 1, 1, '#6ef7ff');
        break;
      case 'lantern':
        this.px(ctx, 8, 2, 4, 2, dark);
        this.px(ctx, 6, 4, 8, 2, primary);
        this.px(ctx, 5, 6, 10, 9, dark);
        this.px(ctx, 6, 7, 8, 7, accent);
        this.px(ctx, 8, 8, 4, 4, '#ffffff');
        this.px(ctx, 6, 15, 8, 2, primary);
        break;
      case 'basket':
        this.px(ctx, 6, 4, 8, 2, primary);
        this.px(ctx, 5, 6, 2, 4, primary);
        this.px(ctx, 13, 6, 2, 4, primary);
        this.px(ctx, 4, 9, 12, 8, dark);
        this.px(ctx, 5, 10, 10, 6, primary);
        this.px(ctx, 6, 11, 8, 2, accent);
        break;
      case 'berry':
        this.px(ctx, 9, 3, 2, 4, '#4eb364');
        this.px(ctx, 11, 4, 3, 2, '#6fd47a');
        this.drawPixelEllipse(ctx, 10, 11, 6, 6, dark);
        this.drawPixelEllipse(ctx, 10, 11, 5, 5, primary);
        this.px(ctx, 7, 8, 2, 2, accent);
        break;
      case 'wheat':
        this.px(ctx, 9, 11, 2, 7, '#6b8032');
        this.px(ctx, 7, 4, 6, 8, primary);
        this.px(ctx, 8, 3, 4, 6, accent);
        this.px(ctx, 5, 7, 2, 4, primary);
        this.px(ctx, 13, 7, 2, 4, primary);
        break;
      case 'herb':
        this.px(ctx, 9, 10, 2, 7, '#347d4a');
        this.drawPixelEllipse(ctx, 7, 9, 4, 3, primary);
        this.drawPixelEllipse(ctx, 13, 9, 4, 3, primary);
        this.drawPixelEllipse(ctx, 10, 6, 3, 4, accent);
        break;
      case 'mushroom':
        this.px(ctx, 8, 11, 4, 6, '#e0e6e8');
        this.drawPixelEllipse(ctx, 10, 9, 7, 5, dark);
        this.drawPixelEllipse(ctx, 10, 9, 6, 4, primary);
        this.px(ctx, 7, 7, 2, 2, accent);
        this.px(ctx, 12, 8, 2, 2, accent);
        break;
      case 'crystal':
        this.px(ctx, 8, 3, 4, 14, dark);
        this.px(ctx, 6, 6, 8, 8, dark);
        this.px(ctx, 9, 4, 2, 12, accent);
        this.px(ctx, 7, 7, 6, 6, primary);
        this.px(ctx, 8, 6, 2, 4, '#ffffff');
        break;
      case 'fish':
        this.drawPixelEllipse(ctx, 11, 10, 6, 4, dark);
        this.drawPixelEllipse(ctx, 11, 10, 5, 3, primary);
        this.px(ctx, 3, 7, 3, 6, accent);
        this.px(ctx, 9, 6, 3, 2, accent);
        this.px(ctx, 13, 9, 2, 2, '#181820');
        this.px(ctx, 13, 9, 1, 1, '#ffffff');
        break;
      case 'leviathan':
        this.drawPixelEllipse(ctx, 11, 10, 7, 5, dark);
        this.drawPixelEllipse(ctx, 11, 10, 6, 4, primary);
        this.px(ctx, 2, 6, 4, 8, accent);
        this.px(ctx, 7, 4, 6, 3, accent);
        this.px(ctx, 8, 14, 5, 2, accent);
        this.px(ctx, 14, 9, 2, 2, '#ffffff');
        break;
      case 'chest':
        this.px(ctx, 3, 6, 14, 10, dark);
        this.px(ctx, 4, 7, 12, 8, primary);
        this.px(ctx, 4, 10, 12, 2, accent);
        this.px(ctx, 9, 9, 2, 4, '#fff2a6');
        break;
      case 'ring':
        this.drawPixelEllipse(ctx, 10, 11, 6, 6, primary);
        this.drawPixelEllipse(ctx, 10, 11, 3, 3, 'rgba(0,0,0,0)');
        ctx.clearRect(8, 9, 4, 4);
        this.px(ctx, 8, 3, 4, 4, accent);
        this.px(ctx, 9, 4, 2, 2, '#ffffff');
        break;
      case 'scroll':
        this.px(ctx, 5, 4, 10, 12, dark);
        this.px(ctx, 6, 5, 8, 10, primary);
        this.px(ctx, 4, 4, 12, 2, '#b08654');
        this.px(ctx, 4, 14, 12, 2, '#b08654');
        this.px(ctx, 8, 8, 4, 4, accent);
        break;
      case 'hoe':
        for (let i = 0; i < 11; i++) {
          this.px(ctx, 4 + i, 15 - i, 2, 2, '#7d4f2c');
        }
        this.px(ctx, 11, 3, 6, 3, dark);
        this.px(ctx, 12, 4, 4, 2, primary);
        this.px(ctx, 15, 6, 2, 3, accent);
        break;
      case 'watering_can':
        this.px(ctx, 6, 8, 9, 8, dark);
        this.px(ctx, 7, 9, 7, 6, primary);
        this.px(ctx, 8, 6, 5, 2, primary);
        this.px(ctx, 3, 9, 4, 2, primary);
        this.px(ctx, 2, 8, 2, 2, accent);
        this.px(ctx, 15, 9, 2, 5, primary);
        break;
      case 'seed':
        this.px(ctx, 4, 4, 12, 13, dark);
        this.px(ctx, 5, 5, 10, 11, '#d9c29c');
        this.drawPixelEllipse(ctx, 10, 11, 3, 4, primary);
        this.px(ctx, 9, 9, 2, 2, accent);
        break;
      case 'lotus':
        this.drawPixelEllipse(ctx, 10, 14, 7, 3, '#3b8c78');
        this.drawPixelEllipse(ctx, 10, 10, 6, 5, primary);
        this.drawPixelEllipse(ctx, 10, 9, 3, 3, accent);
        this.px(ctx, 9, 8, 2, 2, '#ffffff');
        break;
      case 'meal':
        this.drawPixelEllipse(ctx, 10, 13, 7, 4, '#d9d4c7');
        this.drawPixelEllipse(ctx, 10, 12, 5, 3, primary);
        this.px(ctx, 8, 9, 4, 2, accent);
        this.px(ctx, 7, 5, 1, 3, '#fff6d6');
        this.px(ctx, 12, 4, 1, 3, '#fff6d6');
        break;
      case 'potion':
        this.px(ctx, 8, 3, 4, 2, '#b07b48');
        this.px(ctx, 7, 5, 6, 3, '#d6ebff');
        this.drawPixelEllipse(ctx, 10, 12, 6, 5, dark);
        this.drawPixelEllipse(ctx, 10, 12, 5, 4, primary);
        this.px(ctx, 7, 10, 2, 2, accent);
        this.px(ctx, 8, 9, 1, 1, '#ffffff');
        break;
      case 'waystone':
        this.px(ctx, 5, 14, 10, 4, '#4c576b');
        this.px(ctx, 7, 4, 6, 12, '#70809c');
        this.px(ctx, 9, 6, 2, 8, accent);
        this.px(ctx, 8, 8, 4, 2, primary);
        break;
    }
    return c;
  }

  private drawPixelEllipse(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    color: string
  ): void {
    ctx.fillStyle = color;
    const x0 = Math.floor(cx - rx);
    const x1 = Math.ceil(cx + rx);
    const y0 = Math.floor(cy - ry);
    const y1 = Math.ceil(cy + ry);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1.0) {
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }
  }
}
