import * as THREE from 'three';
import type { EventBus } from '../core/events';
import { clamp01 } from '../core/rng';
import {
  WATER_LEVEL,
  type BiomeId,
  type FishingSnapshot,
  type ProceduralItem,
  type RarityTier,
  type TimePhase,
  type WeatherKind,
} from '../core/types';
import type { LivingCodex } from '../items/Codex';
import type { Inventory } from '../items/Inventory';
import type { ItemGenerator } from '../items/ItemGenerator';
import type { NetSessionAdapter } from '../net/NetTypes';
import type { ParticleSystem } from '../render/ParticleSystem';
import type { WaterShaderController } from '../render/WaterShader';
import type { ChunkManager } from '../world/ChunkManager';

const RARITY_DIFFICULTY: Record<RarityTier, { speed: number; barSize: number; fillRate: number }> = {
  common: { speed: 0.42, barSize: 0.34, fillRate: 0.34 },
  uncommon: { speed: 0.56, barSize: 0.30, fillRate: 0.30 },
  rare: { speed: 0.72, barSize: 0.27, fillRate: 0.26 },
  epic: { speed: 0.88, barSize: 0.24, fillRate: 0.23 },
  mythic: { speed: 1.05, barSize: 0.22, fillRate: 0.20 },
};

/**
 * Full cozy interactive fishing system:
 * 1. Charge cast bar (determines cast distance & water depth)
 * 2. Parabolic bobber flight + 3D fishing line curve + water splash ripple
 * 3. Atmospheric nibble ripples -> Bite splash + chime + "!" indicator
 * 4. Responsive tension / reel sweet-spot minigame scaled by fish rarity
 * 5. Procedural catch pop-out -> Inventory + Living Codex + Celebration banner
 */
export class FishingSystem {
  readonly snapshot: FishingSnapshot = {
    phase: 'idle',
    charge: 0,
    bobberX: 0,
    bobberY: 0,
    bobberZ: 0,
    waterDepth: 0,
    biome: 'sunmeadow',
    fishPos: 0.5,
    barPos: 0.5,
    barSize: 0.32,
    progress: 0.2,
    tension: 0,
  };

  private readonly bobberGroup: THREE.Group;
  private readonly lineMesh: THREE.Line;
  private readonly linePositions: Float32Array;
  private readonly biteMarker: THREE.Mesh;

  private castOrigin = new THREE.Vector3();
  private castTarget = new THREE.Vector3();
  private castTimer = 0;
  private castDuration = 0.55;
  private chargeDir = 1;
  private waitTimer = 0;
  private nibbleTimer = 0;
  private biteWindow = 0;
  private caughtBannerTimer = 0;

  private pendingCatch: ProceduralItem | null = null;
  private fishTargetPos = 0.5;
  private fishMoveTimer = 0;
  private barVel = 0;
  private reelSoundCooldown = 0;

  private readonly events: EventBus;
  private readonly water: WaterShaderController;
  private readonly particles: ParticleSystem;
  private readonly itemGen: ItemGenerator;

  constructor(
    scene: THREE.Scene,
    events: EventBus,
    water: WaterShaderController,
    particles: ParticleSystem,
    itemGen: ItemGenerator
  ) {
    this.events = events;
    this.water = water;
    this.particles = particles;
    this.itemGen = itemGen;

    // 3D cozy red-and-white bobber
    this.bobberGroup = new THREE.Group();
    const topHalf = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: '#ff4f42', roughness: 0.35 })
    );
    const botHalf = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 10, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: '#fff8eb', roughness: 0.45 })
    );
    const pin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02, 0.02, 0.22, 6),
      new THREE.MeshBasicMaterial({ color: '#ffe57a' })
    );
    pin.position.y = 0.14;
    this.bobberGroup.add(topHalf, botHalf, pin);
    this.bobberGroup.visible = false;
    scene.add(this.bobberGroup);

    // Floating golden "!" ring above bobber on bite
    this.biteMarker = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.22, 0),
      new THREE.MeshBasicMaterial({ color: '#ffe066' })
    );
    this.biteMarker.position.y = 0.72;
    this.biteMarker.visible = false;
    this.bobberGroup.add(this.biteMarker);

    // Curved fishing line (16 segments)
    this.linePositions = new Float32Array(16 * 3);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(this.linePositions, 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: '#e8f6ff',
      transparent: true,
      opacity: 0.78,
    });
    this.lineMesh = new THREE.Line(lineGeo, lineMat);
    this.lineMesh.frustumCulled = false;
    this.lineMesh.visible = false;
    scene.add(this.lineMesh);
  }

  isBusy(): boolean {
    return this.snapshot.phase !== 'idle' && this.snapshot.phase !== 'caught';
  }

  beginCharge(): boolean {
    if (this.snapshot.phase !== 'idle' && this.snapshot.phase !== 'caught') return false;
    this.snapshot.phase = 'charging';
    this.snapshot.charge = 0.12;
    this.chargeDir = 1;
    this.snapshot.lastCatch = undefined;
    return true;
  }

  releaseCast(
    playerX: number,
    playerY: number,
    playerZ: number,
    aimDirX: number,
    aimDirZ: number,
    chunks: ChunkManager
  ): boolean {
    if (this.snapshot.phase !== 'charging') return false;

    const minDist = 2.0 + this.snapshot.charge * 1.4;
    const maxDist = 4.2 + this.snapshot.charge * 5.2;
    const target = chunks.findWaterTarget(playerX, playerZ, aimDirX, aimDirZ, minDist, maxDist);

    if (!target) {
      this.snapshot.phase = 'idle';
      this.events.emit('toast', {
        title: 'No Water in Range',
        subtitle: 'Walk toward the wooden dock or shoreline to cast your line.',
        accent: '#60b8ff',
      });
      return false;
    }

    this.castOrigin.set(playerX + aimDirX * 0.65, playerY + 1.35, playerZ + aimDirZ * 0.65);
    this.castTarget.set(target.x, WATER_LEVEL, target.z);
    this.snapshot.waterDepth = target.depth;
    this.snapshot.biome = target.biome;
    this.snapshot.phase = 'casting';
    this.castTimer = 0;
    this.castDuration = 0.42 + this.snapshot.charge * 0.25;

    this.bobberGroup.visible = true;
    this.lineMesh.visible = true;
    this.biteMarker.visible = false;
    this.events.emit('fish:cast', { x: target.x, z: target.z });
    return true;
  }

  /** Called on click/Space press during waiting, biting, or reeling */
  onActionPress(
    phase: TimePhase,
    weather: WeatherKind,
    luckBonus: number,
    hasLuckyCatch = false
  ): void {
    if (this.snapshot.phase === 'biting') {
      // Hooked! Roll the procedural fish/relic now so minigame difficulty matches its rarity
      this.pendingCatch = this.itemGen.generateFishCatch({
        biome: this.snapshot.biome,
        depth: this.snapshot.waterDepth,
        phase,
        weather,
        luckBonus,
      });
      const diff = RARITY_DIFFICULTY[this.pendingCatch.rarity];
      this.snapshot.fishRarity = this.pendingCatch.rarity;
      this.snapshot.phase = 'reeling';
      this.snapshot.fishPos = 0.5;
      this.snapshot.barPos = 0.48;
      this.snapshot.barSize = Math.min(0.46, diff.barSize * (hasLuckyCatch ? 1.28 : 1));
      this.snapshot.progress = 0.26;
      this.snapshot.tension = 0.08;
      this.barVel = 0;
      this.fishTargetPos = 0.35 + Math.random() * 0.4;
      this.fishMoveTimer = 0.65;
      this.biteMarker.visible = false;
      this.water.addRipple(this.snapshot.bobberX, this.snapshot.bobberZ, 1.35);
      this.particles.spawnBurst(this.snapshot.bobberX, WATER_LEVEL + 0.1, this.snapshot.bobberZ, 16, '#c2f3ff', 3.0, 3.6);
    } else if (this.snapshot.phase === 'waiting') {
      // Pulled line early -> cancel cleanly
      this.cancel('cancelled');
    }
  }

  cancel(reason: 'tension' | 'timeout' | 'cancelled' = 'cancelled'): void {
    if (this.snapshot.phase === 'idle') return;
    this.snapshot.phase = 'idle';
    this.pendingCatch = null;
    this.bobberGroup.visible = false;
    this.lineMesh.visible = false;
    this.biteMarker.visible = false;
    if (reason !== 'cancelled') {
      this.events.emit('fish:escaped', { reason });
    }
  }

  update(
    dt: number,
    elapsed: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    facingX: number,
    facingZ: number,
    isActionHeld: boolean,
    inventory: Inventory,
    codex: LivingCodex,
    net: NetSessionAdapter,
    onReelTick: (tension: number) => void
  ): void {
    if (this.snapshot.phase === 'caught') {
      this.caughtBannerTimer -= dt;
      if (this.caughtBannerTimer <= 0) {
        this.snapshot.phase = 'idle';
      }
      return;
    }

    if (this.snapshot.phase === 'idle') return;

    const rodTipX = playerX + facingX * 0.65;
    const rodTipY = playerY + 1.42;
    const rodTipZ = playerZ + facingZ * 0.65;

    if (this.snapshot.phase === 'charging') {
      this.snapshot.charge += this.chargeDir * dt * 1.15;
      if (this.snapshot.charge >= 1) {
        this.snapshot.charge = 1;
        this.chargeDir = -1;
      } else if (this.snapshot.charge <= 0.12) {
        this.snapshot.charge = 0.12;
        this.chargeDir = 1;
      }
      return;
    }

    if (this.snapshot.phase === 'casting') {
      this.castTimer += dt;
      const t = clamp01(this.castTimer / this.castDuration);
      const arc = Math.sin(t * Math.PI) * (1.8 + this.snapshot.charge * 1.6);
      this.snapshot.bobberX = THREE.MathUtils.lerp(this.castOrigin.x, this.castTarget.x, t);
      this.snapshot.bobberZ = THREE.MathUtils.lerp(this.castOrigin.z, this.castTarget.z, t);
      this.snapshot.bobberY = THREE.MathUtils.lerp(this.castOrigin.y, WATER_LEVEL, t) + arc;

      this.bobberGroup.position.set(this.snapshot.bobberX, this.snapshot.bobberY, this.snapshot.bobberZ);
      this.updateLineCurve(rodTipX, rodTipY, rodTipZ, this.snapshot.bobberX, this.snapshot.bobberY, this.snapshot.bobberZ, 0.35);

      if (t >= 1) {
        this.snapshot.phase = 'waiting';
        this.waitTimer = 1.8 + Math.random() * 2.6;
        this.nibbleTimer = 0.8 + Math.random() * 0.8;
        this.water.addRipple(this.snapshot.bobberX, this.snapshot.bobberZ, 1.15);
        this.particles.spawnBurst(this.snapshot.bobberX, WATER_LEVEL + 0.08, this.snapshot.bobberZ, 12, '#d8f6ff', 2.2, 2.8);
        this.events.emit('fish:splash', { x: this.snapshot.bobberX, z: this.snapshot.bobberZ, intensity: 0.9 });
      }
      return;
    }

    if (this.snapshot.phase === 'waiting') {
      this.waitTimer -= dt;
      this.nibbleTimer -= dt;
      const bob = Math.sin(elapsed * 3.4) * 0.05;
      this.snapshot.bobberY = WATER_LEVEL + bob;
      this.bobberGroup.position.set(this.snapshot.bobberX, this.snapshot.bobberY, this.snapshot.bobberZ);
      this.updateLineCurve(rodTipX, rodTipY, rodTipZ, this.snapshot.bobberX, this.snapshot.bobberY, this.snapshot.bobberZ, 0.55);

      if (this.nibbleTimer <= 0 && this.waitTimer > 0.35) {
        this.nibbleTimer = 1.1 + Math.random() * 1.1;
        this.water.addRipple(this.snapshot.bobberX, this.snapshot.bobberZ, 0.55);
      }

      if (this.waitTimer <= 0) {
        this.snapshot.phase = 'biting';
        this.biteWindow = 2.0;
        this.biteMarker.visible = true;
        this.water.addRipple(this.snapshot.bobberX, this.snapshot.bobberZ, 1.45);
        this.particles.spawnBurst(this.snapshot.bobberX, WATER_LEVEL + 0.1, this.snapshot.bobberZ, 18, '#fff4a8', 2.8, 3.8, 8.5, 1.6);
        this.events.emit('fish:bite', { x: this.snapshot.bobberX, z: this.snapshot.bobberZ });
      }
      return;
    }

    if (this.snapshot.phase === 'biting') {
      this.biteWindow -= dt;
      const plunge = -0.14 + Math.sin(elapsed * 26) * 0.07;
      this.snapshot.bobberY = WATER_LEVEL + plunge;
      this.bobberGroup.position.set(this.snapshot.bobberX, this.snapshot.bobberY, this.snapshot.bobberZ);
      this.biteMarker.rotation.y += dt * 6;
      this.biteMarker.scale.setScalar(1 + Math.sin(elapsed * 18) * 0.18);
      this.updateLineCurve(rodTipX, rodTipY, rodTipZ, this.snapshot.bobberX, this.snapshot.bobberY, this.snapshot.bobberZ, 0.15);

      if (this.biteWindow <= 0) {
        this.cancel('timeout');
      }
      return;
    }

    if (this.snapshot.phase === 'reeling' && this.pendingCatch) {
      const diff = RARITY_DIFFICULTY[this.pendingCatch.rarity];

      // Fish darting AI
      this.fishMoveTimer -= dt;
      if (this.fishMoveTimer <= 0) {
        this.fishMoveTimer = 0.55 + Math.random() * (1.0 - diff.speed * 0.38);
        this.fishTargetPos = 0.1 + Math.random() * 0.8;
      }
      const fishDelta = this.fishTargetPos - this.snapshot.fishPos;
      this.snapshot.fishPos += Math.sign(fishDelta) * Math.min(Math.abs(fishDelta), diff.speed * dt * 1.15);

      // Cozy Stardew-style momentum bar: hold action to raise, release to sink softly
      const accel = isActionHeld ? 2.55 : -2.15;
      this.barVel = Math.max(-1.25, Math.min(1.25, this.barVel + accel * dt));
      this.snapshot.barPos += this.barVel * dt;
      const halfBar = this.snapshot.barSize * 0.5;
      if (this.snapshot.barPos < halfBar) {
        this.snapshot.barPos = halfBar;
        this.barVel = Math.max(0, -this.barVel * 0.32);
      } else if (this.snapshot.barPos > 1 - halfBar) {
        this.snapshot.barPos = 1 - halfBar;
        this.barVel = Math.min(0, -this.barVel * 0.32);
      }

      const inZone = Math.abs(this.snapshot.fishPos - this.snapshot.barPos) <= halfBar + 0.03;
      if (inZone) {
        this.snapshot.progress = clamp01(this.snapshot.progress + diff.fillRate * dt);
        this.snapshot.tension = clamp01(this.snapshot.tension - 0.32 * dt);
      } else {
        this.snapshot.progress = clamp01(this.snapshot.progress - 0.13 * dt);
        this.snapshot.tension = clamp01(this.snapshot.tension + 0.24 * dt);
      }

      // Bobber struggles dynamically on water surface
      const struggleX = this.snapshot.bobberX + Math.sin(elapsed * 14) * 0.015;
      const struggleZ = this.snapshot.bobberZ + Math.cos(elapsed * 11) * 0.015;
      this.bobberGroup.position.set(struggleX, WATER_LEVEL - 0.06 + Math.sin(elapsed * 18) * 0.04, struggleZ);
      this.updateLineCurve(rodTipX, rodTipY, rodTipZ, struggleX, WATER_LEVEL, struggleZ, 0.04);

      this.reelSoundCooldown -= dt;
      if (this.reelSoundCooldown <= 0) {
        this.reelSoundCooldown = 0.13;
        onReelTick(this.snapshot.tension);
        if (Math.random() < 0.35) {
          this.water.addRipple(struggleX, struggleZ, 0.65);
        }
      }

      if (this.snapshot.tension >= 1) {
        this.cancel('tension');
        return;
      }

      if (this.snapshot.progress >= 1) {
        const caught = this.pendingCatch;
        this.pendingCatch = null;
        this.bobberGroup.visible = false;
        this.lineMesh.visible = false;
        this.biteMarker.visible = false;

        inventory.addItem(caught);
        const { entry, isNew } = codex.recordDiscovery(caught, net.playerName, this.snapshot.biome);
        net.broadcastItemPickup(caught.id, caught, this.snapshot.biome);
        if (isNew) {
          net.broadcastCodexDiscovery(entry);
          this.events.emit('codex:discovered', { entry });
        }

        this.particles.spawnBurst(playerX, playerY + 1.1, playerZ, 26, caught.accentColor, 3.4, 4.0, 7.0, 1.7);
        this.snapshot.lastCatch = caught;
        this.snapshot.phase = 'caught';
        this.caughtBannerTimer = 3.8;
        this.events.emit('fish:caught', { item: caught, isNewCodex: isNew });
      }
    }
  }

  private updateLineCurve(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    sag: number
  ): void {
    const segs = 15;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const drop = Math.sin(t * Math.PI) * sag;
      this.linePositions[i * 3] = x0 + (x1 - x0) * t;
      this.linePositions[i * 3 + 1] = y0 + (y1 - y0) * t - drop;
      this.linePositions[i * 3 + 2] = z0 + (z1 - z0) * t;
    }
    this.lineMesh.geometry.attributes.position.needsUpdate = true;
  }
}
