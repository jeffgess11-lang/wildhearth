import type { EnchantmentId, ModifierTag, ProceduralItem, ToolKind } from '../core/types';

export const HOTBAR_SLOTS = 6;
export const INVENTORY_SLOTS = 24;

/**
 * Manages hotbar + backpack slots, stackable procedural items, drag/swap,
 * and computes live passive bonuses from carried item modifier tags!
 */
export class Inventory {
  readonly slots: (ProceduralItem | null)[];
  activeHotbarIndex = 0;

  constructor(starterItems: ProceduralItem[] = []) {
    this.slots = new Array(INVENTORY_SLOTS).fill(null);
    starterItems.forEach((item, idx) => {
      if (idx < this.slots.length) this.slots[idx] = item;
    });
  }

  getActiveItem(): ProceduralItem | null {
    return this.slots[this.activeHotbarIndex] ?? null;
  }

  setActiveSlot(index: number): void {
    if (index >= 0 && index < HOTBAR_SLOTS) {
      this.activeHotbarIndex = index;
    }
  }

  addItem(item: ProceduralItem): boolean {
    if (item.stackable) {
      const sig = this.stackSignature(item);
      for (const existing of this.slots) {
        if (existing && existing.stackable && this.stackSignature(existing) === sig) {
          existing.count += item.count;
          return true;
        }
      }
    }
    const emptyIdx = this.slots.findIndex((s) => s === null);
    if (emptyIdx === -1) return false;
    this.slots[emptyIdx] = { ...item };
    return true;
  }

  removeOneAt(slotIndex: number): ProceduralItem | null {
    const item = this.slots[slotIndex];
    if (!item || item.category === 'tool') return null;
    if (item.count > 1) {
      item.count -= 1;
      return { ...item, id: `${item.id}_drop_${Date.now()}`, count: 1 };
    }
    this.slots[slotIndex] = null;
    return item;
  }

  consumeOneAt(slotIndex: number): boolean {
    const item = this.slots[slotIndex];
    if (!item || item.category === 'tool') return false;
    if (item.count > 1) {
      item.count -= 1;
    } else {
      this.slots[slotIndex] = null;
    }
    return true;
  }

  countEnchantment(id: EnchantmentId): number {
    let total = 0;
    for (const s of this.slots) {
      if (s?.enchantments?.includes(id)) total++;
    }
    return total;
  }

  hasEnchantment(id: EnchantmentId): boolean {
    return this.countEnchantment(id) > 0;
  }

  findTool(toolKind: ToolKind): ProceduralItem | null {
    for (const s of this.slots) {
      if (s?.toolKind === toolKind) return s;
    }
    return null;
  }

  swapSlots(a: number, b: number): void {
    if (a < 0 || b < 0 || a >= this.slots.length || b >= this.slots.length || a === b) return;
    const tmp = this.slots[a];
    this.slots[a] = this.slots[b];
    this.slots[b] = tmp;
  }

  countTag(tag: ModifierTag): number {
    let count = 0;
    for (const s of this.slots) {
      if (s && s.tags.includes(tag)) count++;
    }
    return count;
  }

  /** Magnetic items extend pickup vacuum pull radius */
  getMagnetRadius(): number {
    const magCount = Math.min(4, this.countTag('Magnetic'));
    return 1.65 + magCount * 0.75;
  }

  /** Ley-Touched items + Lucky-Catch Rod boost fishing & foraging rarity luck */
  getLuckBonus(): number {
    const ley = Math.min(0.6, this.countTag('Ley-Touched') * 0.09);
    const luckyRod = this.hasEnchantment('lucky_catch') ? 0.35 : 0;
    return ley + luckyRod;
  }

  /** Bioluminescent items passively add soft player glow at night */
  hasBioluminescentGlow(): boolean {
    return this.countTag('Bioluminescent') > 0;
  }

  private stackSignature(item: ProceduralItem): string {
    return `${item.name}|${item.rarity}|${[...item.tags].sort().join(',')}`;
  }
}
