import * as THREE from 'three';
import phase3Config from '../../data/phase3-config.json';
import type { EventBus } from '../core/events';
import type {
  BiomeId,
  CodexEntry,
  CropId,
  MultiplayerStatusSnapshot,
  OnlinePeerInfo,
  PlayerState,
  ProceduralItem,
  SpellId,
  WaystoneEntry,
} from '../core/types';
import type { ParticleSystem } from '../render/ParticleSystem';
import { PixelArtAtlas, type PlayerDir } from '../render/PixelArtAtlas';
import type { NetSessionAdapter, RemotePlayerSnapshot, TileDelta } from './NetTypes';

const PLAYER_NAME_STORAGE_KEY = 'wildhearth_player_name';
const DEFAULT_PLAYER_NAME = 'Traveler';
const BASE_RECONNECT_DELAY_MS = 2000;
const MAX_RECONNECT_DELAY_MS = 16000;

export interface RemoteSyncCallbacks {
  onFarmDelta: (
    action: 'till' | 'water' | 'plant' | 'harvest',
    wx: number,
    wz: number,
    cropId?: CropId
  ) => void;
  onCodexEntry: (entry: CodexEntry) => void;
  onWaystonePlaced: (waystone: WaystoneEntry) => void;
}

interface RemotePeerVisual {
  data: OnlinePeerInfo;
  group: THREE.Group;
  spriteMesh: THREE.Mesh;
  spriteMat: THREE.MeshStandardMaterial;
  shadowMesh: THREE.Mesh;
  shadowMat: THREE.MeshBasicMaterial;
  nameplateSprite: THREE.Sprite;
  nameplateMat: THREE.SpriteMaterial;
  nameplateTex: THREE.CanvasTexture;
  auraMesh: THREE.Mesh;
  auraMat: THREE.MeshBasicMaterial;
  currentX: number;
  currentY: number;
  currentZ: number;
  animFrame: number;
  animTimer: number;
  auraOpacity: number;
  phaseOffset: number;
  renderedName: string;
  renderedColor: string;
}

type ServerMessage =
  | {
      type: 'welcome';
      playerId: string;
      roomCode: string;
      cloakColor: string;
      peers: OnlinePeerInfo[];
      farmDeltas: Array<{
        action: 'till' | 'water' | 'plant' | 'harvest';
        wx: number;
        wz: number;
        cropId?: CropId;
      }>;
      waystones: WaystoneEntry[];
      codex: CodexEntry[];
    }
  | { type: 'peerJoined'; peer: OnlinePeerInfo }
  | { type: 'peerUpdated'; peer: OnlinePeerInfo }
  | { type: 'peerLeft'; playerId: string; name: string }
  | {
      type: 'peerMoved';
      id: string;
      x: number;
      y: number;
      z: number;
      direction: PlayerDir;
      biome: BiomeId;
      isMoving: boolean;
    }
  | {
      type: 'farmDelta';
      action: 'till' | 'water' | 'plant' | 'harvest';
      wx: number;
      wz: number;
      cropId?: CropId;
    }
  | {
      type: 'spellFx';
      spellId: SpellId;
      x: number;
      z: number;
      color: string;
      playerName?: string;
    }
  | { type: 'codexDiscovery'; entry: CodexEntry }
  | { type: 'waystonePlaced'; waystone: WaystoneEntry }
  | {
      type: 'musicNote';
      noteIndex: number;
      x: number;
      z: number;
      playerName?: string;
    };

/**
 * WebSocket co-op multiplayer client for Wildhearth:
 * - Implements NetSessionAdapter for shared Codex / delta integration
 * - Manages room lifecycle (?room=CODE invite URLs, reconnect backoff, offline resilience)
 * - Smoothly interpolates and renders 3D HD-2D remote friends with tinted cloaks,
 *   canvas nameplates, and cozy proximity hearth-aura rings
 */
export class MultiplayerClient implements NetSessionAdapter {
  readonly mode = 'websocket' as const;

  private readonly scene: THREE.Scene;
  private readonly atlas: PixelArtAtlas;
  private readonly events: EventBus;
  private readonly particles: ParticleSystem;
  private readonly callbacks: RemoteSyncCallbacks;

  private readonly remotePeers = new Map<string, RemotePeerVisual>();
  private readonly localTileDeltas = new Map<string, TileDelta>();
  private readonly hearthAuraTex: THREE.CanvasTexture | null;

  private _playerId = 'local-pending';
  private _playerName: string;
  private _roomCode: string;
  private _cloakColor: string;

  private ws: WebSocket | null = null;
  private connected = false;
  private connecting = false;
  private disposed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private loggedOffline = false;

  private posSyncTimer = 0;
  private lastSentMoving = false;
  private lastSentDir: PlayerDir = 'down';
  private selfY = 0.42;
  private selfDirection: PlayerDir = 'down';
  private selfIsMoving = false;

  constructor(
    scene: THREE.Scene,
    atlas: PixelArtAtlas,
    events: EventBus,
    particles: ParticleSystem,
    callbacks: RemoteSyncCallbacks
  ) {
    this.scene = scene;
    this.atlas = atlas;
    this.events = events;
    this.particles = particles;
    this.callbacks = callbacks;

    this._cloakColor = phase3Config.multiplayer.cloakColors[0] ?? '#3a8f6e';
    this._roomCode = this.resolveInitialRoomCode();
    this._playerName = this.loadStoredPlayerName();
    this.hearthAuraTex = this.buildHearthAuraTexture();

    this.connect();
  }

  get playerId(): string {
    return this._playerId;
  }

  get playerName(): string {
    return this._playerName;
  }

  broadcastTileDelta(delta: TileDelta): void {
    this.localTileDeltas.set(`${delta.wx},${delta.wz}`, delta);
  }

  broadcastCodexDiscovery(entry: CodexEntry): void {
    this.send({ type: 'codexDiscovery', entry });
  }

  broadcastItemPickup(_itemId: string, _item: ProceduralItem, _biome: BiomeId): void {
    // World item drops are local-instanced in co-op; codex & farm sync handle shared progression.
  }

  getRemotePlayers(): readonly RemotePlayerSnapshot[] {
    const snapshots: RemotePlayerSnapshot[] = [];
    for (const visual of this.remotePeers.values()) {
      snapshots.push({
        id: visual.data.id,
        name: visual.data.name,
        x: visual.currentX,
        y: visual.currentY,
        z: visual.currentZ,
        direction: visual.data.direction,
      });
    }
    return snapshots;
  }

  getInviteUrl(): string {
    if (typeof window === 'undefined') {
      return `?room=${encodeURIComponent(this._roomCode)}`;
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', this._roomCode);
      return url.toString();
    } catch {
      return `?room=${encodeURIComponent(this._roomCode)}`;
    }
  }

  getStatus(selfX: number, selfZ: number, selfBiome: BiomeId): MultiplayerStatusSnapshot {
    const radius = phase3Config.multiplayer.proximityBuffRadius;
    let nearbyFriendsCount = 0;

    const peers: OnlinePeerInfo[] = [
      {
        id: this._playerId,
        name: this._playerName,
        biome: selfBiome,
        x: selfX,
        y: this.selfY,
        z: selfZ,
        direction: this.selfDirection,
        cloakColor: this._cloakColor,
        isMoving: this.selfIsMoving,
        isSelf: true,
      },
    ];

    for (const visual of this.remotePeers.values()) {
      const dist = Math.hypot(visual.currentX - selfX, visual.currentZ - selfZ);
      if (dist <= radius) {
        nearbyFriendsCount++;
      }
      peers.push({
        ...visual.data,
        x: visual.currentX,
        y: visual.currentY,
        z: visual.currentZ,
      });
    }

    return {
      connected: this.connected,
      connecting: this.connecting,
      roomCode: this._roomCode,
      playerName: this._playerName,
      inviteUrl: this.getInviteUrl(),
      peers,
      nearbyFriendsCount,
    };
  }

  setPlayerName(name: string): void {
    const cleaned = this.sanitizeName(name);
    if (cleaned === this._playerName) return;
    this._playerName = cleaned;
    this.savePlayerName(cleaned);
    this.send({ type: 'rename', name: cleaned });
  }

  joinRoom(roomCode: string): void {
    const normalized = this.sanitizeRoomCode(roomCode);
    if (!normalized) return;
    if (normalized === this._roomCode && this.connected) return;

    this._roomCode = normalized;
    this.syncRoomQueryParam(normalized);
    this.clearAllRemotePeers();

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.send({
        type: 'join',
        roomCode: this._roomCode,
        name: this._playerName,
      });
      return;
    }

    if (!this.connecting) {
      this.clearReconnectTimer();
      this.reconnectAttempts = 0;
      this.connect();
    }
  }

  sendPlayerState(player: PlayerState, biome: BiomeId, dt: number): void {
    this.selfY = player.y;
    this.selfDirection = player.direction;
    this.selfIsMoving = player.isMoving;

    if (!this.connected) return;

    const hz = Math.max(1, phase3Config.multiplayer.positionSyncHz || 12);
    const interval = 1 / hz;
    this.posSyncTimer += dt;

    const stateEdge =
      this.lastSentMoving !== player.isMoving || this.lastSentDir !== player.direction;
    if (this.posSyncTimer < interval && !(stateEdge && this.posSyncTimer >= interval * 0.4)) {
      return;
    }

    this.posSyncTimer = 0;
    this.lastSentMoving = player.isMoving;
    this.lastSentDir = player.direction;

    this.send({
      type: 'move',
      x: Number(player.x.toFixed(3)),
      y: Number(player.y.toFixed(3)),
      z: Number(player.z.toFixed(3)),
      direction: player.direction,
      biome,
      isMoving: player.isMoving,
    });
  }

  sendFarmDelta(
    action: 'till' | 'water' | 'plant' | 'harvest',
    wx: number,
    wz: number,
    cropId?: CropId
  ): void {
    this.send({
      type: 'farmDelta',
      action,
      wx: Math.round(wx),
      wz: Math.round(wz),
      cropId,
    });
  }

  sendSpellFx(spellId: SpellId, x: number, z: number, color: string): void {
    this.send({
      type: 'spellFx',
      spellId,
      x: Number(x.toFixed(2)),
      z: Number(z.toFixed(2)),
      color,
    });
  }

  sendWaystonePlaced(waystone: WaystoneEntry): void {
    this.send({
      type: 'waystonePlaced',
      waystone,
    });
  }

  sendMusicNote(noteIndex: number, x: number, z: number): void {
    this.send({
      type: 'musicNote',
      noteIndex,
      x: Number(x.toFixed(2)),
      z: Number(z.toFixed(2)),
    });
  }

  update(
    dt: number,
    elapsed: number,
    selfX: number,
    selfZ: number
  ): { nearbyFriends: number } {
    const proximityRadius = phase3Config.multiplayer.proximityBuffRadius;
    const lerpAlpha = 1 - Math.exp(-14 * Math.min(dt, 0.1));
    let nearbyFriends = 0;

    for (const visual of this.remotePeers.values()) {
      const targetX = visual.data.x;
      const targetY = visual.data.y;
      const targetZ = visual.data.z;

      const deltaDist = Math.hypot(targetX - visual.currentX, targetZ - visual.currentZ);
      if (deltaDist > 8.5) {
        visual.currentX = targetX;
        visual.currentY = targetY;
        visual.currentZ = targetZ;
      } else {
        visual.currentX += (targetX - visual.currentX) * lerpAlpha;
        visual.currentY += (targetY - visual.currentY) * lerpAlpha;
        visual.currentZ += (targetZ - visual.currentZ) * lerpAlpha;
      }

      if (visual.data.isMoving) {
        visual.animTimer += dt;
        if (visual.animTimer >= 0.15) {
          visual.animTimer = 0;
          visual.animFrame = (visual.animFrame + 1) % 3;
        }
      } else {
        visual.animTimer = 0;
        visual.animFrame = 0;
      }

      const hop = visual.data.isMoving
        ? Math.abs(Math.sin(elapsed * 11 + visual.phaseOffset)) * 0.055
        : Math.sin(elapsed * 2.2 + visual.phaseOffset) * 0.012;

      visual.spriteMat.map = this.atlas.getPlayerTexture(visual.data.direction, visual.animFrame);
      visual.group.position.set(visual.currentX, visual.currentY, visual.currentZ);
      visual.spriteMesh.position.y = hop;

      const distToSelf = Math.hypot(visual.currentX - selfX, visual.currentZ - selfZ);
      const isNearby = distToSelf <= proximityRadius;
      if (isNearby) {
        nearbyFriends++;
      }

      const targetAuraOpacity = isNearby
        ? 0.56 + 0.16 * Math.sin(elapsed * 3.0 + visual.phaseOffset)
        : 0;
      visual.auraOpacity += (targetAuraOpacity - visual.auraOpacity) * Math.min(1, dt * 8);
      visual.auraMesh.visible = visual.auraOpacity > 0.015;
      if (visual.auraMesh.visible) {
        visual.auraMat.opacity = visual.auraOpacity;
        const pulseScale = 1 + 0.055 * Math.sin(elapsed * 2.4 + visual.phaseOffset);
        visual.auraMesh.scale.setScalar(pulseScale);
        visual.auraMesh.rotation.z = elapsed * 0.35 + visual.phaseOffset;
      }
    }

    return { nearbyFriends };
  }

  dispose(): void {
    this.disposed = true;
    this.clearReconnectTimer();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors during teardown.
      }
      this.ws = null;
    }
    this.clearAllRemotePeers();
    this.hearthAuraTex?.dispose();
  }

  private connect(): void {
    if (this.disposed || typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      return;
    }

    this.clearReconnectTimer();
    this.connecting = true;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;

    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl);
    } catch {
      this.connecting = false;
      this.connected = false;
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.addEventListener('open', () => {
      if (this.disposed || this.ws !== socket) return;
      this.connected = true;
      this.connecting = false;
      this.reconnectAttempts = 0;
      this.loggedOffline = false;

      this.send({
        type: 'join',
        roomCode: this._roomCode,
        name: this._playerName,
      });
    });

    socket.addEventListener('message', (event) => {
      if (this.disposed || this.ws !== socket) return;
      this.handleRawMessage(event.data);
    });

    socket.addEventListener('close', () => {
      if (this.ws !== socket) return;
      this.ws = null;
      const wasConnected = this.connected;
      this.connected = false;
      this.connecting = false;
      this.clearAllRemotePeers();

      if (!wasConnected && !this.loggedOffline) {
        this.loggedOffline = true;
        console.info('[Wildhearth] Co-op server offline; playing solo with automatic retry.');
      }
      if (!this.disposed) {
        this.scheduleReconnect();
      }
    });

    socket.addEventListener('error', () => {
      // Close event handles cleanup & backoff; keep silent to avoid offline console noise.
    });
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer !== null) return;
    const delay = Math.min(
      MAX_RECONNECT_DELAY_MS,
      BASE_RECONNECT_DELAY_MS * Math.pow(2, Math.min(this.reconnectAttempts, 4))
    );
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private send(payload: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(payload));
    } catch {
      // Ignore send errors on closing socket.
    }
  }

  private handleRawMessage(raw: unknown): void {
    if (typeof raw !== 'string') return;
    let msg: ServerMessage;
    try {
      msg = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'welcome':
        this._playerId = msg.playerId;
        this._roomCode = msg.roomCode || this._roomCode;
        this._cloakColor = msg.cloakColor || this._cloakColor;
        this.clearAllRemotePeers();

        if (Array.isArray(msg.peers)) {
          for (const peer of msg.peers) {
            if (peer && peer.id !== this._playerId) {
              this.upsertRemotePeer(peer);
            }
          }
        }
        if (Array.isArray(msg.farmDeltas)) {
          for (const delta of msg.farmDeltas) {
            this.callbacks.onFarmDelta(delta.action, delta.wx, delta.wz, delta.cropId);
          }
        }
        if (Array.isArray(msg.waystones)) {
          for (const waystone of msg.waystones) {
            this.callbacks.onWaystonePlaced(waystone);
          }
        }
        if (Array.isArray(msg.codex)) {
          for (const entry of msg.codex) {
            this.callbacks.onCodexEntry(entry);
          }
        }
        break;

      case 'peerJoined':
        if (msg.peer && msg.peer.id !== this._playerId) {
          const isNew = !this.remotePeers.has(msg.peer.id);
          this.upsertRemotePeer(msg.peer);
          if (isNew) {
            this.events.emit('net:peerJoined', { name: msg.peer.name });
          }
        }
        break;

      case 'peerUpdated':
        if (msg.peer && msg.peer.id !== this._playerId) {
          this.upsertRemotePeer(msg.peer);
        }
        break;

      case 'peerLeft':
        if (msg.playerId) {
          const existing = this.remotePeers.get(msg.playerId);
          const leftName = existing?.data.name ?? msg.name ?? 'Traveler';
          this.removeRemotePeer(msg.playerId);
          this.events.emit('net:peerLeft', { name: leftName });
        }
        break;

      case 'peerMoved': {
        const visual = this.remotePeers.get(msg.id);
        if (!visual) break;
        visual.data.x = msg.x;
        visual.data.y = msg.y;
        visual.data.z = msg.z;
        visual.data.direction = msg.direction;
        visual.data.biome = msg.biome;
        visual.data.isMoving = msg.isMoving;
        break;
      }

      case 'farmDelta':
        this.callbacks.onFarmDelta(msg.action, msg.wx, msg.wz, msg.cropId);
        break;

      case 'spellFx':
        this.particles.spawnBurst(msg.x, 0.55, msg.z, 18, msg.color, 3.2, 2.8, 7.2, 1.35);
        this.events.emit('net:remoteSpell', {
          playerName: msg.playerName ?? 'Friend',
          spellId: msg.spellId,
          x: msg.x,
          z: msg.z,
          color: msg.color,
        });
        break;

      case 'codexDiscovery':
        if (msg.entry) {
          this.callbacks.onCodexEntry(msg.entry);
        }
        break;

      case 'waystonePlaced':
        if (msg.waystone) {
          this.callbacks.onWaystonePlaced(msg.waystone);
        }
        break;

      case 'musicNote':
        this.particles.spawnBurst(msg.x, 1.35, msg.z, 8, '#ffe082', 1.6, 2.4, 2.8, 1.35);
        this.events.emit('net:musicNote', {
          playerName: msg.playerName ?? 'Friend',
          noteIndex: msg.noteIndex,
          x: msg.x,
          z: msg.z,
        });
        break;

      default:
        break;
    }
  }

  private upsertRemotePeer(peer: OnlinePeerInfo): void {
    const existing = this.remotePeers.get(peer.id);
    if (existing) {
      existing.data = { ...peer };
      if (
        existing.renderedName !== peer.name ||
        existing.renderedColor !== peer.cloakColor
      ) {
        this.applyCloakTint(existing.spriteMat, peer.cloakColor);
        this.paintNameplate(existing.nameplateTex, peer.name, peer.cloakColor);
        existing.renderedName = peer.name;
        existing.renderedColor = peer.cloakColor;
      }
      return;
    }

    const group = new THREE.Group();
    group.position.set(peer.x, peer.y, peer.z);

    const spriteGeo = new THREE.PlaneGeometry(1.45, 1.65);
    spriteGeo.translate(0, 0.82, 0);
    const spriteMat = new THREE.MeshStandardMaterial({
      map: this.atlas.getPlayerTexture(peer.direction, 0),
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      roughness: 0.82,
    });
    this.applyCloakTint(spriteMat, peer.cloakColor);

    const spriteMesh = new THREE.Mesh(spriteGeo, spriteMat);
    spriteMesh.rotation.x = -0.22;
    spriteMesh.castShadow = true;
    spriteMesh.receiveShadow = true;
    group.add(spriteMesh);

    const shadowGeo = new THREE.PlaneGeometry(1.15, 0.82);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.atlas.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.y = 0.04;
    shadowMesh.renderOrder = 1;
    group.add(shadowMesh);

    const auraGeo = new THREE.PlaneGeometry(2.4, 2.4);
    auraGeo.rotateX(-Math.PI / 2);
    const auraMat = new THREE.MeshBasicMaterial({
      map: this.hearthAuraTex ?? undefined,
      color: '#ffd479',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const auraMesh = new THREE.Mesh(auraGeo, auraMat);
    auraMesh.position.y = 0.05;
    auraMesh.renderOrder = 2;
    auraMesh.visible = false;
    group.add(auraMesh);

    const nameplateTex = this.createNameplateTexture(peer.name, peer.cloakColor);
    const nameplateMat = new THREE.SpriteMaterial({
      map: nameplateTex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const nameplateSprite = new THREE.Sprite(nameplateMat);
    nameplateSprite.position.set(0, 2.02, 0);
    nameplateSprite.scale.set(1.9, 0.42, 1);
    nameplateSprite.renderOrder = 12;
    group.add(nameplateSprite);

    this.scene.add(group);

    this.remotePeers.set(peer.id, {
      data: { ...peer },
      group,
      spriteMesh,
      spriteMat,
      shadowMesh,
      shadowMat,
      nameplateSprite,
      nameplateMat,
      nameplateTex,
      auraMesh,
      auraMat,
      currentX: peer.x,
      currentY: peer.y,
      currentZ: peer.z,
      animFrame: 0,
      animTimer: 0,
      auraOpacity: 0,
      phaseOffset: (this.remotePeers.size + 1) * 1.37,
      renderedName: peer.name,
      renderedColor: peer.cloakColor,
    });
  }

  private removeRemotePeer(peerId: string): void {
    const visual = this.remotePeers.get(peerId);
    if (!visual) return;

    this.scene.remove(visual.group);
    visual.spriteMesh.geometry.dispose();
    visual.spriteMat.dispose();
    visual.shadowMesh.geometry.dispose();
    visual.shadowMat.dispose();
    visual.auraMesh.geometry.dispose();
    visual.auraMat.dispose();
    visual.nameplateMat.dispose();
    visual.nameplateTex.dispose();

    this.remotePeers.delete(peerId);
  }

  private clearAllRemotePeers(): void {
    for (const id of [...this.remotePeers.keys()]) {
      this.removeRemotePeer(id);
    }
  }

  private applyCloakTint(mat: THREE.MeshStandardMaterial, cloakColor: string): void {
    try {
      mat.color.set('#ffffff').lerp(new THREE.Color(cloakColor), 0.3);
    } catch {
      mat.color.set('#ffffff');
    }
  }

  private createNameplateTexture(name: string, cloakColor: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 56;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    this.paintNameplate(tex, name, cloakColor);
    return tex;
  }

  private paintNameplate(tex: THREE.CanvasTexture, name: string, cloakColor: string): void {
    const canvas = tex.image as HTMLCanvasElement;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.font = '600 22px system-ui, -apple-system, Segoe UI, sans-serif';
    const label = name.slice(0, 18) || DEFAULT_PLAYER_NAME;
    const textWidth = ctx.measureText(label).width;
    const pillW = Math.min(w - 12, Math.max(88, Math.ceil(textWidth + 46)));
    const pillH = 38;
    const px = (w - pillW) / 2;
    const py = (h - pillH) / 2;
    const radius = pillH / 2;

    ctx.beginPath();
    ctx.roundRect(px, py, pillW, pillH, radius);
    ctx.fillStyle = 'rgba(18, 20, 28, 0.78)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = cloakColor || '#f5c86b';
    ctx.stroke();

    // Cloak dot indicator
    ctx.beginPath();
    ctx.arc(px + 18, h / 2, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = cloakColor || '#f5c86b';
    ctx.fill();

    ctx.fillStyle = '#f8f5ec';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, px + 31, h / 2 + 1);

    tex.needsUpdate = true;
  }

  private buildHearthAuraTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const cx = size / 2;
    const cy = size / 2;
    const grad = ctx.createRadialGradient(cx, cy, size * 0.16, cx, cy, size * 0.49);
    grad.addColorStop(0, 'rgba(255, 224, 140, 0.02)');
    grad.addColorStop(0.62, 'rgba(255, 210, 115, 0.18)');
    grad.addColorStop(0.8, 'rgba(255, 218, 130, 0.78)');
    grad.addColorStop(0.9, 'rgba(255, 198, 95, 0.35)');
    grad.addColorStop(1, 'rgba(255, 198, 95, 0)');

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private resolveInitialRoomCode(): string {
    if (typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search);
        const paramRoom = params.get('room');
        if (paramRoom) {
          const cleaned = this.sanitizeRoomCode(paramRoom);
          if (cleaned) return cleaned;
        }
      } catch {
        // Ignore malformed URL search params.
      }
    }
    const num = 1000 + Math.floor(Math.random() * 9000);
    return `HEARTH-${num}`;
  }

  private syncRoomQueryParam(roomCode: string): void {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', roomCode);
      window.history.replaceState(null, '', url.toString());
    } catch {
      // Ignore history API restrictions.
    }
  }

  private loadStoredPlayerName(): string {
    if (typeof window === 'undefined') return DEFAULT_PLAYER_NAME;
    try {
      const saved = window.localStorage.getItem(PLAYER_NAME_STORAGE_KEY);
      return saved ? this.sanitizeName(saved) : DEFAULT_PLAYER_NAME;
    } catch {
      return DEFAULT_PLAYER_NAME;
    }
  }

  private savePlayerName(name: string): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(PLAYER_NAME_STORAGE_KEY, name);
    } catch {
      // Ignore storage quota or private browsing errors.
    }
  }

  private sanitizeRoomCode(raw: string): string {
    return raw
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 24);
  }

  private sanitizeName(raw: string): string {
    const cleaned = raw
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim()
      .slice(0, 20);
    return cleaned || DEFAULT_PLAYER_NAME;
  }
}
