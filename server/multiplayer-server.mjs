import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = resolve(__dirname, '../data/phase3-config.json');
const DIST_DIR = resolve(__dirname, '../dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const DEFAULT_CLOAK_COLORS = [
  '#3a8f6e',
  '#5b7ee6',
  '#d96b6b',
  '#9b6be6',
  '#d99b38',
  '#3ea8a8',
];

const VALID_DIRECTIONS = new Set(['down', 'up', 'left', 'right']);
const VALID_BIOMES = new Set([
  'sunmeadow',
  'mistwood',
  'amber_dunes',
  'frostpeak',
  'bogwhisper',
  'astral_hollow',
]);
const VALID_FARM_ACTIONS = new Set(['till', 'water', 'plant', 'harvest']);

const MAX_WAYSTONES_PER_ROOM = 100;
const MAX_CODEX_PER_ROOM = 500;
const MAX_FARM_PLOTS_PER_ROOM = 2000;
const HEARTBEAT_INTERVAL_MS = 30000;

function loadConfig() {
  try {
    const raw = readFileSync(CONFIG_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

const phase3Config = loadConfig();
const CLOAK_COLORS =
  Array.isArray(phase3Config?.multiplayer?.cloakColors) &&
  phase3Config.multiplayer.cloakColors.length > 0
    ? phase3Config.multiplayer.cloakColors
    : DEFAULT_CLOAK_COLORS;

const PORT = Number(process.env.PORT) || Number(phase3Config?.multiplayer?.wsPort) || 8787;

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   biome: string,
 *   x: number,
 *   y: number,
 *   z: number,
 *   direction: 'down' | 'up' | 'left' | 'right',
 *   cloakColor: string,
 *   isMoving: boolean
 * }} PeerData
 *
 * @typedef {{
 *   roomCode: string,
 *   peers: Map<string, { ws: WebSocket, peer: PeerData }>,
 *   farmDeltas: Map<string, { wx: number, wz: number, tilled: boolean, watered: boolean, cropId: string | null }>,
 *   waystones: Array<Record<string, unknown>>,
 *   codex: Array<Record<string, unknown>>
 * }} RoomState
 */

/** @type {Map<string, RoomState>} */
const rooms = new Map();

function sanitizeRoomCode(raw) {
  if (typeof raw !== 'string') return 'HEARTH-1000';
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 24);
  return cleaned || 'HEARTH-1000';
}

function sanitizeName(raw) {
  if (typeof raw !== 'string') return 'Traveler';
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 20);
  return cleaned || 'Traveler';
}

function sanitizeDirection(raw) {
  return typeof raw === 'string' && VALID_DIRECTIONS.has(raw) ? raw : 'down';
}

function sanitizeBiome(raw) {
  return typeof raw === 'string' && VALID_BIOMES.has(raw) ? raw : 'sunmeadow';
}

function finiteNumber(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function sendJson(ws, payload) {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Socket may be closing; ignore send failure.
  }
}

function broadcastToOthers(room, senderId, payload) {
  const encoded = JSON.stringify(payload);
  for (const [id, entry] of room.peers) {
    if (id === senderId) continue;
    if (entry.ws.readyState === WebSocket.OPEN) {
      try {
        entry.ws.send(encoded);
      } catch {
        // Ignore transient write errors on closing sockets.
      }
    }
  }
}

function pickCloakColor(room) {
  const used = new Set();
  for (const entry of room.peers.values()) {
    used.add(entry.peer.cloakColor);
  }
  const available = CLOAK_COLORS.find((color) => !used.has(color));
  return available ?? CLOAK_COLORS[room.peers.size % CLOAK_COLORS.length];
}

function getOrCreateRoom(roomCode) {
  let room = rooms.get(roomCode);
  if (!room) {
    room = {
      roomCode,
      peers: new Map(),
      farmDeltas: new Map(),
      waystones: [],
      codex: [],
    };
    rooms.set(roomCode, room);
  }
  return room;
}

function serializeFarmDeltas(room) {
  const deltas = [];
  for (const plot of room.farmDeltas.values()) {
    if (plot.tilled) {
      deltas.push({ action: 'till', wx: plot.wx, wz: plot.wz });
    }
    if (plot.watered) {
      deltas.push({ action: 'water', wx: plot.wx, wz: plot.wz });
    }
    if (plot.cropId) {
      deltas.push({
        action: 'plant',
        wx: plot.wx,
        wz: plot.wz,
        cropId: plot.cropId,
      });
    }
  }
  return deltas;
}

function applyFarmDeltaToRoom(room, action, wx, wz, cropId) {
  const key = `${wx},${wz}`;
  let plot = room.farmDeltas.get(key);
  if (!plot) {
    if (room.farmDeltas.size >= MAX_FARM_PLOTS_PER_ROOM) return;
    plot = { wx, wz, tilled: false, watered: false, cropId: null };
    room.farmDeltas.set(key, plot);
  }

  switch (action) {
    case 'till':
      plot.tilled = true;
      break;
    case 'water':
      plot.tilled = true;
      plot.watered = true;
      break;
    case 'plant':
      plot.tilled = true;
      if (typeof cropId === 'string' && cropId.length > 0) {
        plot.cropId = cropId;
      }
      break;
    case 'harvest':
      plot.tilled = true;
      plot.cropId = null;
      break;
    default:
      break;
  }
}

function leaveCurrentRoom(client) {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  const oldRoomCode = client.roomCode;
  const oldName = client.peer?.name ?? 'Traveler';
  client.roomCode = null;
  client.peer = null;

  if (!room) return;
  room.peers.delete(client.playerId);

  broadcastToOthers(room, client.playerId, {
    type: 'peerLeft',
    playerId: client.playerId,
    name: oldName,
  });

  console.log(
    `[room:${oldRoomCode}] - ${oldName} (${client.playerId.slice(0, 8)}) left (${room.peers.size} online)`
  );

  if (room.peers.size === 0) {
    rooms.delete(oldRoomCode);
    console.log(`[room:${oldRoomCode}] closed (empty)`);
  }
}

function handleJoin(client, ws, msg) {
  const nextRoomCode = sanitizeRoomCode(msg.roomCode);
  const nextName = sanitizeName(msg.name);

  if (client.roomCode === nextRoomCode && client.peer) {
    if (client.peer.name !== nextName) {
      client.peer.name = nextName;
      const room = rooms.get(nextRoomCode);
      if (room) {
        broadcastToOthers(room, client.playerId, {
          type: 'peerUpdated',
          peer: client.peer,
        });
      }
    }
    return;
  }

  leaveCurrentRoom(client);

  const room = getOrCreateRoom(nextRoomCode);
  const cloakColor = pickCloakColor(room);

  /** @type {PeerData} */
  const peer = {
    id: client.playerId,
    name: nextName,
    biome: 'sunmeadow',
    x: 0.2,
    y: 0.42,
    z: 0.4,
    direction: 'down',
    cloakColor,
    isMoving: false,
  };

  const existingPeers = [];
  for (const entry of room.peers.values()) {
    existingPeers.push(entry.peer);
  }

  room.peers.set(client.playerId, { ws, peer });
  client.roomCode = nextRoomCode;
  client.peer = peer;

  sendJson(ws, {
    type: 'welcome',
    playerId: peer.id,
    roomCode: room.roomCode,
    cloakColor: peer.cloakColor,
    peers: existingPeers,
    farmDeltas: serializeFarmDeltas(room),
    waystones: room.waystones,
    codex: room.codex,
  });

  broadcastToOthers(room, client.playerId, {
    type: 'peerJoined',
    peer,
  });

  console.log(
    `[room:${room.roomCode}] + ${peer.name} (${peer.id.slice(0, 8)}) joined (${room.peers.size} online)`
  );
}

function handleMessage(client, ws, raw) {
  let msg;
  try {
    const text = typeof raw === 'string' ? raw : raw.toString('utf8');
    if (text.length > 65536) return;
    msg = JSON.parse(text);
  } catch {
    return;
  }

  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

  if (msg.type === 'join') {
    handleJoin(client, ws, msg);
    return;
  }

  if (!client.roomCode || !client.peer) return;
  const room = rooms.get(client.roomCode);
  if (!room) return;

  switch (msg.type) {
    case 'rename': {
      const nextName = sanitizeName(msg.name);
      if (nextName === client.peer.name) return;
      client.peer.name = nextName;
      broadcastToOthers(room, client.playerId, {
        type: 'peerUpdated',
        peer: client.peer,
      });
      break;
    }

    case 'move': {
      client.peer.x = finiteNumber(msg.x, client.peer.x);
      client.peer.y = finiteNumber(msg.y, client.peer.y);
      client.peer.z = finiteNumber(msg.z, client.peer.z);
      client.peer.direction = sanitizeDirection(msg.direction);
      client.peer.biome = sanitizeBiome(msg.biome);
      client.peer.isMoving = Boolean(msg.isMoving);

      broadcastToOthers(room, client.playerId, {
        type: 'peerMoved',
        id: client.peer.id,
        x: client.peer.x,
        y: client.peer.y,
        z: client.peer.z,
        direction: client.peer.direction,
        biome: client.peer.biome,
        isMoving: client.peer.isMoving,
      });
      break;
    }

    case 'farmDelta': {
      if (typeof msg.action !== 'string' || !VALID_FARM_ACTIONS.has(msg.action)) return;
      if (typeof msg.wx !== 'number' || !Number.isFinite(msg.wx)) return;
      if (typeof msg.wz !== 'number' || !Number.isFinite(msg.wz)) return;

      const wx = Math.round(msg.wx);
      const wz = Math.round(msg.wz);
      const cropId = typeof msg.cropId === 'string' ? msg.cropId.slice(0, 32) : undefined;

      applyFarmDeltaToRoom(room, msg.action, wx, wz, cropId);

      broadcastToOthers(room, client.playerId, {
        type: 'farmDelta',
        action: msg.action,
        wx,
        wz,
        cropId,
        playerId: client.playerId,
      });
      break;
    }

    case 'spellFx': {
      if (typeof msg.spellId !== 'string') return;
      if (typeof msg.x !== 'number' || !Number.isFinite(msg.x)) return;
      if (typeof msg.z !== 'number' || !Number.isFinite(msg.z)) return;
      const color = typeof msg.color === 'string' ? msg.color.slice(0, 24) : '#ffffff';

      broadcastToOthers(room, client.playerId, {
        type: 'spellFx',
        spellId: msg.spellId.slice(0, 32),
        x: msg.x,
        z: msg.z,
        color,
        playerId: client.playerId,
        playerName: client.peer.name,
      });
      break;
    }

    case 'codexDiscovery': {
      const entry = msg.entry;
      if (!entry || typeof entry !== 'object' || typeof entry.templateKey !== 'string') return;

      const existingIdx = room.codex.findIndex((e) => e.templateKey === entry.templateKey);
      if (existingIdx >= 0) {
        room.codex[existingIdx] = entry;
      } else if (room.codex.length < MAX_CODEX_PER_ROOM) {
        room.codex.push(entry);
      }

      broadcastToOthers(room, client.playerId, {
        type: 'codexDiscovery',
        entry,
        playerId: client.playerId,
        playerName: client.peer.name,
      });
      break;
    }

    case 'waystonePlaced': {
      const waystone = msg.waystone;
      if (
        !waystone ||
        typeof waystone !== 'object' ||
        typeof waystone.id !== 'string' ||
        typeof waystone.x !== 'number' ||
        typeof waystone.z !== 'number'
      ) {
        return;
      }

      const exists = room.waystones.some((w) => w.id === waystone.id);
      if (!exists && room.waystones.length < MAX_WAYSTONES_PER_ROOM) {
        room.waystones.push(waystone);
      }

      broadcastToOthers(room, client.playerId, {
        type: 'waystonePlaced',
        waystone,
        playerId: client.playerId,
        playerName: client.peer.name,
      });
      break;
    }

    case 'musicNote': {
      if (typeof msg.noteIndex !== 'number' || !Number.isFinite(msg.noteIndex)) return;
      if (typeof msg.x !== 'number' || !Number.isFinite(msg.x)) return;
      if (typeof msg.z !== 'number' || !Number.isFinite(msg.z)) return;

      broadcastToOthers(room, client.playerId, {
        type: 'musicNote',
        noteIndex: Math.floor(msg.noteIndex),
        x: msg.x,
        z: msg.z,
        playerId: client.playerId,
        playerName: client.peer.name,
      });
      break;
    }

    default:
      break;
  }
}

const server = createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }

  const safeRel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  let filePath = resolve(DIST_DIR, safeRel);
  if (!filePath.startsWith(DIST_DIR) || !existsSync(filePath) || statSync(filePath).isDirectory()) {
    filePath = resolve(DIST_DIR, 'index.html');
  }

  if (existsSync(filePath)) {
    const ext = extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(readFileSync(filePath));
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Wildhearth dist/ not built yet. Run npm run build.');
  }
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  const client = {
    playerId: randomUUID(),
    roomCode: null,
    peer: null,
  };
  ws._wildhearthAlive = true;

  ws.on('pong', () => {
    ws._wildhearthAlive = true;
  });

  ws.on('message', (data) => {
    handleMessage(client, ws, data);
  });

  ws.on('close', () => {
    leaveCurrentRoom(client);
  });

  ws.on('error', (err) => {
    console.warn(`[ws] client error (${client.playerId.slice(0, 8)}):`, err.message);
    leaveCurrentRoom(client);
  });
});

wss.on('error', (err) => {
  console.error('[ws] server error:', err);
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws._wildhearthAlive === false) {
      ws.terminate();
      continue;
    }
    ws._wildhearthAlive = false;
    try {
      ws.ping();
    } catch {
      ws.terminate();
    }
  }
}, HEARTBEAT_INTERVAL_MS);

wss.on('close', () => {
  clearInterval(heartbeat);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Wildhearth] Server + WebSocket co-op listening on http://0.0.0.0:${PORT}`);
});
