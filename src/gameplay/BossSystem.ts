import * as THREE from 'three';
import phase4Config from '../../data/phase4-config.json';
import type { EventBus } from '../core/events';
import type { BiomeId, BossId, BossSnapshot, PlayerState } from '../core/types';
import type { ItemGenerator } from '../items/ItemGenerator';
import type { ParticleSystem } from '../render/ParticleSystem';
import type { PixelArtAtlas } from '../render/PixelArtAtlas';
import type { ChunkManager } from '../world/ChunkManager';
import type { WorldItemManager } from './WorldItems';

type BossAIState = 'idle' | 'aggro' | 'telegraph' | 'attack' | 'cooldown' | 'respawning';
type BossAttackPattern = 'shockwave' | 'volley';

interface BossConfigEntry {
  id: BossId;
  name: string;
  title: string;
  biome: BiomeId;
  level: number;
  maxHp: number;
  x: number;
  z: number;
  speed: number;
  attackCooldown: number;
  attackDamage: number;
  xpReward: number;
  goldReward: number;
  apReward: number;
  accentColor: string;
  respawnSec: number;
}

interface BossRuntime {
  config: BossConfigEntry;
  state: BossAIState;
  hp: number;
  x: number;
  y: number;
  z: number;
  homeX: number;
  homeZ: number;
  patrolAngle: number;
  attackTimer: number;
  telegraphTimer: number;
  cooldownTimer: number;
  respawnRemaining: number;
  nextPattern: BossAttackPattern;
  chillTimer: number;
  chillParticleTimer: number;
  hitFlashTimer: number;
  recoilTimer: number;
  group: THREE.Group;
  sprite: THREE.Mesh;
  spriteMat: THREE.MeshStandardMaterial;
  auraLight: THREE.PointLight;
  crownGroup: THREE.Group;
  crownMat: THREE.MeshBasicMaterial;
  telegraphMesh: THREE.Mesh;
  telegraphMat: THREE.MeshBasicMaterial;
}

interface ShockwaveAttack {
  kind: 'shockwave';
  bossName: string;
  damage: number;
  accentColor: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  maxRadius: number;
  expandSpeed: number;
  hitPlayer: boolean;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
}

interface OrbAttack {
  kind: 'volley';
  bossName: string;
  damage: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  life: number;
  maxLife: number;
  trailTimer: number;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
}

type ActiveBossAttack = ShockwaveAttack | OrbAttack;

const AGGRO_RANGE = 13;
const LEASH_RANGE = 22;
const PATROL_RADIUS = 2.6;
const TELEGRAPH_DURATION = 0.78;
const HITBOX_FORGIVENESS = 1.2;
const CHILL_SPEED_MULTIPLIER = 0.55;
const HIT_FLASH_DURATION = 0.16;
const RECOIL_DURATION = 0.24;

/**
 * Manages all 6 Regional Boss guardians, their HD-2D billboard visuals,
 * cozy telegraphed AI state machines, shockwave/volley attacks, hit feedback,
 * freeze/chill integration, and Mythic Loot Fountain rewards.
 */
export class BossSystem {
  private readonly scene: THREE.Scene;
  private readonly atlas: PixelArtAtlas;
  private readonly events: EventBus;
  private readonly particles: ParticleSystem;
  private readonly itemGen: ItemGenerator;
  private readonly worldItems: WorldItemManager;

  private readonly bosses: BossRuntime[] = [];
  private readonly activeAttacks: ActiveBossAttack[] = [];

  private readonly sharedSpriteGeo: THREE.PlaneGeometry;
  private readonly sharedShadowGeo: THREE.PlaneGeometry;
  private readonly sharedShadowMat: THREE.MeshBasicMaterial;
  private readonly sharedCrownGeo: THREE.TorusGeometry;
  private readonly sharedCrownGemGeo: THREE.OctahedronGeometry;
  private readonly sharedTelegraphGeo: THREE.RingGeometry;
  private readonly sharedShockwaveGeo: THREE.RingGeometry;
  private readonly sharedOrbGeo: THREE.SphereGeometry;

  constructor(
    scene: THREE.Scene,
    atlas: PixelArtAtlas,
    events: EventBus,
    particles: ParticleSystem,
    itemGen: ItemGenerator,
    worldItems: WorldItemManager
  ) {
    this.scene = scene;
    this.atlas = atlas;
    this.events = events;
    this.particles = particles;
    this.itemGen = itemGen;
    this.worldItems = worldItems;

    this.sharedSpriteGeo = new THREE.PlaneGeometry(2.95, 3.2);
    this.sharedShadowGeo = new THREE.PlaneGeometry(2.6, 1.7);
    this.sharedShadowGeo.rotateX(-Math.PI / 2);
    this.sharedShadowMat = new THREE.MeshBasicMaterial({
      map: this.atlas.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    this.sharedCrownGeo = new THREE.TorusGeometry(0.72, 0.055, 8, 28);
    this.sharedCrownGemGeo = new THREE.OctahedronGeometry(0.11, 0);
    this.sharedTelegraphGeo = new THREE.RingGeometry(0.95, 1.22, 32);
    this.sharedTelegraphGeo.rotateX(-Math.PI / 2);
    this.sharedShockwaveGeo = new THREE.RingGeometry(0.78, 1.0, 36);
    this.sharedShockwaveGeo.rotateX(-Math.PI / 2);
    this.sharedOrbGeo = new THREE.SphereGeometry(0.32, 12, 10);

    const bossConfigs = phase4Config.bosses as BossConfigEntry[];
    for (let i = 0; i < bossConfigs.length; i++) {
      this.bosses.push(this.spawnBoss(bossConfigs[i], i));
    }
  }

  private spawnBoss(config: BossConfigEntry, index: number): BossRuntime {
    const group = new THREE.Group();
    group.position.set(config.x, 0, config.z);

    const tex = this.atlas.getBossTexture(config.id);
    const spriteMat = new THREE.MeshStandardMaterial({
      map: tex,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.65,
      emissive: new THREE.Color('#000000'),
      emissiveIntensity: 0,
    });
    const sprite = new THREE.Mesh(this.sharedSpriteGeo, spriteMat);
    sprite.position.y = 1.56;
    sprite.rotation.x = -0.22;
    sprite.castShadow = true;
    group.add(sprite);

    const shadow = new THREE.Mesh(this.sharedShadowGeo, this.sharedShadowMat);
    shadow.position.y = 0.04;
    shadow.renderOrder = 1;
    group.add(shadow);

    const auraLight = new THREE.PointLight(config.accentColor, 2.2, 10, 1.8);
    auraLight.position.set(0, 1.9, 0.4);
    group.add(auraLight);

    const crownGroup = new THREE.Group();
    crownGroup.position.set(0, 3.28, 0);
    const crownMat = new THREE.MeshBasicMaterial({
      color: config.accentColor,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const crownRing = new THREE.Mesh(this.sharedCrownGeo, crownMat);
    crownRing.rotation.x = Math.PI / 2 - 0.25;
    crownGroup.add(crownRing);

    for (let g = 0; g < 3; g++) {
      const angle = (g * Math.PI * 2) / 3;
      const gem = new THREE.Mesh(this.sharedCrownGemGeo, crownMat);
      gem.position.set(Math.cos(angle) * 0.72, 0.08, Math.sin(angle) * 0.72);
      crownGroup.add(gem);
    }
    group.add(crownGroup);

    const telegraphMat = new THREE.MeshBasicMaterial({
      color: config.accentColor,
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const telegraphMesh = new THREE.Mesh(this.sharedTelegraphGeo, telegraphMat);
    telegraphMesh.position.y = 0.08;
    telegraphMesh.visible = false;
    group.add(telegraphMesh);

    this.scene.add(group);

    return {
      config,
      state: 'idle',
      hp: config.maxHp,
      x: config.x,
      y: 0,
      z: config.z,
      homeX: config.x,
      homeZ: config.z,
      patrolAngle: index * 1.1,
      attackTimer: config.attackCooldown * 0.55,
      telegraphTimer: 0,
      cooldownTimer: 0,
      respawnRemaining: 0,
      nextPattern: index % 2 === 0 ? 'shockwave' : 'volley',
      chillTimer: 0,
      chillParticleTimer: 0,
      hitFlashTimer: 0,
      recoilTimer: 0,
      group,
      sprite,
      spriteMat,
      auraLight,
      crownGroup,
      crownMat,
      telegraphMesh,
      telegraphMat,
    };
  }

  /**
   * Damages all alive bosses within `radius` (+1.2m hitbox forgiveness).
   * Optionally applies `chillDuration` seconds of chill slow.
   * Returns the number of bosses hit.
   */
  damageBossesNear(
    x: number,
    z: number,
    radius: number,
    damage: number,
    chillDuration?: number
  ): number {
    const effectiveRadius = radius + HITBOX_FORGIVENESS;
    const rSq = effectiveRadius * effectiveRadius;
    let hits = 0;

    for (const boss of this.bosses) {
      if (boss.state === 'respawning' || boss.hp <= 0) continue;
      const dx = boss.x - x;
      const dz = boss.z - z;
      if (dx * dx + dz * dz > rSq) continue;

      this.applyHitToBoss(boss, damage, chillDuration);
      hits++;
    }

    return hits;
  }

  /**
   * Used by ULTIMATE: Freeze Entire Biome to chill and damage all active bosses.
   * Returns the number of bosses affected.
   */
  chillAllBosses(durationSec: number, damage: number): number {
    let affected = 0;
    for (const boss of this.bosses) {
      if (boss.state === 'respawning' || boss.hp <= 0) continue;
      this.applyHitToBoss(boss, damage, durationSec);
      affected++;
    }
    return affected;
  }

  getBossSnapshots(): BossSnapshot[] {
    return this.bosses.map((b) => this.toSnapshot(b));
  }

  getNearestActiveBoss(px: number, pz: number, maxRange = 16): BossSnapshot | null {
    let best: BossRuntime | null = null;
    let bestDistSq = maxRange * maxRange;

    for (const boss of this.bosses) {
      if (boss.state === 'respawning' || boss.hp <= 0) continue;
      const dx = boss.x - px;
      const dz = boss.z - pz;
      const dSq = dx * dx + dz * dz;
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        best = boss;
      }
    }

    return best ? this.toSnapshot(best) : null;
  }

  update(dt: number, elapsed: number, player: PlayerState, chunks: ChunkManager): void {
    const clampedDt = Math.min(dt, 0.1);

    for (const boss of this.bosses) {
      this.updateBoss(boss, clampedDt, elapsed, player, chunks);
    }

    this.updateAttacks(clampedDt, player);
  }

  private updateBoss(
    boss: BossRuntime,
    dt: number,
    elapsed: number,
    player: PlayerState,
    chunks: ChunkManager
  ): void {
    if (boss.state === 'respawning') {
      boss.respawnRemaining = Math.max(0, boss.respawnRemaining - dt);
      if (boss.respawnRemaining <= 0) {
        this.respawnBoss(boss, chunks);
      }
      return;
    }

    // Status timers
    if (boss.chillTimer > 0) {
      boss.chillTimer = Math.max(0, boss.chillTimer - dt);
      boss.chillParticleTimer -= dt;
      if (boss.chillParticleTimer <= 0) {
        boss.chillParticleTimer = 0.28;
        this.particles.spawnBurst(boss.x, boss.y + 1.5, boss.z, 3, '#88f0ff', 1.4, 1.8, 3.0, 1.5);
      }
    }
    if (boss.hitFlashTimer > 0) boss.hitFlashTimer = Math.max(0, boss.hitFlashTimer - dt);
    if (boss.recoilTimer > 0) boss.recoilTimer = Math.max(0, boss.recoilTimer - dt);

    const dxPlayer = player.x - boss.x;
    const dzPlayer = player.z - boss.z;
    const distToPlayer = Math.hypot(dxPlayer, dzPlayer);
    const distFromHome = Math.hypot(player.x - boss.homeX, player.z - boss.homeZ);
    const speedMult = boss.chillTimer > 0 ? CHILL_SPEED_MULTIPLIER : 1;

    switch (boss.state) {
      case 'idle': {
        boss.patrolAngle += dt * 0.55;
        const targetX = boss.homeX + Math.cos(boss.patrolAngle) * PATROL_RADIUS;
        const targetZ = boss.homeZ + Math.sin(boss.patrolAngle * 0.8) * PATROL_RADIUS;
        this.moveBossToward(boss, targetX, targetZ, boss.config.speed * 0.45 * speedMult, dt);

        if (boss.hp < boss.config.maxHp) {
          boss.hp = Math.min(boss.config.maxHp, boss.hp + boss.config.maxHp * 0.03 * dt);
        }

        if (distToPlayer <= AGGRO_RANGE) {
          boss.state = 'aggro';
          boss.attackTimer = Math.min(boss.config.attackCooldown * 0.5, 1.15);
        }
        break;
      }

      case 'aggro': {
        if (distToPlayer > LEASH_RANGE && distFromHome > LEASH_RANGE) {
          boss.state = 'idle';
          boss.telegraphMesh.visible = false;
          break;
        }

        if (distToPlayer > 2.5) {
          this.moveBossToward(boss, player.x, player.z, boss.config.speed * speedMult, dt);
        }

        boss.attackTimer -= dt;
        if (boss.attackTimer <= 0) {
          boss.state = 'telegraph';
          boss.telegraphTimer = TELEGRAPH_DURATION;
          boss.telegraphMesh.visible = true;
        }
        break;
      }

      case 'telegraph': {
        boss.telegraphTimer -= dt;
        const progress = 1 - Math.max(0, boss.telegraphTimer) / TELEGRAPH_DURATION;
        const pulseScale = 0.85 + progress * 1.45;
        boss.telegraphMesh.scale.set(pulseScale, 1, pulseScale);
        boss.telegraphMat.opacity = 0.45 + Math.sin(progress * Math.PI) * 0.45;

        if (boss.telegraphTimer <= 0) {
          boss.telegraphMesh.visible = false;
          boss.state = 'attack';
        }
        break;
      }

      case 'attack': {
        if (boss.nextPattern === 'shockwave') {
          this.spawnShockwave(boss);
          boss.nextPattern = 'volley';
        } else {
          this.spawnVolley(boss, player.x, player.z);
          boss.nextPattern = 'shockwave';
        }
        boss.state = 'cooldown';
        boss.cooldownTimer = boss.config.attackCooldown * (boss.chillTimer > 0 ? 1.25 : 1.0);
        break;
      }

      case 'cooldown': {
        // Gentle strafing advance while recovering from attack
        if (distToPlayer > 3.2) {
          this.moveBossToward(boss, player.x, player.z, boss.config.speed * 0.55 * speedMult, dt);
        }
        boss.cooldownTimer -= dt;
        if (boss.cooldownTimer <= 0) {
          boss.state = distToPlayer <= LEASH_RANGE ? 'aggro' : 'idle';
          boss.attackTimer = 0.35;
        }
        break;
      }
    }

    // Ground elevation & floating hover
    boss.y = chunks.getElevationAt(boss.x, boss.z);
    const hover = Math.sin(elapsed * 2.2 + boss.patrolAngle) * 0.14;
    boss.group.position.set(boss.x, boss.y, boss.z);
    boss.sprite.position.y = 1.56 + hover;

    // Facing flip on X when moving/aiming horizontally relative to player
    if (boss.state !== 'idle' && Math.abs(dxPlayer) > 0.25) {
      const signX = dxPlayer >= 0 ? 1 : -1;
      boss.sprite.scale.x = Math.abs(boss.sprite.scale.x) * signX;
    }

    // Squash-and-stretch recoil & telegraph anticipation
    let scaleX = 1;
    let scaleY = 1;
    if (boss.recoilTimer > 0) {
      const t = boss.recoilTimer / RECOIL_DURATION;
      const squash = Math.sin(t * Math.PI) * 0.22;
      scaleX = 1 + squash;
      scaleY = 1 - squash * 0.85;
    } else if (boss.state === 'telegraph') {
      const windUp = 1 - Math.max(0, boss.telegraphTimer) / TELEGRAPH_DURATION;
      scaleX = 1 - windUp * 0.08;
      scaleY = 1 + windUp * 0.12;
    } else {
      const breathe = Math.sin(elapsed * 3.0 + boss.patrolAngle) * 0.03;
      scaleX = 1 - breathe * 0.5;
      scaleY = 1 + breathe;
    }
    const facingSign = boss.sprite.scale.x < 0 ? -1 : 1;
    boss.sprite.scale.set(scaleX * facingSign, scaleY, 1);

    // Emissive visual state: crisp white/gold hit-flash > telegraph > chilled > idle
    if (boss.hitFlashTimer > 0) {
      boss.spriteMat.emissive.set('#fff3b0');
      boss.spriteMat.emissiveIntensity = 1.65;
    } else if (boss.state === 'telegraph') {
      boss.spriteMat.emissive.set(boss.config.accentColor);
      boss.spriteMat.emissiveIntensity = 0.75;
    } else if (boss.chillTimer > 0) {
      boss.spriteMat.emissive.set('#6eeeff');
      boss.spriteMat.emissiveIntensity = 0.65;
    } else {
      boss.spriteMat.emissive.set('#000000');
      boss.spriteMat.emissiveIntensity = 0;
    }

    // Orbiting biome crown & aura light pulse
    boss.crownGroup.position.y = 3.28 + hover * 1.15;
    boss.crownGroup.rotation.y += dt * (boss.chillTimer > 0 ? 0.8 : 1.75);
    boss.crownMat.color.set(boss.chillTimer > 0 ? '#7ceeff' : boss.config.accentColor);
    boss.auraLight.color.set(boss.chillTimer > 0 ? '#7ceeff' : boss.config.accentColor);
    boss.auraLight.intensity =
      boss.state === 'telegraph'
        ? 3.8 + Math.sin(elapsed * 18) * 0.8
        : 2.1 + Math.sin(elapsed * 3.2 + boss.patrolAngle) * 0.35;
  }

  private moveBossToward(
    boss: BossRuntime,
    targetX: number,
    targetZ: number,
    speed: number,
    dt: number
  ): void {
    const dx = targetX - boss.x;
    const dz = targetZ - boss.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) return;
    const step = Math.min(dist, speed * dt);
    boss.x += (dx / dist) * step;
    boss.z += (dz / dist) * step;
  }

  private spawnShockwave(boss: BossRuntime): void {
    const color = boss.chillTimer > 0 ? '#7ceeff' : boss.config.accentColor;
    const material = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.sharedShockwaveGeo, material);
    mesh.position.set(boss.x, boss.y + 0.14, boss.z);
    this.scene.add(mesh);

    this.particles.spawnBurst(boss.x, boss.y + 0.6, boss.z, 16, color, 4.2, 2.0, 5.0, 1.8);

    this.activeAttacks.push({
      kind: 'shockwave',
      bossName: boss.config.name,
      damage: boss.config.attackDamage,
      accentColor: color,
      x: boss.x,
      y: boss.y + 0.14,
      z: boss.z,
      radius: 0.9,
      maxRadius: 6.8 + boss.config.level * 0.35,
      expandSpeed: boss.chillTimer > 0 ? 3.8 : 5.2,
      hitPlayer: false,
      mesh,
      material,
    });
  }

  private spawnVolley(boss: BossRuntime, targetX: number, targetZ: number): void {
    const baseAngle = Math.atan2(targetZ - boss.z, targetX - boss.x);
    const offsets = [-0.34, 0, 0.34];
    const orbSpeed = boss.chillTimer > 0 ? 4.4 : 6.4;
    const color = boss.chillTimer > 0 ? '#7ceeff' : boss.config.accentColor;

    this.particles.spawnBurst(boss.x, boss.y + 1.4, boss.z, 12, color, 3.0, 2.4, 4.0, 1.7);

    for (const offset of offsets) {
      const angle = baseAngle + offset;
      const material = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sharedOrbGeo, material);
      mesh.position.set(boss.x, boss.y + 1.15, boss.z);
      this.scene.add(mesh);

      this.activeAttacks.push({
        kind: 'volley',
        bossName: boss.config.name,
        damage: boss.config.attackDamage,
        x: boss.x,
        y: boss.y + 1.15,
        z: boss.z,
        vx: Math.cos(angle) * orbSpeed,
        vz: Math.sin(angle) * orbSpeed,
        life: 0,
        maxLife: 2.35,
        trailTimer: 0,
        mesh,
        material,
      });
    }
  }

  private updateAttacks(dt: number, player: PlayerState): void {
    for (let i = this.activeAttacks.length - 1; i >= 0; i--) {
      const atk = this.activeAttacks[i];

      if (atk.kind === 'shockwave') {
        atk.radius += atk.expandSpeed * dt;
        atk.mesh.scale.set(atk.radius, 1, atk.radius);
        const progress = atk.radius / atk.maxRadius;
        atk.material.opacity = Math.max(0, (1 - progress) * 0.9);

        if (!atk.hitPlayer) {
          const distToPlayer = Math.hypot(player.x - atk.x, player.z - atk.z);
          if (Math.abs(distToPlayer - atk.radius) <= 0.68) {
            atk.hitPlayer = true;
            this.hitPlayerWithAttack(player, atk.bossName, atk.damage, atk.accentColor);
          }
        }

        if (atk.radius >= atk.maxRadius) {
          this.disposeAttackAt(i);
        }
      } else {
        atk.life += dt;
        atk.x += atk.vx * dt;
        atk.z += atk.vz * dt;
        atk.mesh.position.set(atk.x, atk.y + Math.sin(atk.life * 9) * 0.12, atk.z);
        const pulse = 0.92 + Math.sin(atk.life * 14) * 0.15;
        atk.mesh.scale.setScalar(pulse);

        atk.trailTimer -= dt;
        if (atk.trailTimer <= 0) {
          atk.trailTimer = 0.08;
          const colorHex = `#${atk.material.color.getHexString()}`;
          this.particles.spawnBurst(atk.x, atk.y, atk.z, 2, colorHex, 0.8, 0.6, 1.5, 1.6);
        }

        const distToPlayer = Math.hypot(player.x - atk.x, player.z - atk.z);
        if (distToPlayer <= 0.82) {
          const colorHex = `#${atk.material.color.getHexString()}`;
          this.hitPlayerWithAttack(player, atk.bossName, atk.damage, colorHex);
          this.disposeAttackAt(i);
          continue;
        }

        if (atk.life >= atk.maxLife) {
          this.disposeAttackAt(i);
        }
      }
    }
  }

  private hitPlayerWithAttack(
    player: PlayerState,
    bossName: string,
    manaDrain: number,
    colorHex: string
  ): void {
    // Cozy combat: boss attacks drain mana instead of killing the player
    player.mana = Math.max(0, player.mana - manaDrain);
    this.particles.spawnBurst(player.x, player.y + 0.9, player.z, 14, colorHex, 3.2, 2.8, 6.0, 1.8);
    this.events.emit('boss:playerHit', { bossName, manaDrain });
  }

  private disposeAttackAt(index: number): void {
    const atk = this.activeAttacks[index];
    this.scene.remove(atk.mesh);
    atk.material.dispose();
    this.activeAttacks.splice(index, 1);
  }

  private applyHitToBoss(boss: BossRuntime, damage: number, chillDuration?: number): void {
    const appliedDamage = Math.max(0, Math.round(damage));
    boss.hp = Math.max(0, boss.hp - appliedDamage);
    boss.hitFlashTimer = HIT_FLASH_DURATION;
    boss.recoilTimer = RECOIL_DURATION;

    if (chillDuration !== undefined && chillDuration > 0) {
      boss.chillTimer = Math.max(boss.chillTimer, chillDuration);
    }

    if (boss.state === 'idle') {
      boss.state = 'aggro';
      boss.attackTimer = 0.75;
    }

    this.particles.spawnBurst(
      boss.x,
      boss.y + 1.5,
      boss.z,
      14,
      chillDuration && chillDuration > 0 ? '#7ef0ff' : '#ffe680',
      3.5,
      3.2,
      7.0,
      1.85
    );

    this.events.emit('boss:damaged', {
      bossId: boss.config.id,
      damage: appliedDamage,
      remainingHp: boss.hp,
      x: boss.x,
      z: boss.z,
    });

    if (boss.hp <= 0) {
      this.defeatBoss(boss);
    }
  }

  private defeatBoss(boss: BossRuntime): void {
    boss.state = 'respawning';
    boss.respawnRemaining = boss.config.respawnSec;
    boss.chillTimer = 0;
    boss.hitFlashTimer = 0;
    boss.recoilTimer = 0;
    boss.telegraphMesh.visible = false;
    boss.group.visible = false;
    boss.auraLight.intensity = 0;

    // Dramatic defeat particle fireworks
    this.particles.spawnBurst(boss.x, boss.y + 1.6, boss.z, 34, boss.config.accentColor, 5.2, 4.8, 6.5, 2.0);
    this.particles.spawnBurst(boss.x, boss.y + 1.6, boss.z, 24, '#ffbe55', 4.4, 5.4, 7.0, 2.1);

    this.spawnMythicLootFountain(boss);

    this.events.emit('boss:defeated', {
      bossId: boss.config.id,
      name: boss.config.name,
      biome: boss.config.biome,
      xp: boss.config.xpReward,
      gold: boss.config.goldReward,
      ap: boss.config.apReward,
      x: boss.x,
      z: boss.z,
    });
  }

  private spawnMythicLootFountain(boss: BossRuntime): void {
    const lootCount = boss.config.level >= 4 ? 4 : 3;
    const luckBonus = 2.4 + boss.config.level * 0.25;

    for (let i = 0; i < lootCount; i++) {
      const angle = (i / lootCount) * Math.PI * 2 + Math.random() * 0.5;
      const launchSpeed = 2.2 + Math.random() * 1.4;
      const vx = Math.cos(angle) * launchSpeed;
      const vz = Math.sin(angle) * launchSpeed;
      const vy = 5.4 + Math.random() * 2.0;

      const item =
        i === 0
          ? this.itemGen.createLeyShard(boss.config.level >= 4 ? 2 : 1)
          : this.itemGen.generateForageItem(boss.config.biome, luckBonus);

      this.worldItems.spawnWorldItem(item, boss.x, boss.y + 0.5, boss.z, vx, vy, vz, 0.45);
    }
  }

  private respawnBoss(boss: BossRuntime, chunks: ChunkManager): void {
    boss.state = 'idle';
    boss.hp = boss.config.maxHp;
    boss.x = boss.homeX;
    boss.z = boss.homeZ;
    boss.y = chunks.getElevationAt(boss.x, boss.z);
    boss.chillTimer = 0;
    boss.hitFlashTimer = 0;
    boss.recoilTimer = 0;
    boss.attackTimer = boss.config.attackCooldown * 0.55;
    boss.telegraphMesh.visible = false;
    boss.group.position.set(boss.x, boss.y, boss.z);
    boss.group.visible = true;
    boss.auraLight.intensity = 2.2;

    this.particles.spawnBurst(boss.x, boss.y + 1.4, boss.z, 22, boss.config.accentColor, 3.6, 3.6, 5.5, 1.7);
  }

  private toSnapshot(boss: BossRuntime): BossSnapshot {
    return {
      id: boss.config.id,
      name: boss.config.name,
      title: boss.config.title,
      biome: boss.config.biome,
      level: boss.config.level,
      hp: Math.ceil(boss.hp),
      maxHp: boss.config.maxHp,
      x: boss.x,
      z: boss.z,
      alive: boss.state !== 'respawning' && boss.hp > 0,
      respawnRemaining: Math.ceil(boss.respawnRemaining),
      accentColor: boss.config.accentColor,
      chilled: boss.chillTimer > 0,
    };
  }
}
