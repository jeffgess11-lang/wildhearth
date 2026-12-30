import phase2Config from '../../data/phase2-config.json';
import type { EventBus } from '../core/events';
import type {
  EnchantmentId,
  ItemCategory,
  PlayerState,
  ProceduralItem,
  RarityTier,
  ToolKind,
} from '../core/types';
import type { Inventory } from '../items/Inventory';

export interface EnchantmentDef {
  id: EnchantmentId;
  name: string;
  compatibleTools: ToolKind[];
  auraColor: string;
  description: string;
}

export interface EnchantResult {
  success: boolean;
  message: string;
  tool?: ProceduralItem;
  enchantment?: EnchantmentDef;
}

interface EnchantingConfig {
  tablePosition: { x: number; z: number };
  interactRadius: number;
  manaCost: number;
  enchantments: Record<EnchantmentId, EnchantmentDef>;
}

const CATALYST_CATEGORIES: ReadonlySet<ItemCategory> = new Set<ItemCategory>([
  'reagent',
  'relic',
  'scroll',
]);

const RARITY_ORDER: readonly RarityTier[] = ['common', 'uncommon', 'rare', 'epic', 'mythic'];

const ENCHANTED_VALUE_MULT = 1.25;

/**
 * Tool enchanting system at the starter clearing Arcane Anvil
 * (implements `design/phase2-magic-farming.md` Section 4).
 */
export class EnchantingSystem {
  private readonly config: EnchantingConfig;
  private readonly events: EventBus;

  constructor(events: EventBus) {
    this.events = events;
    this.config = phase2Config.enchanting as unknown as EnchantingConfig;
  }

  getTablePosition(): { x: number; z: number } {
    return {
      x: this.config.tablePosition.x,
      z: this.config.tablePosition.z,
    };
  }

  isNearTable(x: number, z: number): boolean {
    const pos = this.config.tablePosition;
    return Math.hypot(x - pos.x, z - pos.z) <= this.config.interactRadius;
  }

  getManaCost(): number {
    return this.config.manaCost;
  }

  getEnchantableTools(inventory: Inventory): { slotIndex: number; item: ProceduralItem }[] {
    const result: { slotIndex: number; item: ProceduralItem }[] = [];
    for (let i = 0; i < inventory.slots.length; i++) {
      const item = inventory.slots[i];
      if (item && item.category === 'tool' && item.toolKind !== undefined) {
        result.push({ slotIndex: i, item });
      }
    }
    return result;
  }

  getCatalysts(inventory: Inventory): { slotIndex: number; item: ProceduralItem }[] {
    const result: { slotIndex: number; item: ProceduralItem }[] = [];
    for (let i = 0; i < inventory.slots.length; i++) {
      const item = inventory.slots[i];
      if (item && CATALYST_CATEGORIES.has(item.category)) {
        result.push({ slotIndex: i, item });
      }
    }
    return result;
  }

  getCompatibleEnchantments(tool: ProceduralItem): EnchantmentDef[] {
    const toolKind = tool.toolKind;
    if (!toolKind) return [];
    const existing = tool.enchantments ?? [];
    return Object.values(this.config.enchantments).filter(
      (def) => def.compatibleTools.includes(toolKind) && !existing.includes(def.id)
    );
  }

  applyEnchantment(
    toolSlot: number,
    catalystSlot: number,
    enchantmentId: EnchantmentId,
    inventory: Inventory,
    player: PlayerState
  ): EnchantResult {
    const tool = inventory.slots[toolSlot];
    if (!tool || tool.category !== 'tool' || !tool.toolKind) {
      return { success: false, message: 'Select a valid tool to enchant.' };
    }

    const catalyst = inventory.slots[catalystSlot];
    if (!catalyst || !CATALYST_CATEGORIES.has(catalyst.category) || catalyst.count < 1) {
      return {
        success: false,
        message: 'Select a valid catalyst (reagent, relic, or scroll).',
      };
    }

    const def = this.config.enchantments[enchantmentId];
    if (!def || !def.compatibleTools.includes(tool.toolKind)) {
      return {
        success: false,
        message: 'This enchantment is not compatible with the selected tool.',
      };
    }

    const existing = tool.enchantments ?? [];
    if (existing.includes(enchantmentId)) {
      return {
        success: false,
        message: `${tool.name} already bears ${def.name}.`,
      };
    }

    const manaCost = this.config.manaCost;
    if (player.mana < manaCost) {
      return {
        success: false,
        message: `Not enough mana (requires ${manaCost}).`,
      };
    }

    const consumed = inventory.consumeOneAt(catalystSlot);
    if (!consumed) {
      return { success: false, message: 'Failed to consume catalyst.' };
    }

    player.mana = Math.max(0, player.mana - manaCost);

    const wasUnenchanted = existing.length === 0;
    if (!tool.enchantments) {
      tool.enchantments = [];
    }
    tool.enchantments.push(enchantmentId);

    const rarityIdx = RARITY_ORDER.indexOf(tool.rarity);
    if (rarityIdx >= 0 && rarityIdx < RARITY_ORDER.length - 1) {
      tool.rarity = RARITY_ORDER[rarityIdx + 1];
    }

    if (!tool.tags.includes('Ley-Touched')) {
      tool.tags.push('Ley-Touched');
    }

    if (wasUnenchanted && !tool.name.startsWith('Enchanted ')) {
      tool.name = `Enchanted ${tool.name}`;
    }

    tool.value = Math.round(tool.value * ENCHANTED_VALUE_MULT);

    if (enchantmentId === 'infinite_water' && tool.maxWaterCharges !== undefined) {
      tool.waterCharges = tool.maxWaterCharges;
    }

    this.events.emit('enchant:applied', {
      tool,
      enchantmentId,
      auraColor: def.auraColor,
    });

    return {
      success: true,
      message: `Infused ${tool.name} with ${def.name}!`,
      tool,
      enchantment: def,
    };
  }
}
