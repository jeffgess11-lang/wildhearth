import type { BiomeId, CodexEntry, ProceduralItem } from '../core/types';

const STORAGE_KEY = 'wildhearth_living_codex_v1';

/**
 * Shared Living Codex tracking every unique procedural item & fish discovered,
 * stamped with "First discovered by [Player Name] in [Biome]".
 */
export class LivingCodex {
  private entries = new Map<string, CodexEntry>();

  constructor() {
    this.load();
  }

  recordDiscovery(
    item: ProceduralItem,
    playerName: string,
    biome: BiomeId
  ): { entry: CodexEntry; isNew: boolean } {
    const existing = this.entries.get(item.templateKey);
    if (existing) {
      existing.timesFound += 1;
      if (item.weight !== undefined && (existing.bestWeight === undefined || item.weight > existing.bestWeight)) {
        existing.bestWeight = item.weight;
      }
      this.save();
      return { entry: existing, isNew: false };
    }

    const entry: CodexEntry = {
      templateKey: item.templateKey,
      name: item.baseType,
      category: item.category,
      rarity: item.rarity,
      iconShape: item.iconShape,
      primaryColor: item.primaryColor,
      accentColor: item.accentColor,
      biome,
      discoveredBy: playerName,
      discoveredAt: Date.now(),
      timesFound: 1,
      bestWeight: item.weight,
      sampleTags: [...item.tags],
    };
    this.entries.set(item.templateKey, entry);
    this.save();
    return { entry, isNew: true };
  }

  /** Merges a shared co-op discovery from a friend into the Living Codex */
  mergeRemoteEntry(remote: CodexEntry): boolean {
    if (!remote || !remote.templateKey) return false;
    const existing = this.entries.get(remote.templateKey);
    if (!existing) {
      this.entries.set(remote.templateKey, { ...remote });
      this.save();
      return true;
    }
    if (remote.discoveredAt < existing.discoveredAt) {
      existing.discoveredBy = remote.discoveredBy;
      existing.discoveredAt = remote.discoveredAt;
      existing.biome = remote.biome;
    }
    existing.timesFound = Math.max(existing.timesFound, remote.timesFound);
    this.save();
    return false;
  }

  getAll(): CodexEntry[] {
    return [...this.entries.values()].sort((a, b) => b.discoveredAt - a.discoveredAt);
  }

  count(): number {
    return this.entries.size;
  }

  private save(): void {
    try {
      const arr = [...this.entries.values()];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
    } catch {
      // Ignore storage quota / private mode failures
    }
  }

  private load(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const arr = JSON.parse(raw) as CodexEntry[];
      if (Array.isArray(arr)) {
        for (const e of arr) {
          if (e && typeof e.templateKey === 'string') this.entries.set(e.templateKey, e);
        }
      }
    } catch {
      // Start fresh on malformed storage
    }
  }
}
