import type {
  BiomeId,
  CodexEntry,
  CropId,
  EnchantmentId,
  ProceduralItem,
  SpellId,
  TimePhase,
  WaystoneEntry,
  WeatherKind,
} from './types';

export interface GameEvents {
  'item:pickedUp': { item: ProceduralItem; isNewCodex: boolean };
  'item:tossed': { item: ProceduralItem; x: number; z: number };
  'item:cooked': { item: ProceduralItem; x: number; z: number };
  'alchemy:crafted': { item: ProceduralItem };
  'alchemy:consumed': { item: ProceduralItem; manaRestored: number; buffText: string };
  'merchant:trade': { kind: 'buy' | 'sell'; label: string; goldDelta: number };
  'waystone:teleported': { waystone: WaystoneEntry };
  'waystone:placed': { waystone: WaystoneEntry };
  'net:peerJoined': { name: string };
  'net:peerLeft': { name: string };
  'net:remoteSpell': { playerName: string; spellId: SpellId; x: number; z: number; color: string };
  'net:musicNote': { playerName: string; noteIndex: number; x: number; z: number };
  'fish:cast': { x: number; z: number };
  'fish:splash': { x: number; z: number; intensity: number };
  'fish:bite': { x: number; z: number };
  'fish:caught': { item: ProceduralItem; isNewCodex: boolean };
  'fish:escaped': { reason: 'tension' | 'timeout' | 'cancelled' };
  'farm:tilled': { wx: number; wz: number };
  'farm:watered': { wx: number; wz: number };
  'farm:planted': { wx: number; wz: number; cropId: CropId };
  'farm:harvested': { wx: number; wz: number; cropId: CropId; count: number; replanted: boolean };
  'magic:cast': { spellId: SpellId; x: number; z: number; color: string };
  'magic:noMana': { spellId: SpellId; needed: number };
  'enchant:applied': { tool: ProceduralItem; enchantmentId: EnchantmentId; auraColor: string };
  'codex:discovered': { entry: CodexEntry };
  'biome:changed': { biome: BiomeId };
  'time:phaseChanged': { phase: TimePhase; day: number };
  'weather:changed': { weather: WeatherKind };
  'player:step': { x: number; z: number; surface: 'grass' | 'sand' | 'water' | 'stone' };
  'toast': { title: string; subtitle?: string; accent?: string };
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private listeners = new Map<keyof GameEvents, Set<Handler<unknown>>>();

  on<K extends keyof GameEvents>(event: K, handler: Handler<GameEvents[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler as Handler<unknown>);
    return () => set?.delete(handler as Handler<unknown>);
  }

  emit<K extends keyof GameEvents>(event: K, payload: GameEvents[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      try {
        fn(payload);
      } catch (err) {
        console.error(`[EventBus] Error in listener for "${String(event)}":`, err);
      }
    }
  }
}
