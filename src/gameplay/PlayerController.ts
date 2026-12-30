import * as THREE from 'three';
import type { EventBus } from '../core/events';
import type { BiomeId, PlayerState } from '../core/types';
import { PixelArtAtlas } from '../render/PixelArtAtlas';
import type { ChunkManager } from '../world/ChunkManager';

/**
 * Smooth 8-directional HD-2D player controller with:
 * - WASD / Arrow movement + Shift sprint
 * - Solid prop & deep-water collision resolution
 * - Wading slowdown + footstep surface detection (grass, sand, water, stone)
 * - Crisp animated pixel-art billboard with squash-and-stretch hop & contact shadow
 */
export class PlayerController {
  readonly state: PlayerState;
  readonly group: THREE.Group;
  private readonly spriteMesh: THREE.Mesh;
  private readonly spriteMat: THREE.MeshStandardMaterial;
  private readonly shadowMesh: THREE.Mesh;
  private readonly atlas: PixelArtAtlas;
  private readonly events: EventBus;

  private readonly keys = new Set<string>();
  private joyX = 0;
  private joyZ = 0;
  private stepTimer = 0;
  private squash = 1;
  private squashVel = 0;
  private animFrame = 0;
  private animTimer = 0;
  private lastBiome: BiomeId = 'sunmeadow';

  constructor(
    scene: THREE.Scene,
    atlas: PixelArtAtlas,
    events: EventBus,
    playerName = 'Traveler'
  ) {
    this.atlas = atlas;
    this.events = events;

    this.state = {
      id: 'local-player-1',
      name: playerName,
      x: 0.2,
      y: 0.42,
      z: 0.4,
      vx: 0,
      vz: 0,
      facingX: 0.6,
      facingZ: 0.8,
      direction: 'down',
      isMoving: false,
      isSprinting: false,
      isWading: false,
      walkCycle: 0,
      stamina: 100,
      maxStamina: 100,
      mana: 100,
      maxMana: 100,
      manaRegen: 3.5,
      gold: 40,
      activeSlot: 0,
      lanternOn: false,
      nearEnchantTable: false,
      nearCauldron: false,
      nearMerchant: false,
      nearWaystone: false,
      cozyProximityFriends: 0,
      buffLuckBonus: 0,
      buffSpeedMult: 1,
      buffTimer: 0,
      level: 1,
      xp: 0,
      xpToNext: 100,
      ap: 1,
    };

    this.group = new THREE.Group();

    const geo = new THREE.PlaneGeometry(1.45, 1.65);
    geo.translate(0, 0.82, 0);
    this.spriteMat = new THREE.MeshStandardMaterial({
      map: atlas.getPlayerTexture('down', 0),
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      roughness: 0.82,
    });
    this.spriteMesh = new THREE.Mesh(geo, this.spriteMat);
    this.spriteMesh.rotation.x = -0.22;
    this.spriteMesh.castShadow = true;
    this.spriteMesh.receiveShadow = true;
    this.group.add(this.spriteMesh);

    const shGeo = new THREE.PlaneGeometry(1.15, 0.82);
    shGeo.rotateX(-Math.PI / 2);
    const shMat = new THREE.MeshBasicMaterial({
      map: atlas.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.78,
    });
    this.shadowMesh = new THREE.Mesh(shGeo, shMat);
    this.shadowMesh.position.y = 0.04;
    this.shadowMesh.renderOrder = 1;
    this.group.add(this.shadowMesh);

    scene.add(this.group);
  }

  onKeyDown(code: string): void {
    this.keys.add(code);
  }

  onKeyUp(code: string): void {
    this.keys.delete(code);
  }

  clearKeys(): void {
    this.keys.clear();
    this.joyX = 0;
    this.joyZ = 0;
  }

  setVirtualStick(x: number, z: number): void {
    this.joyX = x;
    this.joyZ = z;
  }

  triggerBounce(strength = 0.24): void {
    this.squash = 1 + strength;
    this.squashVel = -1.8;
  }

  faceToward(wx: number, wz: number): void {
    const dx = wx - this.state.x;
    const dz = wz - this.state.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) return;
    this.state.facingX = dx / len;
    this.state.facingZ = dz / len;
    if (Math.abs(dx) > Math.abs(dz)) {
      this.state.direction = dx > 0 ? 'right' : 'left';
    } else {
      this.state.direction = dz > 0 ? 'down' : 'up';
    }
  }

  update(dt: number, chunks: ChunkManager, movementLocked: boolean): void {
    let ix = 0;
    let iz = 0;
    if (!movementLocked) {
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) ix -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) ix += 1;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) iz -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) iz += 1;
      ix += this.joyX;
      iz += this.joyZ;
    }

    const inputLen = Math.hypot(ix, iz);
    this.state.isMoving = inputLen > 0.01;
    this.state.isSprinting =
      this.state.isMoving && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));

    const currentTile = chunks.getTileAt(this.state.x, this.state.z);
    this.state.isWading = currentTile.kind === 'shallow_water';

    if (this.state.buffTimer > 0) {
      this.state.buffTimer = Math.max(0, this.state.buffTimer - dt);
      if (this.state.buffTimer === 0) {
        this.state.buffLuckBonus = 0;
        this.state.buffSpeedMult = 1;
      }
    }

    const baseSpeed = (this.state.isSprinting ? 7.2 : 4.7) * (this.state.buffSpeedMult || 1);
    const speed = this.state.isWading ? baseSpeed * 0.68 : baseSpeed;

    const targetVx = inputLen > 0 ? (ix / inputLen) * speed : 0;
    const targetVz = inputLen > 0 ? (iz / inputLen) * speed : 0;
    const accel = Math.min(1, dt * 14);
    this.state.vx += (targetVx - this.state.vx) * accel;
    this.state.vz += (targetVz - this.state.vz) * accel;

    if (this.state.isMoving) {
      this.state.facingX = ix / inputLen;
      this.state.facingZ = iz / inputLen;
      if (Math.abs(ix) >= Math.abs(iz)) {
        this.state.direction = ix > 0 ? 'right' : 'left';
      } else {
        this.state.direction = iz > 0 ? 'down' : 'up';
      }
    }

    // Attempt X then Z movement so player glides cleanly along water banks
    const nextX = this.state.x + this.state.vx * dt;
    if (chunks.isWalkable(nextX, this.state.z)) {
      this.state.x = nextX;
    } else {
      this.state.vx = 0;
    }

    const nextZ = this.state.z + this.state.vz * dt;
    if (chunks.isWalkable(this.state.x, nextZ)) {
      this.state.z = nextZ;
    } else {
      this.state.vz = 0;
    }

    // Smooth circle collision against solid props (trees, boulders, waystones, campfire)
    const playerRadius = 0.34;
    const solids = chunks.getNearbySolidProps(this.state.x, this.state.z);
    for (const prop of solids) {
      const dx = this.state.x - prop.x;
      const dz = this.state.z - prop.z;
      const minDist = playerRadius + prop.radius;
      const dSq = dx * dx + dz * dz;
      if (dSq > 0.0001 && dSq < minDist * minDist) {
        const d = Math.sqrt(dSq);
        const push = minDist - d;
        this.state.x += (dx / d) * push;
        this.state.z += (dz / d) * push;
      }
    }

    // Terrain height & wading immersion
    const tileNow = chunks.getTileAt(this.state.x, this.state.z);
    const groundY = chunks.getElevationAt(this.state.x, this.state.z);
    this.state.y = tileNow.kind === 'shallow_water' ? Math.max(-0.14, groundY) : groundY;

    if (tileNow.biome !== this.lastBiome) {
      this.lastBiome = tileNow.biome;
      this.events.emit('biome:changed', { biome: tileNow.biome });
    }

    // Walk animation & cozy footsteps
    const moveMag = Math.hypot(this.state.vx, this.state.vz);
    if (moveMag > 0.35) {
      const stepRate = this.state.isSprinting ? 0.24 : 0.33;
      this.animTimer += dt * (this.state.isSprinting ? 1.4 : 1.0);
      if (this.animTimer >= 0.14) {
        this.animTimer = 0;
        this.animFrame = this.animFrame === 1 ? 2 : 1;
      }
      this.stepTimer += dt;
      if (this.stepTimer >= stepRate) {
        this.stepTimer = 0;
        const surf =
          tileNow.kind === 'shallow_water'
            ? 'water'
            : tileNow.kind === 'sand'
              ? 'sand'
              : tileNow.kind === 'path' || tileNow.kind === 'stone' || tileNow.kind === 'dock'
                ? 'stone'
                : 'grass';
        this.events.emit('player:step', { x: this.state.x, z: this.state.z, surface: surf });
      }
      this.state.walkCycle += dt * (this.state.isSprinting ? 14 : 10);
    } else {
      this.animFrame = 0;
      this.animTimer = 0;
      this.stepTimer = 0.25;
    }

    // Update sprite texture
    const desiredTex = this.atlas.getPlayerTexture(this.state.direction, this.animFrame);
    if (this.spriteMat.map !== desiredTex) {
      this.spriteMat.map = desiredTex;
      this.spriteMat.needsUpdate = true;
    }

    // Squash & stretch spring physics
    const springF = (1 - this.squash) * 42;
    this.squashVel = (this.squashVel + springF * dt) * Math.exp(-dt * 9);
    this.squash += this.squashVel * dt;

    const hop = moveMag > 0.35 ? Math.abs(Math.sin(this.state.walkCycle)) * 0.1 : 0;
    const scaleY = this.squash;
    const scaleX = 1 / Math.sqrt(Math.max(0.65, scaleY));
    this.spriteMesh.scale.set(scaleX, scaleY, 1);
    this.spriteMesh.position.y = hop;

    this.group.position.set(this.state.x, this.state.y, this.state.z);
    this.shadowMesh.visible = tileNow.kind !== 'shallow_water';
  }
}
