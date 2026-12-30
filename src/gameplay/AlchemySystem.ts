import phase3Config from '../../data/phase3-config.json';
import type { EventBus } from '../core/events';
import type {
  BiomeId,
  ItemCategory,
  ModifierTag,
  PlayerState,
  ProceduralItem,
  RarityTier,
} from '../core/types';
import { BIOME_LABELS } from '../core/types';
import type { Inventory } from '../items/Inventory';

export interface AlchemyPreview {
  valid: boolean;
  name: string;
  category: 'food' | 'potion';
  rarity: RarityTier;
  tags: ModifierTag[];
  value: number;
  buffSummary: string;
  primaryColor: string;
  accentColor: string;
}

interface CauldronConfig {
  position: { x: number; z: number };
  interactRadius: number;
  minIngredients: number;
  maxIngredients: number;
}

interface ConsumableBuff {
  manaRestore: number;
  luckBonus: number;
  speedMult: number;
  durationSec: number;
  summary: string;
}

const COOKABLE_CATEGORIES: ReadonlySet<ItemCategory> = new Set<ItemCategory>([
  'forage',
  'crop',
  'fish',
  'reagent',
  'food',
  'relic',
]);

const CONSUMABLE_CATEGORIES: ReadonlySet<ItemCategory> = new Set<ItemCategory>([
  'food',
  'potion',
]);

const RARITY_ORDER: readonly RarityTier[] = ['common', 'uncommon', 'rare', 'epic', 'mythic'];

const SYNERGY_VALUE_MULT = 1.55;

const MANA_BY_RARITY: Record<RarityTier, number> = {
  common: 35,
  uncommon: 42,
  rare: 50,
  epic: 58,
  mythic: 65,
};

const LUCK_BY_RARITY: Record<RarityTier, number> = {
  common: 0.15,
  uncommon: 0.19,
  rare: 0.23,
  epic: 0.27,
  mythic: 0.3,
};

const BUFF_SPEED_MULT = 1.18;
const BUFF_DURATION_SEC = 45;

const POTION_PREFIX_BY_TAG: Partial<Record<ModifierTag, string>> = {
  'Ley-Touched': 'Ley-Infused',
  Bioluminescent: 'Luminous',
  Frostbound: 'Frostglass',
  'Sun-Baked': 'Sunfire',
  Dewy: 'Dewdrop',
  Ancient: 'Ancient',
  Volatile: 'Sparkling',
  Magnetic: 'Lodestone',
};

const FOOD_PREFIX_BY_TAG: Partial<Record<ModifierTag, string>> = {
  'Hearth-Cooked': 'Hearth-Seared',
  'Sun-Baked': 'Golden',
  Dewy: 'Spring-Herb',
  Bioluminescent: 'Glowcap',
  Frostbound: 'Chilled',
  'Ley-Touched': 'Starlit',
  Ancient: 'Heirloom',
};

const POTION_BASES: Record<RarityTier, string> = {
  common: 'Herbal Brew',
  uncommon: 'Alchemical Tonic',
  rare: 'Arcane Elixir',
  epic: 'Astral Draught',
  mythic: 'Wildhearth Philter',
};

const FOOD_BASES: Record<RarityTier, string> = {
  common: 'Hearth Stew',
  uncommon: 'Forager Medley',
  rare: 'Traveler Feast',
  epic: 'Solstice Banquet',
  mythic: 'Wildhearth Grand Feast',
};

let alchemyItemSeq = 1;

/**
 * Cauldron alchemy & consumable buff system for Wildhearth Phase 3.
 * Combines 2–4 forage/crop/fish/reagent/food/relic ingredients into synergistic
 * potions or hearth meals, and handles consuming food/potions for mana & buffs.
 */
export class AlchemySystem {
  private readonly events: EventBus;
  private readonly config: CauldronConfig;

  constructor(events: EventBus) {
    this.events = events;
    this.config = phase3Config.cauldron as CauldronConfig;
  }

  getCauldronPosition(): { x: number; z: number } {
    return {
      x: this.config.position.x,
      z: this.config.position.z,
    };
  }

  isNearCauldron(x: number, z: number): boolean {
    const pos = this.config.position;
    return Math.hypot(x - pos.x, z - pos.z) <= this.config.interactRadius;
  }

  getCookableSlots(inventory: Inventory): { slotIndex: number; item: ProceduralItem }[] {
    const result: { slotIndex: number; item: ProceduralItem }[] = [];
    for (let i = 0; i < inventory.slots.length; i++) {
      const item = inventory.slots[i];
      if (item && COOKABLE_CATEGORIES.has(item.category)) {
        result.push({ slotIndex: i, item });
      }
    }
    return result;
  }

  previewRecipe(slotIndices: number[], inventory: Inventory): AlchemyPreview {
    const emptyPreview: AlchemyPreview = {
      valid: false,
      name: `Select ${this.config.minIngredients}–${this.config.maxIngredients} Ingredients`,
      category: 'food',
      rarity: 'common',
      tags: [],
      value: 0,
      buffSummary: '',
      primaryColor: '#8d99ae',
      accentColor: '#edf2f4',
    };

    const resolved = this.resolveSelectedItems(slotIndices, inventory);
    if (!resolved) return emptyPreview;

    const { items } = resolved;
    const category = this.determineCategory(items);
    const mergedTags = this.mergeTags(items, category);
    const rarity = this.computeUpgradedRarity(items, mergedTags);
    const totalBaseValue = items.reduce((sum, it) => sum + it.value, 0);
    const value = Math.max(1, Math.round(totalBaseValue * SYNERGY_VALUE_MULT));

    const leadItem = this.pickLeadIngredient(items);
    const name = this.buildRecipeName(category, rarity, mergedTags, items);
    const buff = this.computeConsumableBuff(rarity, mergedTags);

    const primaryColor = leadItem.primaryColor;
    const accentColor =
      category === 'potion'
        ? leadItem.accentColor || '#76f7ff'
        : leadItem.accentColor || '#ffe38a';

    return {
      valid: true,
      name,
      category,
      rarity,
      tags: mergedTags,
      value,
      buffSummary: buff.summary,
      primaryColor,
      accentColor,
    };
  }

  craft(slotIndices: number[], inventory: Inventory, biome: BiomeId): ProceduralItem | null {
    const preview = this.previewRecipe(slotIndices, inventory);
    if (!preview.valid) return null;

    if (!this.canFitResult(slotIndices, preview, inventory)) {
      return null;
    }

    for (const idx of slotIndices) {
      if (!inventory.consumeOneAt(idx)) {
        return null;
      }
    }

    const biomeLabel = BIOME_LABELS[biome]?.name ?? biome;
    const crafted: ProceduralItem = {
      id: `alchemy_${alchemyItemSeq++}_${preview.category}`,
      templateKey: `alchemy_${preview.category}_${preview.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      name: preview.name,
      baseType: preview.category === 'potion' ? POTION_BASES[preview.rarity] : FOOD_BASES[preview.rarity],
      category: preview.category,
      iconShape: preview.category === 'potion' ? 'potion' : 'meal',
      biomeOrigin: biome,
      rarity: preview.rarity,
      tags: [...preview.tags],
      primaryColor: preview.primaryColor,
      accentColor: preview.accentColor,
      value: preview.value,
      stackable: true,
      count: 1,
      buffSummary: preview.buffSummary,
      description: `Cauldron-${preview.category === 'potion' ? 'brewed' : 'simmered'} in ${biomeLabel}. ${preview.buffSummary}.`,
    };

    if (!inventory.addItem(crafted)) {
      return null;
    }

    this.events.emit('alchemy:crafted', { item: crafted });
    return crafted;
  }

  consumeItem(slotIndex: number, inventory: Inventory, player: PlayerState): boolean {
    if (slotIndex < 0 || slotIndex >= inventory.slots.length) return false;
    const item = inventory.slots[slotIndex];
    if (!item || !CONSUMABLE_CATEGORIES.has(item.category)) return false;

    const consumedItem: ProceduralItem = { ...item, count: 1 };
    if (!inventory.consumeOneAt(slotIndex)) return false;

    const buff = this.computeConsumableBuff(consumedItem.rarity, consumedItem.tags);
    const prevMana = player.mana;
    player.mana = Math.min(player.maxMana, player.mana + buff.manaRestore);
    const manaRestored = Math.max(0, Math.round(player.mana - prevMana));

    player.buffLuckBonus = Math.max(player.buffLuckBonus, buff.luckBonus);
    player.buffSpeedMult = Math.max(player.buffSpeedMult, buff.speedMult);
    player.buffTimer = buff.durationSec;

    this.events.emit('alchemy:consumed', {
      item: consumedItem,
      manaRestored,
      buffText: consumedItem.buffSummary ?? buff.summary,
    });
    return true;
  }

  private resolveSelectedItems(
    slotIndices: number[],
    inventory: Inventory
  ): { items: ProceduralItem[] } | null {
    if (
      slotIndices.length < this.config.minIngredients ||
      slotIndices.length > this.config.maxIngredients
    ) {
      return null;
    }

    const neededPerSlot = new Map<number, number>();
    const items: ProceduralItem[] = [];

    for (const idx of slotIndices) {
      if (!Number.isInteger(idx) || idx < 0 || idx >= inventory.slots.length) {
        return null;
      }
      const item = inventory.slots[idx];
      if (!item || !COOKABLE_CATEGORIES.has(item.category)) {
        return null;
      }
      const nextCount = (neededPerSlot.get(idx) ?? 0) + 1;
      if (item.count < nextCount) {
        return null;
      }
      neededPerSlot.set(idx, nextCount);
      items.push(item);
    }

    return { items };
  }

  private determineCategory(items: ProceduralItem[]): 'food' | 'potion' {
    let potionScore = 0;
    let foodScore = 0;

    for (const item of items) {
      if (item.category === 'reagent' || item.category === 'relic') {
        potionScore += 2.0;
      } else if (item.category === 'fish' || item.category === 'crop' || item.category === 'food') {
        foodScore += 2.0;
      } else if (item.category === 'forage') {
        foodScore += 1.4;
      }

      if (item.tags.includes('Ley-Touched')) potionScore += 1.1;
      if (item.tags.includes('Bioluminescent')) potionScore += 0.9;
      if (item.tags.includes('Sun-Baked') || item.tags.includes('Hearth-Cooked')) foodScore += 0.7;
    }

    return potionScore >= foodScore ? 'potion' : 'food';
  }

  private mergeTags(items: ProceduralItem[], category: 'food' | 'potion'): ModifierTag[] {
    const merged = new Set<ModifierTag>();
    for (const item of items) {
      for (const tag of item.tags) {
        merged.add(tag);
      }
    }
    if (category === 'food') {
      merged.add('Hearth-Cooked');
    }
    return [...merged];
  }

  private computeUpgradedRarity(items: ProceduralItem[], mergedTags: ModifierTag[]): RarityTier {
    let maxIdx = 0;
    for (const item of items) {
      const idx = RARITY_ORDER.indexOf(item.rarity);
      if (idx > maxIdx) maxIdx = idx;
    }
    // Combining 2+ ingredients guarantees at least Uncommon, and 3+ or rich tag synergy upgrades +1 tier
    const synergyBump = items.length >= 3 || mergedTags.length >= 3 ? 1 : 0;
    const upgradedIdx = Math.min(RARITY_ORDER.length - 1, Math.max(1, maxIdx + synergyBump));
    return RARITY_ORDER[upgradedIdx];
  }

  private pickLeadIngredient(items: ProceduralItem[]): ProceduralItem {
    let best = items[0];
    for (const item of items) {
      const itemIdx = RARITY_ORDER.indexOf(item.rarity);
      const bestIdx = RARITY_ORDER.indexOf(best.rarity);
      if (itemIdx > bestIdx || (itemIdx === bestIdx && item.value > best.value)) {
        best = item;
      }
    }
    return best;
  }

  private buildRecipeName(
    category: 'food' | 'potion',
    rarity: RarityTier,
    tags: ModifierTag[],
    items: ProceduralItem[]
  ): string {
    const prefixTable = category === 'potion' ? POTION_PREFIX_BY_TAG : FOOD_PREFIX_BY_TAG;
    let prefix = category === 'potion' ? 'Arcane' : 'Hearty';
    for (const tag of tags) {
      const match = prefixTable[tag];
      if (match) {
        prefix = match;
        break;
      }
    }

    const base = category === 'potion' ? POTION_BASES[rarity] : FOOD_BASES[rarity];
    const hasFish = items.some((i) => i.category === 'fish');
    if (category === 'food' && hasFish && rarity === 'common') {
      return `${prefix} River Chowder`;
    }
    return `${prefix} ${base}`;
  }

  private computeConsumableBuff(rarity: RarityTier, tags: ModifierTag[]): ConsumableBuff {
    let manaBonus = 0;
    let luckExtra = 0;

    if (tags.includes('Ley-Touched')) {
      manaBonus += 5;
      luckExtra += 0.03;
    }
    if (tags.includes('Bioluminescent')) {
      luckExtra += 0.02;
    }
    if (tags.includes('Hearth-Cooked')) {
      manaBonus += 3;
    }

    const manaRestore = Math.min(65, Math.max(35, MANA_BY_RARITY[rarity] + manaBonus));
    const luckBonus = Math.min(
      0.3,
      Math.max(0.15, Math.round((LUCK_BY_RARITY[rarity] + luckExtra) * 100) / 100)
    );
    const speedMult = BUFF_SPEED_MULT;
    const durationSec = BUFF_DURATION_SEC;

    const luckPct = Math.round(luckBonus * 100);
    const speedPct = Math.round((speedMult - 1) * 100);
    const summary = `+${manaRestore} Mana · +${luckPct}% Luck & +${speedPct}% Speed (${durationSec}s)`;

    return { manaRestore, luckBonus, speedMult, durationSec, summary };
  }

  private canFitResult(
    slotIndices: number[],
    preview: AlchemyPreview,
    inventory: Inventory
  ): boolean {
    if (inventory.slots.some((s) => s === null)) return true;

    const countsToConsume = new Map<number, number>();
    for (const idx of slotIndices) {
      countsToConsume.set(idx, (countsToConsume.get(idx) ?? 0) + 1);
    }
    for (const [idx, needed] of countsToConsume.entries()) {
      const slotItem = inventory.slots[idx];
      if (slotItem && slotItem.count === needed) {
        return true;
      }
    }

    const sig = `${preview.name}|${preview.rarity}|${[...preview.tags].sort().join(',')}`;
    return inventory.slots.some(
      (s) =>
        s !== null &&
        s.stackable &&
        `${s.name}|${s.rarity}|${[...s.tags].sort().join(',')}` === sig
    );
  }
}
