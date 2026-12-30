export type BiomeId =
  | 'sunmeadow'
  | 'mistwood'
  | 'amber_dunes'
  | 'frostpeak'
  | 'bogwhisper'
  | 'astral_hollow';

export type TileKind =
  | 'deep_water'
  | 'shallow_water'
  | 'sand'
  | 'grass'
  | 'meadow_flower'
  | 'path'
  | 'moss'
  | 'stone'
  | 'dock'
  | 'snow'
  | 'marsh'
  | 'astral_soil'
  | 'hot_spring';

export type PropKind =
  | 'oak_tree'
  | 'pine_tree'
  | 'glow_mushroom'
  | 'wild_wheat'
  | 'flower_cluster'
  | 'boulder'
  | 'reed'
  | 'lilypad'
  | 'waystone'
  | 'campfire'
  | 'ruin_pillar'
  | 'dock_post'
  | 'enchanting_table'
  | 'cauldron'
  | 'cactus'
  | 'alpine_pine'
  | 'crystal_ore'
  | 'swamp_willow'
  | 'astral_shard';

export type RarityTier = 'common' | 'uncommon' | 'rare' | 'epic' | 'mythic';

export type ModifierTag =
  | 'Dewy'
  | 'Magnetic'
  | 'Bouncy'
  | 'Volatile'
  | 'Ley-Touched'
  | 'Sun-Baked'
  | 'Frostbound'
  | 'Bioluminescent'
  | 'Ancient'
  | 'Hearth-Cooked';

export type ItemCategory =
  | 'tool'
  | 'seed'
  | 'forage'
  | 'crop'
  | 'food'
  | 'potion'
  | 'fish'
  | 'relic'
  | 'scroll'
  | 'reagent';

export type ItemIconShape =
  | 'rod'
  | 'wand'
  | 'lantern'
  | 'basket'
  | 'hoe'
  | 'watering_can'
  | 'seed'
  | 'berry'
  | 'mushroom'
  | 'herb'
  | 'crystal'
  | 'fish'
  | 'leviathan'
  | 'chest'
  | 'ring'
  | 'scroll'
  | 'wheat'
  | 'lotus'
  | 'meal'
  | 'potion'
  | 'waystone';

export type ToolKind = 'fishing_rod' | 'wand' | 'lantern' | 'basket' | 'hoe' | 'watering_can';

export type CropId = 'sunwheat' | 'glowcap_crop' | 'starberry' | 'mist_lotus';

export type SpellId =
  | 'raincloud'
  | 'blink'
  | 'fireball'
  | 'lantern_wisp'
  | 'rapid_bloom'
  | 'frost_nova';

export type EnchantmentId =
  | 'auto_replant'
  | 'multi_harvest'
  | 'infinite_water'
  | 'lucky_catch'
  | 'ley_siphon'
  | 'glowing_edge';

export type SkillId =
  | 'frost_reach'
  | 'permafrost'
  | 'biome_freeze'
  | 'solar_flare'
  | 'astral_surge'
  | 'meteor_shower'
  | 'master_mason'
  | 'district_conjurer'
  | 'city_genesis'
  | 'bountiful_earth'
  | 'golden_touch'
  | 'world_bloom';

export type UltimateId = 'biome_freeze' | 'meteor_shower' | 'city_genesis' | 'world_bloom';

export type BossId =
  | 'boss_sunmeadow'
  | 'boss_mistwood'
  | 'boss_amber_dunes'
  | 'boss_frostpeak'
  | 'boss_bogwhisper'
  | 'boss_astral_hollow';

export type BuildingKind =
  | 'cottage'
  | 'wizard_tower'
  | 'windmill'
  | 'fountain'
  | 'lamp_post'
  | 'plaza_tile'
  | 'castle_keep';

export interface PlacedBuilding {
  id: string;
  kind: BuildingKind;
  x: number;
  y: number;
  z: number;
  placedBy: string;
}

export interface BossSnapshot {
  id: BossId;
  name: string;
  title: string;
  biome: BiomeId;
  level: number;
  hp: number;
  maxHp: number;
  x: number;
  z: number;
  alive: boolean;
  respawnRemaining: number;
  accentColor: string;
  chilled: boolean;
}

export interface QuestSnapshot {
  id: string;
  title: string;
  description: string;
  progress: number;
  targetCount: number;
  completed: boolean;
  claimed: boolean;
  xpReward: number;
  goldReward: number;
  apReward: number;
  targetBossBiome?: BiomeId;
}

export interface ProgressionSnapshot {
  level: number;
  xp: number;
  xpToNext: number;
  ap: number;
  unlockedSkills: SkillId[];
  quests: QuestSnapshot[];
  biomeFreezeRemaining: number;
}

export interface ProceduralItem {
  id: string;
  templateKey: string;
  name: string;
  baseType: string;
  category: ItemCategory;
  iconShape: ItemIconShape;
  biomeOrigin: BiomeId;
  rarity: RarityTier;
  tags: ModifierTag[];
  primaryColor: string;
  accentColor: string;
  value: number;
  weight?: number;
  stackable: boolean;
  count: number;
  description: string;
  toolKind?: ToolKind;
  cropId?: CropId;
  enchantments?: EnchantmentId[];
  waterCharges?: number;
  maxWaterCharges?: number;
  buffSummary?: string;
}

export interface FarmPlotState {
  wx: number;
  wz: number;
  wateredUntil: number;
  cropId: CropId | null;
  stage: number;
  growthTimer: number;
}

export interface WaystoneEntry {
  id: string;
  name: string;
  biome: BiomeId;
  x: number;
  z: number;
  discovered: boolean;
  placedBy?: string;
}

export interface OnlinePeerInfo {
  id: string;
  name: string;
  biome: BiomeId;
  x: number;
  y: number;
  z: number;
  direction: 'down' | 'up' | 'left' | 'right';
  cloakColor: string;
  isMoving: boolean;
  isSelf?: boolean;
}

export interface MultiplayerStatusSnapshot {
  connected: boolean;
  connecting: boolean;
  roomCode: string;
  playerName: string;
  inviteUrl: string;
  peers: OnlinePeerInfo[];
  nearbyFriendsCount: number;
}

export interface SpellStateSnapshot {
  id: SpellId;
  name: string;
  hotkey: string;
  manaCost: number;
  cooldownRemaining: number;
  cooldownTotal: number;
  color: string;
  description: string;
  active: boolean;
}

export interface WorldItemEntity {
  id: string;
  item: ProceduralItem;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  pickupDelay: number;
  bounces: number;
  magnetized: boolean;
}

export interface PropData {
  id: string;
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  scale: number;
  variant: number;
  solid: boolean;
  radius: number;
  emissiveColor?: string;
}

export interface ChunkTile {
  kind: TileKind;
  biome: BiomeId;
  elevation: number;
  waterDepth: number;
  moisture: number;
  leyDensity: number;
}

export interface ChunkData {
  cx: number;
  cz: number;
  key: string;
  size: number;
  tiles: ChunkTile[];
  props: PropData[];
  dominantBiome: BiomeId;
  hasWater: boolean;
  poiKind?: 'waystone' | 'campsite' | 'dock' | 'shrine';
}

export type TimePhase = 'dawn' | 'day' | 'golden' | 'dusk' | 'night';
export type WeatherKind = 'clear' | 'rain' | 'mist';

export interface WorldTimeState {
  day: number;
  timeOfDay: number;
  phase: TimePhase;
  weather: WeatherKind;
  weatherIntensity: number;
  timeScale: number;
}

export interface CodexEntry {
  templateKey: string;
  name: string;
  category: ItemCategory;
  rarity: RarityTier;
  iconShape: ItemIconShape;
  primaryColor: string;
  accentColor: string;
  biome: BiomeId;
  discoveredBy: string;
  discoveredAt: number;
  timesFound: number;
  bestWeight?: number;
  sampleTags: ModifierTag[];
}

export type FishingPhase = 'idle' | 'charging' | 'casting' | 'waiting' | 'biting' | 'reeling' | 'caught';

export interface FishingSnapshot {
  phase: FishingPhase;
  charge: number;
  bobberX: number;
  bobberY: number;
  bobberZ: number;
  waterDepth: number;
  biome: BiomeId;
  fishPos: number;
  barPos: number;
  barSize: number;
  progress: number;
  tension: number;
  fishRarity?: RarityTier;
  lastCatch?: ProceduralItem;
}

export interface PlayerState {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  facingX: number;
  facingZ: number;
  direction: 'down' | 'up' | 'left' | 'right';
  isMoving: boolean;
  isSprinting: boolean;
  isWading: boolean;
  walkCycle: number;
  stamina: number;
  maxStamina: number;
  mana: number;
  maxMana: number;
  manaRegen: number;
  gold: number;
  activeSlot: number;
  lanternOn: boolean;
  nearEnchantTable: boolean;
  nearCauldron: boolean;
  nearMerchant: boolean;
  nearWaystone: boolean;
  cozyProximityFriends: number;
  buffLuckBonus: number;
  buffSpeedMult: number;
  buffTimer: number;
  level: number;
  xp: number;
  xpToNext: number;
  ap: number;
}

export const CHUNK_SIZE = 16;
export const WATER_LEVEL = 0.0;

export const RARITY_COLORS: Record<RarityTier, string> = {
  common: '#d6d3c9',
  uncommon: '#6ee7a8',
  rare: '#60b8ff',
  epic: '#c68aff',
  mythic: '#ffbe55',
};

export const BIOME_LABELS: Record<BiomeId, { name: string; icon: string; color: string }> = {
  sunmeadow: { name: 'Sunmeadow', icon: '☀', color: '#f5c86b' },
  mistwood: { name: 'Mistwood', icon: '✦', color: '#62ebd6' },
  amber_dunes: { name: 'Amber Dunes', icon: '🏜', color: '#ffad52' },
  frostpeak: { name: 'Frostpeak', icon: '❄', color: '#8ee6ff' },
  bogwhisper: { name: 'Bogwhisper', icon: '🌿', color: '#7cf29c' },
  astral_hollow: { name: 'Astral Hollow', icon: '✧', color: '#c88aff' },
};

export const TAG_DESCRIPTIONS: Record<ModifierTag, string> = {
  Dewy: 'Radiates cool moisture; waters adjacent soil when harvested or carried.',
  Magnetic: 'Attracts loose pickups from farther away (+0.75m pull radius).',
  Bouncy: 'Rebounds playfully across terrain when tossed (Q).',
  Volatile: 'Crackles with unstable sparks on impact when tossed.',
  'Ley-Touched': 'Hums with arcane ley energy; boosts mana regen & rare catch luck.',
  'Sun-Baked': 'Warm with Sunmeadow light; fetches +25% trade value.',
  Frostbound: 'Chilled to the core; preserves freshness indefinitely.',
  Bioluminescent: 'Casts a soft ambient glow during twilight & night.',
  Ancient: 'Weathered by centuries; prized by collectors and codex scholars.',
  'Hearth-Cooked': 'Freshly seared by Fireball or cauldron flame; doubles trade value.',
};
