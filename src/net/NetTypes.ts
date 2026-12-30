/**
 * Multiplayer-ready session protocol & local loopback adapter.
 * Phase 1 routes codex discoveries & tile/item deltas through this interface
 * so Phase 3 WebSocket/Colyseus sync plugs in without rewriting gameplay code.
 */
import type { BiomeId, CodexEntry, ProceduralItem, TileKind } from '../core/types';

export interface TileDelta {
  wx: number;
  wz: number;
  kind: TileKind;
  timestamp: number;
}

export interface RemotePlayerSnapshot {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  direction: 'down' | 'up' | 'left' | 'right';
}

export interface NetSessionAdapter {
  readonly mode: 'local' | 'websocket';
  readonly playerId: string;
  readonly playerName: string;
  broadcastTileDelta(delta: TileDelta): void;
  broadcastCodexDiscovery(entry: CodexEntry): void;
  broadcastItemPickup(itemId: string, item: ProceduralItem, biome: BiomeId): void;
  getRemotePlayers(): readonly RemotePlayerSnapshot[];
}

export class LocalNetSession implements NetSessionAdapter {
  readonly mode = 'local' as const;
  readonly playerId: string;
  readonly playerName: string;
  readonly tileDeltas = new Map<string, TileDelta>();

  constructor(playerName = 'Traveler') {
    this.playerId = 'local-player-1';
    this.playerName = playerName;
  }

  broadcastTileDelta(delta: TileDelta): void {
    this.tileDeltas.set(`${delta.wx},${delta.wz}`, delta);
  }

  broadcastCodexDiscovery(_entry: CodexEntry): void {
    // Local single-player persists directly in Codex; WebSocket transport hooks here in Phase 3.
  }

  broadcastItemPickup(_itemId: string, _item: ProceduralItem, _biome: BiomeId): void {
    // Tracked locally; ready for authoritative server sync in Phase 3.
  }

  getRemotePlayers(): readonly RemotePlayerSnapshot[] {
    return [];
  }
}
