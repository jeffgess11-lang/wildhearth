import phase2Config from '../../data/phase2-config.json';
import { SeededRNG } from '../core/rng';
import type {
  BiomeId,
  CropId,
  ItemCategory,
  ItemIconShape,
  ModifierTag,
  ProceduralItem,
  RarityTier,
  TimePhase,
  WeatherKind,
} from '../core/types';

interface BaseTemplate {
  key: string;
  name: string;
  category: ItemCategory;
  iconShape: ItemIconShape;
  biomes: BiomeId[];
  primaryColor: string;
  accentColor: string;
  baseValue: number;
  defaultTags: ModifierTag[];
  minDepth?: number;
  preferredPhases?: TimePhase[];
  preferredWeather?: WeatherKind[];
  weightRange?: [number, number];
  baseRarityBias?: number;
  description: string;
}

const FORAGE_TEMPLATES: readonly BaseTemplate[] = [
  {
    key: 'sunberry',
    name: 'Sunberry',
    category: 'forage',
    iconShape: 'berry',
    biomes: ['sunmeadow'],
    primaryColor: '#ff785a',
    accentColor: '#ffe07a',
    baseValue: 14,
    defaultTags: ['Sun-Baked'],
    description: 'Sweet golden-blushed meadow berries warm from the midday sun.',
  },
  {
    key: 'golden_wheat',
    name: 'Wild Amber Wheat',
    category: 'forage',
    iconShape: 'wheat',
    biomes: ['sunmeadow'],
    primaryColor: '#f2c14e',
    accentColor: '#fff2b0',
    baseValue: 12,
    defaultTags: ['Sun-Baked'],
    description: 'Tall rustling grain prized for hearty hearth bread and cozy brews.',
  },
  {
    key: 'dew_clover',
    name: 'Dewdrop Clover',
    category: 'forage',
    iconShape: 'herb',
    biomes: ['sunmeadow', 'mistwood'],
    primaryColor: '#58d68d',
    accentColor: '#a8f9ff',
    baseValue: 18,
    defaultTags: ['Dewy'],
    description: 'Crisp four-leaf sprigs holding beads of morning condensation.',
  },
  {
    key: 'glowcap',
    name: 'Mistwood Glowcap',
    category: 'reagent',
    iconShape: 'mushroom',
    biomes: ['mistwood'],
    primaryColor: '#56f0d8',
    accentColor: '#c38dff',
    baseValue: 26,
    defaultTags: ['Bioluminescent', 'Ley-Touched'],
    description: 'Softly pulsing teal fungus that illuminates dark forest trails.',
  },
  {
    key: 'whisper_spore',
    name: 'Whispering Morel',
    category: 'reagent',
    iconShape: 'mushroom',
    biomes: ['mistwood'],
    primaryColor: '#b57cff',
    accentColor: '#76f7ff',
    baseValue: 32,
    defaultTags: ['Ley-Touched'],
    description: 'Spongy violet cap humming faintly near ancient shrines.',
  },
  {
    key: 'ley_shard',
    name: 'Ley Crystal Shard',
    category: 'reagent',
    iconShape: 'crystal',
    biomes: ['sunmeadow', 'mistwood'],
    primaryColor: '#69d9ff',
    accentColor: '#f5d0ff',
    baseValue: 48,
    defaultTags: ['Ley-Touched', 'Magnetic'],
    baseRarityBias: 0.25,
    description: 'A humming prism of condensed wild magic—catalyst for future enchantments.',
  },
  {
    key: 'moss_amber',
    name: 'Hollow Amber Pebble',
    category: 'relic',
    iconShape: 'crystal',
    biomes: ['sunmeadow', 'mistwood', 'amber_dunes'],
    primaryColor: '#ffae42',
    accentColor: '#fff0b3',
    baseValue: 38,
    defaultTags: ['Bouncy', 'Ancient'],
    baseRarityBias: 0.15,
    description: 'Smooth resin stone with ancient firefly light trapped inside.',
  },
  {
    key: 'dune_glass',
    name: 'Sun-Fused Dune Glass',
    category: 'relic',
    iconShape: 'crystal',
    biomes: ['amber_dunes'],
    primaryColor: '#ff9d42',
    accentColor: '#fff4b8',
    baseValue: 44,
    defaultTags: ['Sun-Baked', 'Ancient'],
    baseRarityBias: 0.2,
    description: 'Warm amber prism melted by centuries of desert sun.',
  },
  {
    key: 'cactus_fig',
    name: 'Oasis Prickle Fig',
    category: 'forage',
    iconShape: 'berry',
    biomes: ['amber_dunes'],
    primaryColor: '#ff5e78',
    accentColor: '#ffd466',
    baseValue: 26,
    defaultTags: ['Dewy', 'Sun-Baked'],
    description: 'Juicy desert fruit bursting with cool oasis nectar.',
  },
  {
    key: 'frost_crystal',
    name: 'Glacier Quartz Shard',
    category: 'reagent',
    iconShape: 'crystal',
    biomes: ['frostpeak'],
    primaryColor: '#7be8ff',
    accentColor: '#ffffff',
    baseValue: 52,
    defaultTags: ['Frostbound', 'Ley-Touched'],
    baseRarityBias: 0.24,
    description: 'Chime-clear alpine crystal that hums softly in cold wind.',
  },
  {
    key: 'bog_blossom',
    name: 'Bogwhisper Nightlily',
    category: 'reagent',
    iconShape: 'lotus',
    biomes: ['bogwhisper'],
    primaryColor: '#56f59e',
    accentColor: '#d9ff85',
    baseValue: 46,
    defaultTags: ['Dewy', 'Bioluminescent'],
    baseRarityBias: 0.22,
    description: 'Luminous marsh flower coveted for potent cauldron elixirs.',
  },
  {
    key: 'astral_prism',
    name: 'Astral Starshard',
    category: 'reagent',
    iconShape: 'crystal',
    biomes: ['astral_hollow'],
    primaryColor: '#c98aff',
    accentColor: '#72fff0',
    baseValue: 82,
    defaultTags: ['Ley-Touched', 'Bioluminescent', 'Magnetic'],
    baseRarityBias: 0.42,
    description: 'Pure crystallized ley-line resonance harvested in Astral Hollow.',
  },
];

const FISH_TEMPLATES: readonly BaseTemplate[] = [
  {
    key: 'sunfin_dace',
    name: 'Sunfin Dace',
    category: 'fish',
    iconShape: 'fish',
    biomes: ['sunmeadow'],
    primaryColor: '#f6a84c',
    accentColor: '#fff2a6',
    baseValue: 22,
    defaultTags: ['Sun-Baked'],
    weightRange: [0.8, 3.2],
    preferredPhases: ['dawn', 'day', 'golden'],
    description: 'Darting bronze-scaled river fish that leaps toward sunlit ripples.',
  },
  {
    key: 'pond_loach',
    name: 'Dewscale Loach',
    category: 'fish',
    iconShape: 'fish',
    biomes: ['sunmeadow', 'mistwood'],
    primaryColor: '#69c2a3',
    accentColor: '#c4f5ff',
    baseValue: 24,
    defaultTags: ['Dewy'],
    weightRange: [1.1, 4.4],
    preferredWeather: ['rain', 'mist'],
    description: 'Plump whiskered bottom-dweller that loves gentle rain showers.',
  },
  {
    key: 'lantern_koi',
    name: 'Lantern Koi',
    category: 'fish',
    iconShape: 'fish',
    biomes: ['sunmeadow', 'mistwood'],
    primaryColor: '#ff6e54',
    accentColor: '#ffe994',
    baseValue: 44,
    defaultTags: ['Bioluminescent', 'Ley-Touched'],
    weightRange: [2.4, 7.5],
    preferredPhases: ['golden', 'dusk', 'night'],
    baseRarityBias: 0.18,
    description: 'Serene ornamental carp whose scales glow like drifting paper lanterns.',
  },
  {
    key: 'mist_trout',
    name: 'Mistwood Ghost Trout',
    category: 'fish',
    iconShape: 'fish',
    biomes: ['mistwood'],
    primaryColor: '#7be0ff',
    accentColor: '#d9b8ff',
    baseValue: 48,
    defaultTags: ['Bioluminescent', 'Frostbound'],
    weightRange: [2.0, 6.8],
    preferredWeather: ['mist', 'rain'],
    baseRarityBias: 0.22,
    description: 'Translucent turquoise trout shimmering like moonlight beneath mossy banks.',
  },
  {
    key: 'astral_leviathan',
    name: 'Glimmerback Leviathan',
    category: 'fish',
    iconShape: 'leviathan',
    biomes: ['sunmeadow', 'mistwood'],
    primaryColor: '#9b7dff',
    accentColor: '#64ffe6',
    baseValue: 135,
    defaultTags: ['Ley-Touched', 'Bioluminescent', 'Ancient'],
    weightRange: [14.0, 34.5],
    minDepth: 0.45,
    preferredPhases: ['dusk', 'night'],
    baseRarityBias: 0.55,
    description: 'A mythical luminous pond sovereign trailing stardust eddies in deep water.',
  },
  {
    key: 'sunken_chest',
    name: 'Waterlogged Relic Coffer',
    category: 'relic',
    iconShape: 'chest',
    biomes: ['sunmeadow', 'mistwood'],
    primaryColor: '#c98842',
    accentColor: '#ffd866',
    baseValue: 95,
    defaultTags: ['Ancient', 'Magnetic'],
    minDepth: 0.32,
    baseRarityBias: 0.38,
    description: 'Barnacle-kissed ironwood box dredged from the deep pond floor.',
  },
  {
    key: 'lost_ring',
    name: 'Lost Wayfarer Ring',
    category: 'relic',
    iconShape: 'ring',
    biomes: ['sunmeadow', 'mistwood'],
    primaryColor: '#ffd166',
    accentColor: '#7af0ff',
    baseValue: 88,
    defaultTags: ['Magnetic', 'Ley-Touched'],
    baseRarityBias: 0.34,
    description: 'An engraved band humming with mild attraction magic—pulls nearby loot closer.',
  },
  {
    key: 'spell_scroll',
    name: 'Waterlogged Spell Scroll',
    category: 'scroll',
    iconShape: 'scroll',
    biomes: ['sunmeadow', 'mistwood', 'amber_dunes', 'frostpeak', 'bogwhisper', 'astral_hollow'],
    primaryColor: '#efe2c3',
    accentColor: '#74d7ff',
    baseValue: 74,
    defaultTags: ['Ley-Touched', 'Dewy'],
    baseRarityBias: 0.3,
    description: 'Sealed parchment etched with ancient glyphs — potent enchanting catalyst!',
  },
  {
    key: 'oasis_perch',
    name: 'Golden Oasis Perch',
    category: 'fish',
    iconShape: 'fish',
    biomes: ['amber_dunes'],
    primaryColor: '#ffb84d',
    accentColor: '#66f0d8',
    baseValue: 38,
    defaultTags: ['Sun-Baked', 'Dewy'],
    weightRange: [1.5, 5.2],
    description: 'Shimmering desert pond fish with emerald fins.',
  },
  {
    key: 'frost_pike',
    name: 'Glacier Glass Pike',
    category: 'fish',
    iconShape: 'fish',
    biomes: ['frostpeak'],
    primaryColor: '#8ae8ff',
    accentColor: '#ffffff',
    baseValue: 56,
    defaultTags: ['Frostbound', 'Bioluminescent'],
    weightRange: [3.2, 9.8],
    baseRarityBias: 0.25,
    description: 'Crystalline cold-water hunter caught near Frostpeak springs.',
  },
  {
    key: 'bog_eel',
    name: 'Whispering Lantern Eel',
    category: 'fish',
    iconShape: 'fish',
    biomes: ['bogwhisper'],
    primaryColor: '#56e89a',
    accentColor: '#fff080',
    baseValue: 54,
    defaultTags: ['Bioluminescent', 'Dewy'],
    weightRange: [2.2, 7.6],
    baseRarityBias: 0.24,
    description: 'Slender glowing marsh swimmer that lights muddy reeds.',
  },
  {
    key: 'astral_koi',
    name: 'Starlight Void Koi',
    category: 'fish',
    iconShape: 'leviathan',
    biomes: ['astral_hollow'],
    primaryColor: '#c482ff',
    accentColor: '#6effec',
    baseValue: 145,
    defaultTags: ['Ley-Touched', 'Bioluminescent', 'Ancient'],
    weightRange: [8.0, 26.0],
    baseRarityBias: 0.55,
    description: 'A celestial koi swimming through ley-saturated Astral pools.',
  },
];

interface PrefixDef {
  label: string;
  tag: ModifierTag;
  valueMult: number;
  tint?: string;
}

const PREFIXES: readonly PrefixDef[] = [
  { label: 'Dewy', tag: 'Dewy', valueMult: 1.15, tint: '#8ef5ff' },
  { label: 'Magnetic', tag: 'Magnetic', valueMult: 1.25, tint: '#9cb8ff' },
  { label: 'Bouncy', tag: 'Bouncy', valueMult: 1.1, tint: '#ffe066' },
  { label: 'Volatile', tag: 'Volatile', valueMult: 1.2, tint: '#ff7f50' },
  { label: 'Ley-Touched', tag: 'Ley-Touched', valueMult: 1.4, tint: '#b48cff' },
  { label: 'Sun-Baked', tag: 'Sun-Baked', valueMult: 1.25, tint: '#ffc15e' },
  { label: 'Frostbound', tag: 'Frostbound', valueMult: 1.3, tint: '#a6e4ff' },
  { label: 'Glowing', tag: 'Bioluminescent', valueMult: 1.35, tint: '#63ffd9' },
  { label: 'Ancient', tag: 'Ancient', valueMult: 1.45, tint: '#e8c47c' },
];

const SUFFIXES: readonly { label: string; minRarity: RarityTier; bonusTag?: ModifierTag }[] = [
  { label: 'of the Meadow', minRarity: 'uncommon' },
  { label: 'of Still Waters', minRarity: 'rare', bonusTag: 'Dewy' },
  { label: 'of the Ley', minRarity: 'rare', bonusTag: 'Ley-Touched' },
  { label: 'of Whispering Pines', minRarity: 'epic', bonusTag: 'Bioluminescent' },
  { label: 'of the Wildhearth', minRarity: 'mythic', bonusTag: 'Ancient' },
];

const RARITY_ORDER: readonly RarityTier[] = ['common', 'uncommon', 'rare', 'epic', 'mythic'];
const RARITY_MULT: Record<RarityTier, number> = {
  common: 1.0,
  uncommon: 1.35,
  rare: 1.9,
  epic: 2.8,
  mythic: 4.5,
};

let itemSeq = 1;

export class ItemGenerator {
  private rng: SeededRNG;

  constructor(seed = 88421) {
    this.rng = new SeededRNG(seed);
  }

  createStarterTools(): ProceduralItem[] {
    return [
      {
        id: 'tool_fishing_rod',
        templateKey: 'hearth_fishing_rod',
        name: 'Willowhearth Fishing Rod',
        baseType: 'Fishing Rod',
        category: 'tool',
        iconShape: 'rod',
        biomeOrigin: 'sunmeadow',
        rarity: 'uncommon',
        tags: ['Dewy', 'Ley-Touched'],
        primaryColor: '#b57b45',
        accentColor: '#76e8ff',
        value: 60,
        stackable: false,
        count: 1,
        toolKind: 'fishing_rod',
        enchantments: [],
        description: 'Hold Click / Space near water to charge and cast. Enchantable at the Arcane Anvil.',
      },
      {
        id: 'tool_wand',
        templateKey: 'starlight_wand',
        name: 'Starlight Arcane Wand',
        baseType: 'Arcane Wand',
        category: 'tool',
        iconShape: 'wand',
        biomeOrigin: 'astral_hollow',
        rarity: 'rare',
        tags: ['Ley-Touched', 'Bioluminescent'],
        primaryColor: '#8d6542',
        accentColor: '#9e7bff',
        value: 85,
        stackable: false,
        count: 1,
        toolKind: 'wand',
        enchantments: [],
        description: 'Hold to reveal your Spell Bar. Click / Space casts your selected spell toward your cursor!',
      },
      {
        id: 'tool_hoe',
        templateKey: 'hearth_hoe',
        name: 'Copperleaf Garden Hoe',
        baseType: 'Garden Hoe',
        category: 'tool',
        iconShape: 'hoe',
        biomeOrigin: 'sunmeadow',
        rarity: 'common',
        tags: ['Sun-Baked'],
        primaryColor: '#c78a4e',
        accentColor: '#98e072',
        value: 45,
        stackable: false,
        count: 1,
        toolKind: 'hoe',
        enchantments: [],
        description: 'Click or press E on grass/moss to till soil, or harvest ripe crops. Enchant with Auto-Replant!',
      },
      {
        id: 'tool_watering_can',
        templateKey: 'dew_watering_can',
        name: 'Dewdrop Watering Can',
        baseType: 'Watering Can',
        category: 'tool',
        iconShape: 'watering_can',
        biomeOrigin: 'sunmeadow',
        rarity: 'common',
        tags: ['Dewy'],
        primaryColor: '#5fa8c9',
        accentColor: '#a6f4ff',
        value: 45,
        stackable: false,
        count: 1,
        toolKind: 'watering_can',
        waterCharges: 12,
        maxWaterCharges: 12,
        enchantments: [],
        description: 'Waters tilled soil so crops grow. Refill at any water edge — or enchant with Infinite-Water!',
      },
      this.createSeedPacket('sunwheat', 6),
      {
        id: 'tool_lantern',
        templateKey: 'hearth_lantern',
        name: 'Wispglass Lantern',
        baseType: 'Lantern',
        category: 'tool',
        iconShape: 'lantern',
        biomeOrigin: 'mistwood',
        rarity: 'uncommon',
        tags: ['Bioluminescent'],
        primaryColor: '#f5b041',
        accentColor: '#fff5b8',
        value: 55,
        stackable: false,
        count: 1,
        toolKind: 'lantern',
        enchantments: [],
        description: 'Press F or click when held to toggle warm golden light. Enchant with Ley-Siphoning for mana regen.',
      },
      this.createSeedPacket('glowcap_crop', 4),
      {
        id: 'tool_basket',
        templateKey: 'forager_satchel',
        name: 'Magnet-Woven Satchel',
        baseType: 'Foraging Basket',
        category: 'tool',
        iconShape: 'basket',
        biomeOrigin: 'sunmeadow',
        rarity: 'common',
        tags: ['Magnetic'],
        primaryColor: '#c79758',
        accentColor: '#88d8ff',
        value: 40,
        stackable: false,
        count: 1,
        toolKind: 'basket',
        enchantments: [],
        description: 'Woven with copper thread—passively pulls nearby loose items into your hands.',
      },
      this.createSeedPacket('starberry', 4),
      this.createSeedPacket('mist_lotus', 3),
      {
        id: 'starter_ley_shard',
        templateKey: 'ley_shard',
        name: 'Ley Crystal Shard',
        baseType: 'Ley Crystal Shard',
        category: 'reagent',
        iconShape: 'crystal',
        biomeOrigin: 'mistwood',
        rarity: 'rare',
        tags: ['Ley-Touched', 'Magnetic'],
        primaryColor: '#69d9ff',
        accentColor: '#f5d0ff',
        value: 48,
        stackable: true,
        count: 3,
        description: 'Humming prism of wild magic — slot into the Enchanting Table (K) to enchant tools!',
      },
    ];
  }

  createSeedPacket(cropId: CropId, count = 1): ProceduralItem {
    const cfg = phase2Config.farming.crops[cropId];
    return {
      id: `seed_${itemSeq++}_${cropId}`,
      templateKey: cfg.seedKey,
      name: cfg.seedName,
      baseType: cfg.seedName,
      category: 'seed',
      iconShape: 'seed',
      biomeOrigin: cfg.preferredBiome as BiomeId,
      rarity: cropId === 'mist_lotus' ? 'rare' : cropId === 'glowcap_crop' ? 'uncommon' : 'common',
      tags: [...(cfg.defaultTags as ModifierTag[])],
      primaryColor: cfg.primaryColor,
      accentColor: cfg.accentColor,
      value: Math.round(cfg.baseValue * 0.4),
      stackable: true,
      count,
      cropId,
      description: `Plant on tilled soil (Click / E). Grows fastest in ${
        cfg.preferredBiome === 'mistwood' ? 'Mistwood' : 'Sunmeadow'
      }.`,
    };
  }

  createHarvestedCrop(cropId: CropId, biome: BiomeId, luckBonus = 0): ProceduralItem {
    const cfg = phase2Config.farming.crops[cropId];
    const shape: ItemIconShape =
      cropId === 'sunwheat'
        ? 'wheat'
        : cropId === 'glowcap_crop'
          ? 'mushroom'
          : cropId === 'starberry'
            ? 'berry'
            : 'lotus';
    const template: BaseTemplate = {
      key: `crop_${cropId}`,
      name: cfg.name,
      category: 'crop',
      iconShape: shape,
      biomes: [biome],
      primaryColor: cfg.primaryColor,
      accentColor: cfg.accentColor,
      baseValue: cfg.baseValue,
      defaultTags: cfg.defaultTags as ModifierTag[],
      baseRarityBias: cropId === 'mist_lotus' ? 0.28 : 0.1,
      description: `Freshly harvested ${cfg.name} grown in ${
        biome === 'mistwood' ? 'Mistwood' : 'Sunmeadow'
      } soil.`,
    };
    return this.buildItem(template, biome, luckBonus, this.rng);
  }

  createCookedItem(raw: ProceduralItem): ProceduralItem {
    const tags = new Set<ModifierTag>(raw.tags);
    tags.add('Hearth-Cooked');
    return {
      ...raw,
      id: `cooked_${itemSeq++}_${raw.templateKey}`,
      templateKey: `cooked_${raw.templateKey}`,
      name: `Roasted ${raw.baseType}`,
      baseType: `Roasted ${raw.baseType}`,
      category: 'food',
      iconShape: 'meal',
      tags: [...tags],
      primaryColor: '#e88b3c',
      accentColor: '#ffe38a',
      value: Math.round(raw.value * 2),
      description: `Cozy flame-seared ${raw.baseType} cooked by Hearth Fireball—warm and aromatic!`,
    };
  }

  createLeyShard(count = 1): ProceduralItem {
    return {
      id: `ley_${itemSeq++}`,
      templateKey: 'ley_shard',
      name: 'Ley Crystal Shard',
      baseType: 'Ley Crystal Shard',
      category: 'reagent',
      iconShape: 'crystal',
      biomeOrigin: 'mistwood',
      rarity: 'rare',
      tags: ['Ley-Touched', 'Magnetic'],
      primaryColor: '#69d9ff',
      accentColor: '#f5d0ff',
      value: 48,
      stackable: true,
      count,
      description: 'Humming prism of wild magic — used for enchanting or alchemy.',
    };
  }

  createWaystoneKit(count = 1): ProceduralItem {
    return {
      id: `wskit_${itemSeq++}`,
      templateKey: 'waystone_kit',
      name: 'Portable Waystone',
      baseType: 'Portable Waystone',
      category: 'relic',
      iconShape: 'waystone',
      biomeOrigin: 'astral_hollow',
      rarity: 'rare',
      tags: ['Ley-Touched', 'Ancient'],
      primaryColor: '#68e8ff',
      accentColor: '#c98aff',
      value: 60,
      stackable: true,
      count,
      description: 'Open Warp (P) and click "Place Waystone Here" to anchor a fast-travel spire anywhere!',
    };
  }

  generateForageItem(biome: BiomeId, luckBonus = 0, customRng?: SeededRNG): ProceduralItem {
    const r = customRng ?? this.rng;
    const filtered = FORAGE_TEMPLATES.filter((t) => t.biomes.includes(biome));
    const pool = filtered.length > 0 ? filtered : FORAGE_TEMPLATES;
    const template = r.pick(pool);
    return this.buildItem(template, biome, luckBonus, r);
  }

  generateFishCatch(params: {
    biome: BiomeId;
    depth: number;
    phase: TimePhase;
    weather: WeatherKind;
    luckBonus: number;
  }): ProceduralItem {
    const { biome, depth, phase, weather, luckBonus } = params;
    const matched = FISH_TEMPLATES.filter((t) => {
      if (!t.biomes.includes(biome)) return false;
      if (t.minDepth !== undefined && depth < t.minDepth) return false;
      return true;
    });
    const candidates = matched.length > 0 ? matched : FISH_TEMPLATES;
    const weighted = candidates.map((t) => {
      let w = t.category === 'fish' ? 10 : 3.2;
      if (t.key === 'astral_leviathan') w = 1.4 + depth * 2.2;
      if (t.preferredPhases?.includes(phase)) w *= 1.8;
      if (t.preferredWeather?.includes(weather)) w *= 1.65;
      if (t.baseRarityBias) w *= 1 + luckBonus * 1.4;
      return { item: t, weight: w };
    });

    const template = this.rng.weightedPick(weighted);
    const item = this.buildItem(template, biome, luckBonus + depth * 0.25, this.rng);
    if (template.weightRange) {
      const [minW, maxW] = template.weightRange;
      const rarityScale = 1 + RARITY_ORDER.indexOf(item.rarity) * 0.16;
      item.weight = Math.round(this.rng.range(minW, maxW) * rarityScale * 10) / 10;
    }
    return item;
  }

  private buildItem(
    template: BaseTemplate,
    biome: BiomeId,
    luckBonus: number,
    r: SeededRNG
  ): ProceduralItem {
    const rarity = this.rollRarity((template.baseRarityBias ?? 0) + luckBonus, r);
    const rarityIdx = RARITY_ORDER.indexOf(rarity);

    const tags = new Set<ModifierTag>(template.defaultTags);
    let prefix: PrefixDef | null = null;
    if (rarityIdx >= 1 || r.chance(0.45)) {
      prefix = r.pick(PREFIXES);
      tags.add(prefix.tag);
    }

    let suffixLabel = '';
    if (rarityIdx >= 2) {
      const eligible = SUFFIXES.filter((s) => RARITY_ORDER.indexOf(s.minRarity) <= rarityIdx);
      if (eligible.length > 0 && r.chance(0.72)) {
        const chosen = r.pick(eligible);
        suffixLabel = ` ${chosen.label}`;
        if (chosen.bonusTag) tags.add(chosen.bonusTag);
      }
    }

    const displayName = `${prefix ? prefix.label + ' ' : ''}${template.name}${suffixLabel}`;
    const value = Math.round(
      template.baseValue *
        RARITY_MULT[rarity] *
        (prefix ? prefix.valueMult : 1) *
        (tags.has('Sun-Baked') ? 1.25 : 1)
    );

    return {
      id: `item_${itemSeq++}_${template.key}`,
      templateKey: template.key,
      name: displayName,
      baseType: template.name,
      category: template.category,
      iconShape: template.iconShape,
      biomeOrigin: biome,
      rarity,
      tags: [...tags],
      primaryColor: template.primaryColor,
      accentColor: prefix?.tint ?? template.accentColor,
      value,
      stackable: template.category === 'forage' || template.category === 'reagent',
      count: 1,
      description: template.description,
    };
  }

  private rollRarity(bonus: number, r: SeededRNG): RarityTier {
    const roll = r.next() + bonus * 0.22;
    if (roll > 0.985) return 'mythic';
    if (roll > 0.91) return 'epic';
    if (roll > 0.76) return 'rare';
    if (roll > 0.48) return 'uncommon';
    return 'common';
  }
}
