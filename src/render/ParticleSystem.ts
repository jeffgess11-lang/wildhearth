import * as THREE from 'three';
import type { BiomeId, TimePhase, WeatherKind } from '../core/types';

interface BurstParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  r: number;
  g: number;
  b: number;
  gravity: number;
}

/**
 * Ambient & interactive particle engine:
 * - Sunmeadow floating golden pollen & drifting petals
 * - Mistwood bioluminescent spores & dusk/night HDR fireflies (catch Bloom!)
 * - Dynamic rain streaks when weather is Rain
 * - Interactive burst pool for footsteps, water splashes, bite splashes, and pickup sparkles
 */
export class ParticleSystem {
  private readonly ambientCount = 160;
  private readonly ambientPoints: THREE.Points;
  private readonly ambientPos: Float32Array;
  private readonly ambientCol: Float32Array;
  private readonly ambientSeeds: Float32Array;

  private readonly rainCount = 260;
  private readonly rainLines: THREE.LineSegments;
  private readonly rainPos: Float32Array;
  private readonly rainMat: THREE.LineBasicMaterial;

  private readonly burstMax = 180;
  private readonly bursts: BurstParticle[] = [];
  private readonly burstPoints: THREE.Points;
  private readonly burstPos: Float32Array;
  private readonly burstCol: Float32Array;

  constructor(scene: THREE.Scene) {
    // 1. Ambient pollen / fireflies / spores
    this.ambientPos = new Float32Array(this.ambientCount * 3);
    this.ambientCol = new Float32Array(this.ambientCount * 3);
    this.ambientSeeds = new Float32Array(this.ambientCount * 3);
    for (let i = 0; i < this.ambientCount; i++) {
      this.ambientSeeds[i * 3] = (Math.random() - 0.5) * 34;
      this.ambientSeeds[i * 3 + 1] = 0.4 + Math.random() * 4.5;
      this.ambientSeeds[i * 3 + 2] = (Math.random() - 0.5) * 34;
      this.ambientPos[i * 3] = this.ambientSeeds[i * 3];
      this.ambientPos[i * 3 + 1] = this.ambientSeeds[i * 3 + 1];
      this.ambientPos[i * 3 + 2] = this.ambientSeeds[i * 3 + 2];
    }
    const ambGeo = new THREE.BufferGeometry();
    ambGeo.setAttribute('position', new THREE.BufferAttribute(this.ambientPos, 3));
    ambGeo.setAttribute('color', new THREE.BufferAttribute(this.ambientCol, 3));
    const ambMat = new THREE.PointsMaterial({
      size: 0.24,
      sizeAttenuation: false, // Orthographic crisp glowing motes
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    // Actually in OrthographicCamera, sizeAttenuation: false measures in screen pixels!
    ambMat.size = 5.5;
    this.ambientPoints = new THREE.Points(ambGeo, ambMat);
    this.ambientPoints.frustumCulled = false;
    scene.add(this.ambientPoints);

    // 2. Rain streaks
    this.rainPos = new Float32Array(this.rainCount * 6);
    for (let i = 0; i < this.rainCount; i++) {
      const rx = (Math.random() - 0.5) * 32;
      const ry = Math.random() * 14;
      const rz = (Math.random() - 0.5) * 32;
      this.setRainSegment(i, rx, ry, rz);
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: '#a8d5ff',
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, this.rainMat);
    this.rainLines.frustumCulled = false;
    scene.add(this.rainLines);

    // 3. Interactive Burst pool
    this.burstPos = new Float32Array(this.burstMax * 3);
    this.burstCol = new Float32Array(this.burstMax * 3);
    for (let i = 0; i < this.burstMax; i++) {
      this.bursts.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        r: 1,
        g: 1,
        b: 1,
        gravity: 9.8,
      });
      this.burstPos[i * 3 + 1] = -999;
    }
    const bGeo = new THREE.BufferGeometry();
    bGeo.setAttribute('position', new THREE.BufferAttribute(this.burstPos, 3));
    bGeo.setAttribute('color', new THREE.BufferAttribute(this.burstCol, 3));
    const bMat = new THREE.PointsMaterial({
      size: 6.5,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.burstPoints = new THREE.Points(bGeo, bMat);
    this.burstPoints.frustumCulled = false;
    scene.add(this.burstPoints);
  }

  private setRainSegment(i: number, x: number, y: number, z: number): void {
    const idx = i * 6;
    this.rainPos[idx] = x;
    this.rainPos[idx + 1] = y;
    this.rainPos[idx + 2] = z;
    this.rainPos[idx + 3] = x - 0.14;
    this.rainPos[idx + 4] = y - 0.85;
    this.rainPos[idx + 5] = z + 0.08;
  }

  spawnBurst(
    x: number,
    y: number,
    z: number,
    count: number,
    colorHex: string,
    speed = 2.4,
    upBias = 2.6,
    gravity = 8.5,
    hdrBoost = 1.15
  ): void {
    const col = new THREE.Color(colorHex);
    let spawned = 0;
    for (let i = 0; i < this.burstMax && spawned < count; i++) {
      const p = this.bursts[i];
      if (p.active) continue;
      const angle = Math.random() * Math.PI * 2;
      const spd = (0.35 + Math.random() * 0.75) * speed;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.25;
      p.y = y + Math.random() * 0.18;
      p.z = z + (Math.random() - 0.5) * 0.25;
      p.vx = Math.cos(angle) * spd;
      p.vy = upBias * (0.6 + Math.random() * 0.7);
      p.vz = Math.sin(angle) * spd;
      p.life = 0;
      p.maxLife = 0.42 + Math.random() * 0.35;
      p.r = col.r * hdrBoost;
      p.g = col.g * hdrBoost;
      p.b = col.b * hdrBoost;
      p.gravity = gravity;
      spawned++;
    }
  }

  update(
    dt: number,
    elapsed: number,
    centerX: number,
    centerZ: number,
    biome: BiomeId,
    phase: TimePhase,
    weather: WeatherKind,
    weatherIntensity: number,
    biomeFreezeActive = false
  ): void {
    const isNightOrDusk = phase === 'dusk' || phase === 'night';
    const isMist = biome === 'mistwood';

    // Update ambient motes (keep wrapped in a 34x34 box around player)
    for (let i = 0; i < this.ambientCount; i++) {
      const sx = this.ambientSeeds[i * 3];
      const sy = this.ambientSeeds[i * 3 + 1];
      const sz = this.ambientSeeds[i * 3 + 2];

      const driftX = sx + Math.sin(elapsed * 0.45 + i * 1.7) * 1.4 + elapsed * 0.35;
      const driftZ = sz + Math.cos(elapsed * 0.38 + i * 1.3) * 1.2;

      // Wrap smoothly around player
      const wx = centerX + ((((driftX - centerX + 17) % 34) + 34) % 34) - 17;
      const wz = centerZ + ((((driftZ - centerZ + 17) % 34) + 34) % 34) - 17;
      const wy = sy + Math.sin(elapsed * 1.4 + i) * 0.35;

      this.ambientPos[i * 3] = wx;
      this.ambientPos[i * 3 + 1] = wy;
      this.ambientPos[i * 3 + 2] = wz;

      // Color & HDR firefly/biome atmospheric particle palette across all 6 biomes
      const pulse = 0.55 + 0.45 * Math.sin(elapsed * 3.1 + i * 2.3);
      if (biomeFreezeActive) {
        // Blazing aurora cyan & crystal snow flurry!
        const glow = 1.85 * pulse;
        const aurora = i % 3 === 0;
        this.ambientCol[i * 3] = (aurora ? 0.45 : 0.88) * glow;
        this.ambientCol[i * 3 + 1] = 0.98 * glow;
        this.ambientCol[i * 3 + 2] = 1.0 * glow;
      } else if (biome === 'astral_hollow') {
        const glow = 1.9 * pulse;
        const cyan = i % 3 === 0;
        this.ambientCol[i * 3] = (cyan ? 0.45 : 0.85) * glow;
        this.ambientCol[i * 3 + 1] = (cyan ? 0.95 : 0.52) * glow;
        this.ambientCol[i * 3 + 2] = 1.0 * glow;
      } else if (biome === 'frostpeak') {
        // Drifting glistening snowflakes
        const glow = 0.95 * pulse;
        this.ambientCol[i * 3] = 0.86 * glow;
        this.ambientCol[i * 3 + 1] = 0.95 * glow;
        this.ambientCol[i * 3 + 2] = 1.0 * glow;
      } else if (biome === 'bogwhisper') {
        const glow = (isNightOrDusk ? 1.85 : 1.25) * pulse;
        this.ambientCol[i * 3] = 0.42 * glow;
        this.ambientCol[i * 3 + 1] = 1.0 * glow;
        this.ambientCol[i * 3 + 2] = 0.65 * glow;
      } else if (biome === 'amber_dunes') {
        const glow = 0.95 * pulse;
        this.ambientCol[i * 3] = 1.0 * glow;
        this.ambientCol[i * 3 + 1] = 0.78 * glow;
        this.ambientCol[i * 3 + 2] = 0.42 * glow;
      } else if (isMist) {
        const teal = i % 2 === 0;
        const glow = (isNightOrDusk ? 1.85 : 1.15) * pulse;
        this.ambientCol[i * 3] = (teal ? 0.35 : 0.72) * glow;
        this.ambientCol[i * 3 + 1] = (teal ? 0.96 : 0.48) * glow;
        this.ambientCol[i * 3 + 2] = (teal ? 0.85 : 1.0) * glow;
      } else if (isNightOrDusk) {
        const glow = 1.95 * pulse;
        this.ambientCol[i * 3] = 1.0 * glow;
        this.ambientCol[i * 3 + 1] = 0.84 * glow;
        this.ambientCol[i * 3 + 2] = 0.32 * glow;
      } else {
        const glow = 0.72 * pulse;
        this.ambientCol[i * 3] = 1.0 * glow;
        this.ambientCol[i * 3 + 1] = 0.92 * glow;
        this.ambientCol[i * 3 + 2] = 0.58 * glow;
      }
    }
    this.ambientPoints.geometry.attributes.position.needsUpdate = true;
    this.ambientPoints.geometry.attributes.color.needsUpdate = true;

    // Update rain streaks
    const rainAlpha = weather === 'rain' ? weatherIntensity * 0.52 : 0;
    this.rainMat.opacity = rainAlpha;
    this.rainLines.visible = rainAlpha > 0.01;
    if (this.rainLines.visible) {
      for (let i = 0; i < this.rainCount; i++) {
        const idx = i * 6;
        let x = this.rainPos[idx] - dt * 2.2;
        let y = this.rainPos[idx + 1] - dt * 15.5;
        let z = this.rainPos[idx + 2] + dt * 1.1;
        if (y < 0.1 || Math.abs(x - centerX) > 18 || Math.abs(z - centerZ) > 18) {
          x = centerX + (Math.random() - 0.5) * 32;
          y = 9 + Math.random() * 7;
          z = centerZ + (Math.random() - 0.5) * 32;
        }
        this.setRainSegment(i, x, y, z);
      }
      this.rainLines.geometry.attributes.position.needsUpdate = true;
    }

    // Update burst particles
    let anyBurst = false;
    for (let i = 0; i < this.burstMax; i++) {
      const p = this.bursts[i];
      if (!p.active) continue;
      anyBurst = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.burstPos[i * 3 + 1] = -999;
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const fade = 1 - p.life / p.maxLife;
      this.burstPos[i * 3] = p.x;
      this.burstPos[i * 3 + 1] = p.y;
      this.burstPos[i * 3 + 2] = p.z;
      this.burstCol[i * 3] = p.r * fade;
      this.burstCol[i * 3 + 1] = p.g * fade;
      this.burstCol[i * 3 + 2] = p.b * fade;
    }
    if (anyBurst) {
      this.burstPoints.geometry.attributes.position.needsUpdate = true;
      this.burstPoints.geometry.attributes.color.needsUpdate = true;
    }
  }
}
