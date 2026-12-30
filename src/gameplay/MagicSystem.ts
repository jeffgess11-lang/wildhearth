import * as THREE from 'three';
import phase2Config from '../../data/phase2-config.json';
import type { EventBus } from '../core/events';
import {
  WATER_LEVEL,
  type BiomeId,
  type PlayerState,
  type SkillId,
  type SpellId,
  type SpellStateSnapshot,
} from '../core/types';
import type { Inventory } from '../items/Inventory';
import type { ParticleSystem } from '../render/ParticleSystem';
import type { WaterShaderController } from '../render/WaterShader';

export interface MagicWorldHooks {
  waterArea: (cx: number, cz: number, radiusTiles: number, elapsed: number) => number;
  advanceCrops: (cx: number, cz: number, radiusTiles: number, stages: number, elapsed: number) => number;
  cookNearbyItems: (x: number, z: number, radius: number) => number;
  damageBossesNear?: (x: number, z: number, radius: number, damage: number, chillDuration?: number) => number;
  hasSkill?: (id: SkillId) => boolean;
  isWalkableTile: (wx: number, wz: number) => boolean;
  getElevationAt: (wx: number, wz: number) => number;
  getWaterDepthAt: (wx: number, wz: number) => number;
  addShake: (amount: number) => void;
  triggerPlayerBounce: (strength?: number) => void;
}

const SPELL_ORDER: readonly SpellId[] = [
  'raincloud',
  'blink',
  'fireball',
  'lantern_wisp',
  'rapid_bloom',
  'frost_nova',
];

const STARTER_WAYSTONE_X = 4.5;
const STARTER_WAYSTONE_Z = 0.6;

interface RaincloudEffect {
  group: THREE.Group;
  light: THREE.PointLight;
  puffMats: THREE.MeshStandardMaterial[];
  rainPositions: Float32Array;
  rainGeometry: THREE.BufferGeometry;
  rainMat: THREE.LineBasicMaterial;
  cx: number;
  cz: number;
  centerX: number;
  centerZ: number;
  baseY: number;
  radiusTiles: number;
  remaining: number;
  totalDuration: number;
  waterTimer: number;
  rippleTimer: number;
}

interface BlinkGhostEffect {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  remaining: number;
  totalDuration: number;
  baseScale: number;
}

interface FireballEffect {
  group: THREE.Group;
  light: THREE.PointLight;
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  traveled: number;
  maxRange: number;
  speed: number;
  cookRadius: number;
  color: string;
  trailTimer: number;
}

interface LanternWispEffect {
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  haloMesh: THREE.Mesh;
  ringMesh: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  light: THREE.PointLight;
  baseIntensity: number;
  remaining: number;
  totalDuration: number;
  angle: number;
  sparkleTimer: number;
  x: number;
  y: number;
  z: number;
}

interface ExpandingRingEffect {
  kind: 'rapid_bloom' | 'frost_nova' | 'fireball_burst';
  group: THREE.Group;
  outerMat: THREE.MeshBasicMaterial;
  innerMat: THREE.MeshBasicMaterial;
  age: number;
  duration: number;
  startScale: number;
  endScale: number;
  baseOpacityOuter: number;
  baseOpacityInner: number;
}

interface FrozenTileEffect {
  key: string;
  wx: number;
  wz: number;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  spawnedAt: number;
  expiresAt: number;
}

/**
 * Phase 2 Magic & Mana System:
 * - Passive mana economy driven by biome, starter waystone proximity, Ley-Touched items & Ley-Siphon enchants
 * - 6 playable HD-2D spells with custom Three.js meshes, lights, particles & clean GPU disposal
 */
export class MagicSystem {
  private readonly scene: THREE.Scene;
  private readonly events: EventBus;
  private readonly particles: ParticleSystem;
  private readonly water: WaterShaderController;

  private readonly cooldowns = new Map<SpellId, number>();
  private readonly rainclouds: RaincloudEffect[] = [];
  private readonly blinkGhosts: BlinkGhostEffect[] = [];
  private readonly fireballs: FireballEffect[] = [];
  private readonly expandingRings: ExpandingRingEffect[] = [];
  private readonly frozenTiles = new Map<string, FrozenTileEffect>();
  private activeWisp: LanternWispEffect | null = null;

  constructor(
    scene: THREE.Scene,
    events: EventBus,
    particles: ParticleSystem,
    water: WaterShaderController
  ) {
    this.scene = scene;
    this.events = events;
    this.particles = particles;
    this.water = water;

    for (const id of SPELL_ORDER) {
      this.cooldowns.set(id, 0);
    }
  }

  castSpell(
    spellId: SpellId,
    player: PlayerState,
    aimDirX: number,
    aimDirZ: number,
    elapsed: number,
    hooks: MagicWorldHooks
  ): boolean {
    const cfg = phase2Config.spells[spellId];
    const cd = this.cooldowns.get(spellId) ?? 0;
    if (cd > 0) return false;

    if (player.mana < cfg.manaCost) {
      this.events.emit('magic:noMana', { spellId, needed: cfg.manaCost });
      return false;
    }

    const { dirX, dirZ } = this.normalizeAim(aimDirX, aimDirZ, player);

    player.mana = Math.max(0, player.mana - cfg.manaCost);
    this.cooldowns.set(spellId, cfg.cooldownSec);

    switch (spellId) {
      case 'raincloud':
        this.spawnRaincloud(player, dirX, dirZ, elapsed, hooks);
        break;
      case 'blink':
        this.executeBlink(player, dirX, dirZ, hooks);
        break;
      case 'fireball':
        this.spawnFireball(player, dirX, dirZ, hooks);
        break;
      case 'lantern_wisp':
        this.spawnOrRefreshWisp(player);
        break;
      case 'rapid_bloom':
        this.triggerRapidBloom(player, elapsed, hooks);
        break;
      case 'frost_nova':
        this.triggerFrostNova(player, elapsed, hooks);
        break;
    }

    this.events.emit('magic:cast', {
      spellId,
      x: player.x,
      z: player.z,
      color: cfg.color,
    });
    return true;
  }

  isFrozenWater(wx: number, wz: number): boolean {
    const key = `${Math.floor(wx)},${Math.floor(wz)}`;
    return this.frozenTiles.has(key);
  }

  getSpellSnapshots(): SpellStateSnapshot[] {
    return SPELL_ORDER.map((id) => {
      const cfg = phase2Config.spells[id];
      return {
        id: cfg.id as SpellId,
        name: cfg.name,
        hotkey: cfg.hotkey,
        manaCost: cfg.manaCost,
        cooldownRemaining: Math.max(0, this.cooldowns.get(id) ?? 0),
        cooldownTotal: cfg.cooldownSec,
        color: cfg.color,
        description: cfg.description,
        active: this.isSpellActive(id),
      };
    });
  }

  update(
    dt: number,
    elapsed: number,
    player: PlayerState,
    biome: BiomeId,
    inventory: Inventory,
    hooks: MagicWorldHooks
  ): void {
    this.updateManaEconomy(dt, player, biome, inventory);
    this.updateCooldowns(dt);
    this.updateRainclouds(dt, elapsed, hooks);
    this.updateBlinkGhosts(dt);
    this.updateFireballs(dt, hooks);
    this.updateWisp(dt, elapsed, player);
    this.updateExpandingRings(dt);
    this.updateFrozenTiles(elapsed);
  }

  dispose(): void {
    for (const cloud of this.rainclouds) {
      this.disposeObject3D(cloud.group);
    }
    this.rainclouds.length = 0;

    for (const ghost of this.blinkGhosts) {
      this.disposeObject3D(ghost.mesh);
    }
    this.blinkGhosts.length = 0;

    for (const fb of this.fireballs) {
      this.disposeObject3D(fb.group);
    }
    this.fireballs.length = 0;

    if (this.activeWisp) {
      this.disposeObject3D(this.activeWisp.group);
      this.activeWisp = null;
    }

    for (const ring of this.expandingRings) {
      this.disposeObject3D(ring.group);
    }
    this.expandingRings.length = 0;

    for (const tile of this.frozenTiles.values()) {
      this.disposeObject3D(tile.mesh);
    }
    this.frozenTiles.clear();
  }

  private updateManaEconomy(
    dt: number,
    player: PlayerState,
    biome: BiomeId,
    inventory: Inventory
  ): void {
    const manaCfg = phase2Config.mana;
    if (player.maxMana <= 0) {
      player.maxMana = manaCfg.maxMana;
    }

    let regen = manaCfg.baseRegenPerSec;
    if (biome === 'mistwood') {
      regen += manaCfg.mistwoodBonusRegen;
    }

    const distToWaystone = Math.hypot(
      player.x - STARTER_WAYSTONE_X,
      player.z - STARTER_WAYSTONE_Z
    );
    if (distToWaystone <= manaCfg.waystoneProximityRadius) {
      regen += manaCfg.waystoneBonusRegen;
    }

    regen += inventory.countTag('Ley-Touched') * manaCfg.leyTouchedItemBonus;
    regen += inventory.countEnchantment('ley_siphon') * manaCfg.leySiphonEnchantBonus;

    player.manaRegen = regen;
    player.mana = Math.min(player.maxMana, player.mana + regen * dt);
  }

  private updateCooldowns(dt: number): void {
    for (const id of SPELL_ORDER) {
      const rem = this.cooldowns.get(id) ?? 0;
      if (rem > 0) {
        this.cooldowns.set(id, Math.max(0, rem - dt));
      }
    }
  }

  private isSpellActive(id: SpellId): boolean {
    switch (id) {
      case 'raincloud':
        return this.rainclouds.length > 0;
      case 'blink':
        return this.blinkGhosts.length > 0;
      case 'fireball':
        return this.fireballs.length > 0;
      case 'lantern_wisp':
        return this.activeWisp !== null;
      case 'rapid_bloom':
        return this.expandingRings.some((r) => r.kind === 'rapid_bloom');
      case 'frost_nova':
        return this.frozenTiles.size > 0;
    }
  }

  private normalizeAim(
    aimDirX: number,
    aimDirZ: number,
    player: PlayerState
  ): { dirX: number; dirZ: number } {
    const len = Math.hypot(aimDirX, aimDirZ);
    if (len > 0.001) {
      return { dirX: aimDirX / len, dirZ: aimDirZ / len };
    }
    const faceLen = Math.hypot(player.facingX, player.facingZ);
    if (faceLen > 0.001) {
      return { dirX: player.facingX / faceLen, dirZ: player.facingZ / faceLen };
    }
    return { dirX: 0, dirZ: 1 };
  }

  // ─── 1. Raincloud Summon (Z) ───────────────────────────────────────────────

  private spawnRaincloud(
    player: PlayerState,
    dirX: number,
    dirZ: number,
    elapsed: number,
    hooks: MagicWorldHooks
  ): void {
    const cfg = phase2Config.spells.raincloud;
    const targetX = player.x + dirX * 2.2;
    const targetZ = player.z + dirZ * 2.2;
    const cx = Math.floor(targetX);
    const cz = Math.floor(targetZ);
    const centerX = cx + 0.5;
    const centerZ = cz + 0.5;
    const groundY = Math.max(WATER_LEVEL, hooks.getElevationAt(centerX, centerZ));
    const baseY = groundY + 2.8;

    const group = new THREE.Group();
    group.position.set(centerX, baseY, centerZ);

    const puffSpecs: Array<{ x: number; y: number; z: number; r: number; tint: string }> = [
      { x: 0, y: 0.14, z: 0, r: 0.68, tint: '#d8eeff' },
      { x: -0.58, y: 0.02, z: 0.12, r: 0.52, tint: '#b8dbf7' },
      { x: 0.6, y: 0.04, z: -0.1, r: 0.54, tint: '#c4e3fc' },
      { x: -0.22, y: 0.06, z: -0.46, r: 0.48, tint: '#a4cde8' },
      { x: 0.25, y: 0.05, z: 0.46, r: 0.46, tint: '#b2d8f5' },
      { x: -0.82, y: -0.06, z: -0.18, r: 0.36, tint: '#9bc4e2' },
      { x: 0.84, y: -0.05, z: 0.22, r: 0.38, tint: '#a9d1ee' },
    ];

    const puffMats: THREE.MeshStandardMaterial[] = [];
    for (const p of puffSpecs) {
      const geo = new THREE.SphereGeometry(p.r, 12, 10);
      const mat = new THREE.MeshStandardMaterial({
        color: p.tint,
        emissive: cfg.color,
        emissiveIntensity: 0.24,
        roughness: 0.88,
        metalness: 0.02,
        transparent: true,
        opacity: 0.92,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(p.x, p.y, p.z);
      mesh.scale.set(1.15, 0.78, 1.05);
      mesh.castShadow = true;
      group.add(mesh);
      puffMats.push(mat);
    }

    const light = new THREE.PointLight(cfg.color, 2.2, 8.5);
    light.position.set(0, -0.35, 0);
    group.add(light);

    const dropCount = 34;
    const rainPositions = new Float32Array(dropCount * 6);
    const spread = cfg.radiusTiles * 1.6 + 0.6;
    for (let i = 0; i < dropCount; i++) {
      const rx = (Math.random() - 0.5) * spread;
      const ry = -0.25 - Math.random() * 2.5;
      const rz = (Math.random() - 0.5) * spread;
      this.setCloudDropSegment(rainPositions, i, rx, ry, rz);
    }
    const rainGeometry = new THREE.BufferGeometry();
    rainGeometry.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: cfg.color,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const rainLines = new THREE.LineSegments(rainGeometry, rainMat);
    group.add(rainLines);

    this.scene.add(group);
    hooks.waterArea(cx, cz, cfg.radiusTiles, elapsed);
    hooks.triggerPlayerBounce(0.14);
    this.particles.spawnBurst(centerX, baseY, centerZ, 12, cfg.color, 1.8, 0.8, 1.5, 1.35);

    this.rainclouds.push({
      group,
      light,
      puffMats,
      rainPositions,
      rainGeometry,
      rainMat,
      cx,
      cz,
      centerX,
      centerZ,
      baseY,
      radiusTiles: cfg.radiusTiles,
      remaining: cfg.durationSec,
      totalDuration: cfg.durationSec,
      waterTimer: 0,
      rippleTimer: 0,
    });
  }

  private setCloudDropSegment(
    arr: Float32Array,
    index: number,
    x: number,
    y: number,
    z: number
  ): void {
    const idx = index * 6;
    arr[idx] = x;
    arr[idx + 1] = y;
    arr[idx + 2] = z;
    arr[idx + 3] = x - 0.05;
    arr[idx + 4] = y - 0.36;
    arr[idx + 5] = z + 0.03;
  }

  private updateRainclouds(dt: number, elapsed: number, hooks: MagicWorldHooks): void {
    const waterInterval = phase2Config.farming.rainAutoWaterIntervalSec;
    for (let i = this.rainclouds.length - 1; i >= 0; i--) {
      const cloud = this.rainclouds[i];
      cloud.remaining -= dt;
      if (cloud.remaining <= 0) {
        this.disposeObject3D(cloud.group);
        this.rainclouds.splice(i, 1);
        continue;
      }

      const age = cloud.totalDuration - cloud.remaining;
      const fadeIn = Math.min(1, age / 0.35);
      const fadeOut = Math.min(1, cloud.remaining / 0.65);
      const alpha = fadeIn * fadeOut;

      cloud.group.position.y = cloud.baseY + Math.sin(elapsed * 2.4 + i) * 0.1;
      cloud.group.scale.setScalar(0.85 + 0.15 * fadeIn);
      cloud.light.intensity = 2.2 * alpha;
      cloud.rainMat.opacity = 0.78 * alpha;
      for (const mat of cloud.puffMats) {
        mat.opacity = 0.92 * alpha;
      }

      const spread = cloud.radiusTiles * 1.6 + 0.6;
      const dropCount = cloud.rainPositions.length / 6;
      for (let d = 0; d < dropCount; d++) {
        const idx = d * 6;
        let rx = cloud.rainPositions[idx] - dt * 0.85;
        let ry = cloud.rainPositions[idx + 1] - dt * 6.8;
        let rz = cloud.rainPositions[idx + 2] + dt * 0.45;
        if (ry < -2.7) {
          rx = (Math.random() - 0.5) * spread;
          ry = -0.2 - Math.random() * 0.35;
          rz = (Math.random() - 0.5) * spread;
        }
        this.setCloudDropSegment(cloud.rainPositions, d, rx, ry, rz);
      }
      cloud.rainGeometry.attributes.position.needsUpdate = true;

      cloud.waterTimer += dt;
      if (cloud.waterTimer >= waterInterval) {
        cloud.waterTimer -= waterInterval;
        hooks.waterArea(cloud.cx, cloud.cz, cloud.radiusTiles, elapsed);
      }

      cloud.rippleTimer += dt;
      if (cloud.rippleTimer >= 0.35) {
        cloud.rippleTimer = 0;
        const rx = cloud.centerX + (Math.random() - 0.5) * spread;
        const rz = cloud.centerZ + (Math.random() - 0.5) * spread;
        if (hooks.getWaterDepthAt(rx, rz) > 0.01 && !this.isFrozenWater(rx, rz)) {
          this.water.addRipple(rx, rz, 0.45);
        }
      }
    }
  }

  // ─── 2. Blink Step (X) ─────────────────────────────────────────────────────

  private executeBlink(
    player: PlayerState,
    dirX: number,
    dirZ: number,
    hooks: MagicWorldHooks
  ): void {
    const cfg = phase2Config.spells.blink;
    const startX = player.x;
    const startY = player.y;
    const startZ = player.z;

    const stepSize = 0.25;
    let destX = startX;
    let destZ = startZ;

    for (let dist = cfg.dashDistance; dist > 0.1; dist -= stepSize) {
      const tx = startX + dirX * dist;
      const tz = startZ + dirZ * dist;
      const frozen = this.isFrozenWater(tx, tz);
      const waterDepth = hooks.getWaterDepthAt(tx, tz);
      const deepUnfrozen = waterDepth > 0.35 && !frozen;
      if (!deepUnfrozen && (hooks.isWalkableTile(tx, tz) || frozen)) {
        destX = tx;
        destZ = tz;
        break;
      }
    }

    const destY = Math.max(WATER_LEVEL, hooks.getElevationAt(destX, destZ));
    player.x = destX;
    player.z = destZ;
    player.y = destY;
    hooks.triggerPlayerBounce(0.28);

    if (hooks.getWaterDepthAt(destX, destZ) > 0.01 && !this.isFrozenWater(destX, destZ)) {
      this.water.addRipple(destX, destZ, 0.85);
    }

    // Origin & destination starlight particle bursts
    this.particles.spawnBurst(startX, startY + 0.55, startZ, 18, cfg.color, 3.2, 2.8, 4.8, 1.6);
    this.particles.spawnBurst(startX, startY + 0.45, startZ, 10, '#78f7ff', 2.4, 2.2, 4.2, 1.5);
    this.particles.spawnBurst(destX, destY + 0.55, destZ, 22, '#78f7ff', 3.6, 3.0, 4.5, 1.7);
    this.particles.spawnBurst(destX, destY + 0.55, destZ, 14, cfg.color, 2.9, 2.5, 4.8, 1.6);

    // Glowing lavender-cyan afterimage ghost sprites along the dash path
    const ghostCount = 4;
    const ghostLifetime = 0.42;
    for (let i = 0; i < ghostCount; i++) {
      const t = i / ghostCount;
      const gx = startX + (destX - startX) * t;
      const gz = startZ + (destZ - startZ) * t;
      const gy = startY + (destY - startY) * t;
      const color = i % 2 === 0 ? cfg.color : '#78f7ff';
      const baseScale = 0.85 + t * 0.2;

      const geo = new THREE.PlaneGeometry(0.9, 1.35);
      geo.translate(0, 0.68, 0);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(1.45),
        transparent: true,
        opacity: 0.72 * (1 - t * 0.25),
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(gx, gy + 0.04, gz);
      mesh.rotation.x = -0.22;
      mesh.scale.setScalar(baseScale);
      this.scene.add(mesh);

      this.blinkGhosts.push({
        mesh,
        material: mat,
        remaining: ghostLifetime * (0.75 + t * 0.25),
        totalDuration: ghostLifetime,
        baseScale,
      });
    }
  }

  private updateBlinkGhosts(dt: number): void {
    for (let i = this.blinkGhosts.length - 1; i >= 0; i--) {
      const ghost = this.blinkGhosts[i];
      ghost.remaining -= dt;
      if (ghost.remaining <= 0) {
        this.disposeObject3D(ghost.mesh);
        this.blinkGhosts.splice(i, 1);
        continue;
      }
      const ratio = ghost.remaining / ghost.totalDuration;
      ghost.material.opacity = 0.72 * ratio;
      ghost.mesh.scale.set(
        ghost.baseScale * (0.75 + 0.25 * ratio),
        ghost.baseScale * (0.9 + 0.15 * ratio),
        1
      );
    }
  }

  // ─── 3. Hearth Fireball (V) ────────────────────────────────────────────────

  private spawnFireball(
    player: PlayerState,
    dirX: number,
    dirZ: number,
    hooks: MagicWorldHooks
  ): void {
    const cfg = phase2Config.spells.fireball;
    const startX = player.x + dirX * 0.55;
    const startZ = player.z + dirZ * 0.55;
    const startY = Math.max(WATER_LEVEL + 0.35, hooks.getElevationAt(startX, startZ) + 0.7);

    const group = new THREE.Group();
    group.position.set(startX, startY, startZ);

    const coreGeo = new THREE.SphereGeometry(0.21, 12, 10);
    const coreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffbe55').multiplyScalar(2.1),
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);

    const haloGeo = new THREE.SphereGeometry(0.34, 12, 10);
    const haloMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(cfg.color).multiplyScalar(1.35),
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);

    const light = new THREE.PointLight(cfg.color, 3.8, 9.0);
    group.add(coreMesh, haloMesh, light);
    this.scene.add(group);

    hooks.triggerPlayerBounce(0.16);

    this.fireballs.push({
      group,
      light,
      x: startX,
      z: startZ,
      dirX,
      dirZ,
      traveled: 0,
      maxRange: cfg.maxRange,
      speed: cfg.speed,
      cookRadius: cfg.cookRadius,
      color: cfg.color,
      trailTimer: 0,
    });
  }

  private updateFireballs(dt: number, hooks: MagicWorldHooks): void {
    for (let i = this.fireballs.length - 1; i >= 0; i--) {
      const fb = this.fireballs[i];
      const step = fb.speed * dt;
      fb.x += fb.dirX * step;
      fb.z += fb.dirZ * step;
      fb.traveled += step;

      const groundY = hooks.getElevationAt(fb.x, fb.z);
      const flightY = Math.max(WATER_LEVEL + 0.35, groundY + 0.65);
      fb.group.position.set(fb.x, flightY, fb.z);
      fb.group.rotation.y += dt * 10;

      fb.trailTimer += dt;
      if (fb.trailTimer >= 0.035) {
        fb.trailTimer = 0;
        this.particles.spawnBurst(fb.x, flightY, fb.z, 3, fb.color, 1.4, 1.2, 2.5, 1.6);
        this.particles.spawnBurst(fb.x, flightY, fb.z, 2, '#ffe066', 0.9, 1.5, 1.8, 1.8);
      }

      const hitObstacle =
        fb.traveled > 0.65 &&
        hooks.getWaterDepthAt(fb.x, fb.z) <= 0.01 &&
        !hooks.isWalkableTile(fb.x, fb.z);
      const cookedInFlight =
        fb.traveled > 0.45 ? hooks.cookNearbyItems(fb.x, fb.z, fb.cookRadius * 0.5) : 0;

      if (fb.traveled >= fb.maxRange || hitObstacle || cookedInFlight > 0) {
        this.detonateFireball(fb, flightY, hooks);
        this.disposeObject3D(fb.group);
        this.fireballs.splice(i, 1);
      }
    }
  }

  private detonateFireball(fb: FireballEffect, y: number, hooks: MagicWorldHooks): void {
    const solarFlare = hooks.hasSkill?.('solar_flare') ?? false;
    const dmg = solarFlare ? 78 : 42;
    const blastRadius = solarFlare ? fb.cookRadius * 1.45 : fb.cookRadius;
    hooks.cookNearbyItems(fb.x, fb.z, blastRadius);
    hooks.damageBossesNear?.(fb.x, fb.z, blastRadius + 0.8, dmg, 0);
    hooks.addShake(solarFlare ? 0.3 : 0.22);

    this.particles.spawnBurst(fb.x, y, fb.z, solarFlare ? 36 : 26, fb.color, 4.4, 3.4, 7.5, 1.75);
    this.particles.spawnBurst(fb.x, y, fb.z, 18, '#ffe270', 3.4, 3.8, 6.2, 1.9);

    if (hooks.getWaterDepthAt(fb.x, fb.z) > 0.01 && !this.isFrozenWater(fb.x, fb.z)) {
      this.water.addRipple(fb.x, fb.z, 1.1);
    }

    this.spawnExpandingRing(
      'fireball_burst',
      fb.x,
      Math.max(WATER_LEVEL, hooks.getElevationAt(fb.x, fb.z)) + 0.08,
      fb.z,
      fb.color,
      '#ffe270',
      0.3,
      blastRadius,
      0.42
    );
  }

  // ─── 4. Lantern Wisp (B) ───────────────────────────────────────────────────

  private spawnOrRefreshWisp(player: PlayerState): void {
    const cfg = phase2Config.spells.lantern_wisp;
    if (this.activeWisp) {
      this.activeWisp.remaining = cfg.durationSec;
      this.activeWisp.totalDuration = cfg.durationSec;
      this.activeWisp.light.intensity = cfg.lightIntensity;
      this.particles.spawnBurst(
        this.activeWisp.x,
        this.activeWisp.y,
        this.activeWisp.z,
        14,
        cfg.color,
        2.2,
        1.6,
        2.0,
        1.6
      );
      return;
    }

    const startX = player.x + 1.05;
    const startY = player.y + 1.6;
    const startZ = player.z;

    const group = new THREE.Group();
    group.position.set(startX, startY, startZ);

    const coreGeo = new THREE.SphereGeometry(0.14, 12, 10);
    const coreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#fff5b8').multiplyScalar(2.0),
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);

    const haloGeo = new THREE.SphereGeometry(0.25, 12, 10);
    const haloMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#5ef2d6').multiplyScalar(1.35),
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);

    const ringGeo = new THREE.RingGeometry(0.24, 0.3, 20);
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(cfg.color).multiplyScalar(1.5),
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.rotation.x = Math.PI / 2.6;

    const light = new THREE.PointLight(cfg.color, cfg.lightIntensity, 13.0);
    group.add(coreMesh, haloMesh, ringMesh, light);
    this.scene.add(group);

    this.particles.spawnBurst(startX, startY, startZ, 16, cfg.color, 2.2, 1.8, 2.2, 1.6);

    this.activeWisp = {
      group,
      coreMesh,
      haloMesh,
      ringMesh,
      haloMat,
      ringMat,
      light,
      baseIntensity: cfg.lightIntensity,
      remaining: cfg.durationSec,
      totalDuration: cfg.durationSec,
      angle: 0,
      sparkleTimer: 0,
      x: startX,
      y: startY,
      z: startZ,
    };
  }

  private updateWisp(dt: number, elapsed: number, player: PlayerState): void {
    const wisp = this.activeWisp;
    if (!wisp) return;

    wisp.remaining -= dt;
    if (wisp.remaining <= 0) {
      this.particles.spawnBurst(wisp.x, wisp.y, wisp.z, 12, '#ffe270', 1.8, 1.5, 2.0, 1.5);
      this.disposeObject3D(wisp.group);
      this.activeWisp = null;
      return;
    }

    wisp.angle += dt * 1.9;
    const orbitRadius = 1.05;
    const targetX = player.x + Math.cos(wisp.angle) * orbitRadius;
    const targetY = player.y + 1.6 + Math.sin(elapsed * 3.1) * 0.16;
    const targetZ = player.z + Math.sin(wisp.angle) * orbitRadius;

    const follow = 1 - Math.exp(-dt * 9.0);
    wisp.x += (targetX - wisp.x) * follow;
    wisp.y += (targetY - wisp.y) * follow;
    wisp.z += (targetZ - wisp.z) * follow;
    wisp.group.position.set(wisp.x, wisp.y, wisp.z);

    wisp.ringMesh.rotation.z += dt * 2.6;
    const pulse = 0.92 + 0.12 * Math.sin(elapsed * 5.2);
    const fadeOut = Math.min(1, wisp.remaining / 1.5);
    wisp.coreMesh.scale.setScalar(pulse * fadeOut);
    wisp.haloMesh.scale.setScalar((1.0 + 0.18 * Math.sin(elapsed * 4.0)) * fadeOut);
    wisp.haloMat.opacity = 0.45 * fadeOut;
    wisp.ringMat.opacity = 0.72 * fadeOut;
    wisp.light.intensity = wisp.baseIntensity * fadeOut * (0.95 + 0.08 * Math.sin(elapsed * 6.0));

    wisp.sparkleTimer += dt;
    if (wisp.sparkleTimer >= 0.11) {
      wisp.sparkleTimer = 0;
      const color = Math.random() > 0.45 ? '#ffe270' : '#5ef2d6';
      this.particles.spawnBurst(wisp.x, wisp.y, wisp.z, 2, color, 0.75, 0.65, 1.0, 1.65);
    }
  }

  // ─── 5. Rapid Bloom (N) ────────────────────────────────────────────────────

  private triggerRapidBloom(
    player: PlayerState,
    elapsed: number,
    hooks: MagicWorldHooks
  ): void {
    const cfg = phase2Config.spells.rapid_bloom;
    const bountiful = hooks.hasSkill?.('bountiful_earth') ?? false;
    const radius = bountiful ? 7 : cfg.radiusTiles;
    const stages = bountiful ? 2 : cfg.stagesGained;
    const cx = Math.floor(player.x);
    const cz = Math.floor(player.z);

    hooks.advanceCrops(cx, cz, radius, stages, elapsed);
    hooks.triggerPlayerBounce(0.22);

    this.spawnExpandingRing(
      'rapid_bloom',
      player.x,
      player.y + 0.09,
      player.z,
      cfg.color,
      '#ffe270',
      0.45,
      radius + 0.85,
      0.85
    );

    const sparklePoints = 14;
    for (let i = 0; i < sparklePoints; i++) {
      const a = (i / sparklePoints) * Math.PI * 2;
      const r = 0.8 + (i % 3) * 0.9;
      const sx = player.x + Math.cos(a) * r;
      const sz = player.z + Math.sin(a) * r;
      const sy = Math.max(WATER_LEVEL, hooks.getElevationAt(sx, sz)) + 0.25;
      const col = i % 2 === 0 ? cfg.color : '#ffe270';
      this.particles.spawnBurst(sx, sy, sz, 4, col, 1.6, 2.8, 3.2, 1.65);
    }
  }

  // ─── 6. Frost Nova (G) ─────────────────────────────────────────────────────

  private triggerFrostNova(
    player: PlayerState,
    elapsed: number,
    hooks: MagicWorldHooks
  ): void {
    const cfg = phase2Config.spells.frost_nova;
    const hasReach = hooks.hasSkill?.('frost_reach') ?? false;
    const hasPerma = hooks.hasSkill?.('permafrost') ?? false;
    const cx = Math.floor(player.x);
    const cz = Math.floor(player.z);
    const r = hasReach ? 6 : cfg.radiusTiles;
    const rSq = r * r + 0.5;
    const expiresAt = elapsed + (hasPerma ? 60 : cfg.freezeDurationSec);

    hooks.damageBossesNear?.(player.x, player.z, r + 1.2, hasReach ? 45 : 25, hasPerma ? 7.0 : 3.5);
    hooks.addShake(0.16);
    hooks.triggerPlayerBounce(0.2);

    this.spawnExpandingRing(
      'frost_nova',
      player.x,
      player.y + 0.09,
      player.z,
      cfg.color,
      '#e0fbff',
      0.45,
      r + 0.85,
      0.75
    );

    this.particles.spawnBurst(player.x, player.y + 0.4, player.z, 26, cfg.color, 4.2, 2.6, 5.2, 1.6);
    this.particles.spawnBurst(player.x, player.y + 0.4, player.z, 14, '#e6fcff', 3.4, 3.1, 4.6, 1.7);

    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dz * dz > rSq) continue;
        const tx = cx + dx;
        const tz = cz + dz;
        const centerX = tx + 0.5;
        const centerZ = tz + 0.5;

        if (hooks.getWaterDepthAt(centerX, centerZ) <= 0.01) continue;

        const key = `${tx},${tz}`;
        const existing = this.frozenTiles.get(key);
        if (existing) {
          existing.spawnedAt = elapsed;
          existing.expiresAt = expiresAt;
          existing.material.opacity = 0.82;
          existing.mesh.scale.set(1, 1, 1);
          continue;
        }

        const geo = new THREE.BoxGeometry(0.98, 0.07, 0.98);
        const mat = new THREE.MeshStandardMaterial({
          color: '#a8f0ff',
          emissive: cfg.color,
          emissiveIntensity: 0.42,
          roughness: 0.14,
          metalness: 0.12,
          transparent: true,
          opacity: 0.82,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(centerX, WATER_LEVEL + 0.02, centerZ);
        mesh.receiveShadow = true;
        this.scene.add(mesh);
        this.water.addRipple(centerX, centerZ, 0.6);

        this.frozenTiles.set(key, {
          key,
          wx: tx,
          wz: tz,
          mesh,
          material: mat,
          spawnedAt: elapsed,
          expiresAt,
        });
      }
    }
  }

  /** ULTIMATE: Freeze Entire Biome — flash-freezes all water in a massive 18-tile radius for 45s! */
  castBiomeFreeze(player: PlayerState, elapsed: number, hooks: MagicWorldHooks): void {
    const cx = Math.floor(player.x);
    const cz = Math.floor(player.z);
    const r = 18;
    const expiresAt = elapsed + 45;
    hooks.addShake(0.36);
    hooks.triggerPlayerBounce(0.32);

    this.spawnExpandingRing('frost_nova', player.x, player.y + 0.12, player.z, '#8ae8ff', '#ffffff', 0.8, 19, 1.4);
    this.particles.spawnBurst(player.x, player.y + 0.8, player.z, 55, '#a8f4ff', 7.5, 4.5, 4.5, 2.0);

    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dz * dz > r * r) continue;
        const tx = cx + dx;
        const tz = cz + dz;
        if (hooks.getWaterDepthAt(tx + 0.5, tz + 0.5) <= 0.01) continue;
        const key = `${tx},${tz}`;
        const existing = this.frozenTiles.get(key);
        if (existing) {
          existing.expiresAt = expiresAt;
          existing.material.opacity = 0.88;
          continue;
        }
        const geo = new THREE.BoxGeometry(0.98, 0.07, 0.98);
        const mat = new THREE.MeshStandardMaterial({
          color: '#b8f4ff',
          emissive: '#7ce8ff',
          emissiveIntensity: 0.55,
          roughness: 0.12,
          metalness: 0.12,
          transparent: true,
          opacity: 0.88,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(tx + 0.5, WATER_LEVEL + 0.04, tz + 0.5);
        mesh.receiveShadow = true;
        this.scene.add(mesh);
        this.frozenTiles.set(key, { key, wx: tx, wz: tz, mesh, material: mat, spawnedAt: elapsed, expiresAt });
      }
    }
  }

  /** ULTIMATE: Meteor Shower — calls down 7 blazing arcane meteors obliterating nearby bosses! */
  castMeteorShower(player: PlayerState, hooks: MagicWorldHooks): void {
    hooks.addShake(0.4);
    hooks.triggerPlayerBounce(0.32);
    for (let i = 0; i < 7; i++) {
      const angle = (i / 7) * Math.PI * 2 + Math.random() * 0.4;
      const dist = 2.0 + Math.random() * 6.5;
      const mx = player.x + Math.cos(angle) * dist;
      const mz = player.z + Math.sin(angle) * dist;
      const my = Math.max(WATER_LEVEL, hooks.getElevationAt(mx, mz)) + 0.1;

      hooks.damageBossesNear?.(mx, mz, 4.2, 95, 0);
      hooks.cookNearbyItems(mx, mz, 3.0);
      this.spawnExpandingRing('fireball_burst', mx, my, mz, '#ff7a33', '#ffe270', 0.4, 3.6, 0.65);
      this.particles.spawnBurst(mx, my + 0.5, mz, 22, '#ff8b3d', 5.2, 4.8, 7.2, 2.0);
      this.particles.spawnBurst(mx, my + 0.5, mz, 12, '#c88aff', 4.0, 5.2, 6.0, 2.0);
    }
  }

  private updateFrozenTiles(elapsed: number): void {
    const fadeWindowSec = 2.5;
    for (const [key, tile] of this.frozenTiles.entries()) {
      const rem = tile.expiresAt - elapsed;
      if (rem <= 0) {
        this.water.addRipple(tile.wx + 0.5, tile.wz + 0.5, 0.4);
        this.disposeObject3D(tile.mesh);
        this.frozenTiles.delete(key);
        continue;
      }

      const age = elapsed - tile.spawnedAt;
      if (age < 0.22) {
        const pop = Math.min(1, age / 0.22);
        tile.mesh.scale.set(0.6 + 0.4 * pop, 1, 0.6 + 0.4 * pop);
        tile.material.opacity = 0.82 * pop;
      } else if (rem < fadeWindowSec) {
        const fade = rem / fadeWindowSec;
        const pulse = 0.85 + 0.15 * Math.sin(elapsed * 9.0);
        tile.mesh.scale.set(0.9 + 0.1 * fade, 1, 0.9 + 0.1 * fade);
        tile.material.opacity = 0.82 * fade * pulse;
        tile.material.emissiveIntensity = 0.42 * fade;
      } else {
        tile.mesh.scale.set(1, 1, 1);
        tile.material.opacity = 0.82;
        tile.material.emissiveIntensity = 0.42;
      }
    }
  }

  // ─── Shared Expanding Ring VFX & Disposal ──────────────────────────────────

  private spawnExpandingRing(
    kind: ExpandingRingEffect['kind'],
    x: number,
    y: number,
    z: number,
    outerColor: string,
    innerColor: string,
    startScale: number,
    endScale: number,
    duration: number
  ): void {
    const group = new THREE.Group();
    group.position.set(x, y, z);

    const outerGeo = new THREE.RingGeometry(0.76, 1.0, 40);
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(outerColor).multiplyScalar(1.45),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const outerMesh = new THREE.Mesh(outerGeo, outerMat);

    const innerGeo = new THREE.RingGeometry(0.45, 0.64, 36);
    innerGeo.rotateX(-Math.PI / 2);
    const innerMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(innerColor).multiplyScalar(1.55),
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const innerMesh = new THREE.Mesh(innerGeo, innerMat);

    group.add(outerMesh, innerMesh);
    group.scale.setScalar(startScale);
    this.scene.add(group);

    this.expandingRings.push({
      kind,
      group,
      outerMat,
      innerMat,
      age: 0,
      duration,
      startScale,
      endScale,
      baseOpacityOuter: 0.9,
      baseOpacityInner: 0.72,
    });
  }

  private updateExpandingRings(dt: number): void {
    for (let i = this.expandingRings.length - 1; i >= 0; i--) {
      const ring = this.expandingRings[i];
      ring.age += dt;
      if (ring.age >= ring.duration) {
        this.disposeObject3D(ring.group);
        this.expandingRings.splice(i, 1);
        continue;
      }
      const t = ring.age / ring.duration;
      const eased = 1 - Math.pow(1 - t, 3);
      const scale = ring.startScale + (ring.endScale - ring.startScale) * eased;
      ring.group.scale.setScalar(scale);
      const fade = 1 - t;
      ring.outerMat.opacity = ring.baseOpacityOuter * fade;
      ring.innerMat.opacity = ring.baseOpacityInner * fade * fade;
    }
  }

  private disposeObject3D(root: THREE.Object3D): void {
    this.scene.remove(root);
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const lights = new Set<THREE.Light>();

    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
        if (obj.geometry) {
          geometries.add(obj.geometry);
        }
        const mat = obj.material;
        if (Array.isArray(mat)) {
          for (const m of mat) materials.add(m);
        } else if (mat) {
          materials.add(mat);
        }
      } else if (obj instanceof THREE.Light) {
        lights.add(obj);
      }
    });

    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    for (const light of lights) light.dispose();
  }
}
