import phase2Config from '../../data/phase2-config.json';
import phase3Config from '../../data/phase3-config.json';
import phase4Config from '../../data/phase4-config.json';
import {
  BIOME_LABELS,
  RARITY_COLORS,
  TAG_DESCRIPTIONS,
  type BiomeId,
  type BossId,
  type BossSnapshot,
  type BuildingKind,
  type CropId,
  type EnchantmentId,
  type FishingSnapshot,
  type ItemIconShape,
  type ModifierTag,
  type MultiplayerStatusSnapshot,
  type ProceduralItem,
  type ProgressionSnapshot,
  type RarityTier,
  type SkillId,
  type SpellId,
  type SpellStateSnapshot,
  type ToolKind,
  type UltimateId,
  type WaystoneEntry,
  type WorldTimeState,
} from '../core/types';
import type { LivingCodex } from '../items/Codex';
import { HOTBAR_SLOTS, type Inventory } from '../items/Inventory';
import type { PixelArtAtlas } from '../render/PixelArtAtlas';
import './hud.css';

export interface HudActions {
  onAdvanceTime: () => void;
  onCycleWeather: () => void;
  onToggleMute: () => boolean;
  onSelectHotbar: (idx: number) => void;
  onSwapSlots: (a: number, b: number) => void;
  onTossActive: () => void;
  onCastSpell: (spellId: SpellId) => void;
  onApplyEnchantment: (toolSlot: number, catalystSlot: number, enchantmentId: EnchantmentId) => void;
  onCopyInvite: () => void;
  onJoinRoom: (roomCode: string) => void;
  onRenamePlayer: (name: string) => void;
  onCraftAlchemy: (slotIndices: number[]) => void;
  onConsumeSlot: (slotIndex: number) => void;
  onTeleportWaystone: (waystoneId: string) => void;
  onPlaceWaystone: () => void;
  onBuyMerchant: (offerId: string) => void;
  onSellSlot: (slotIndex: number) => void;
  onPlayMusicNote: () => void;
  onClaimQuest: (questId: string) => void;
  onWarpToBoss: (biome: BiomeId) => void;
  onUnlockSkill: (skillId: SkillId) => void;
  onCastUltimate: (ultimateId: UltimateId) => void;
  onSelectBuildKind: (kind: BuildingKind | null) => void;
  onConjureCity: () => void;
  onVirtualMove?: (x: number, z: number) => void;
  onVirtualAction?: (down: boolean) => void;
}

export type HudModalKind =
  | 'none'
  | 'inventory'
  | 'codex'
  | 'enchant'
  | 'cauldron'
  | 'waystones'
  | 'merchant'
  | 'quests'
  | 'powers'
  | 'build'
  | 'help';

interface EnchantmentConfigEntry {
  id: EnchantmentId;
  name: string;
  compatibleTools: ToolKind[];
  auraColor: string;
  description: string;
}

interface SpellConfigEntry {
  id: SpellId;
  name: string;
  hotkey: string;
  manaCost: number;
  cooldownSec: number;
  color: string;
  description: string;
}

interface SpellButtonRefs {
  btn: HTMLButtonElement;
  cdSweep: HTMLElement;
  cdText: HTMLElement;
}

const ENCHANT_MANA_COST = phase2Config.enchanting.manaCost;
const ENCHANTMENT_CONFIGS = phase2Config.enchanting.enchantments as Record<
  EnchantmentId,
  EnchantmentConfigEntry
>;
const SPELL_CONFIGS = phase2Config.spells as Record<SpellId, SpellConfigEntry>;

const SHORT_SPELL_NAMES: Record<SpellId, string> = {
  raincloud: 'Raincloud',
  blink: 'Blink',
  fireball: 'Fireball',
  lantern_wisp: 'Wisp',
  rapid_bloom: 'Bloom',
  frost_nova: 'Frost',
};

const CATALYST_CATEGORIES = new Set(['reagent', 'relic', 'scroll']);
const MIN_ALCHEMY_INGREDIENTS = phase3Config.cauldron.minIngredients;
const MAX_ALCHEMY_INGREDIENTS = phase3Config.cauldron.maxIngredients;
const WAYSTONE_PLACE_COST = phase3Config.waystones.placeCostGold;
const PROXIMITY_BUFF_RADIUS = phase3Config.multiplayer.proximityBuffRadius;
const MERCHANT_NAME = phase3Config.merchant.name;

interface MerchantOfferEntry {
  id: string;
  kind: string;
  cropId?: CropId;
  count: number;
  price: number;
  label: string;
}

const MERCHANT_SHOP_ITEMS = phase3Config.merchant.shopItems as MerchantOfferEntry[];
const RARITY_ORDER: RarityTier[] = ['common', 'uncommon', 'rare', 'epic', 'mythic'];

type PowerBranchId = 'cryomancy' | 'pyromancy' | 'geomancy' | 'verdancy';

interface SkillConfigEntry {
  id: SkillId;
  branch: PowerBranchId;
  tier: number;
  requires?: SkillId;
  name: string;
  costAp: number;
  icon: string;
  color: string;
  isUltimate?: boolean;
  description: string;
}

interface BuildingConfigEntry {
  id: BuildingKind;
  name: string;
  icon: string;
  manaCost: number;
  requiresSkill: SkillId | null;
}

const POWER_BRANCHES: { id: PowerBranchId; label: string; color: string }[] = [
  { id: 'cryomancy', label: 'Cryomancy ❄️', color: '#7ce8ff' },
  { id: 'pyromancy', label: 'Pyromancy 🔥', color: '#ff8b42' },
  { id: 'geomancy', label: 'Geomancy 🏰', color: '#f5c86b' },
  { id: 'verdancy', label: 'Verdancy 🌸', color: '#6ee7a8' },
];

const PHASE4_SKILLS = phase4Config.skills as SkillConfigEntry[];
const PHASE4_BUILDINGS = phase4Config.buildings as Record<BuildingKind, BuildingConfigEntry>;
const SKILL_NAME_BY_ID = new Map<SkillId, string>(PHASE4_SKILLS.map((s) => [s.id, s.name]));
const BOSS_BIOME_BY_ID = new Map<string, BiomeId>(
  phase4Config.bosses.map((b) => [b.id, b.biome as BiomeId])
);

function getOfferVisual(offer: MerchantOfferEntry): {
  shape: ItemIconShape;
  primary: string;
  accent: string;
} {
  if (offer.kind === 'waystone_kit') {
    return { shape: 'waystone', primary: '#9f87ff', accent: '#62ebd6' };
  }
  if (offer.kind === 'ley_shard') {
    return { shape: 'crystal', primary: '#62ebd6', accent: '#d8b4ff' };
  }
  switch (offer.cropId) {
    case 'starberry':
      return { shape: 'seed', primary: '#ff8ea6', accent: '#ffe082' };
    case 'glowcap_crop':
      return { shape: 'seed', primary: '#62ebd6', accent: '#b7f7ff' };
    case 'mist_lotus':
      return { shape: 'seed', primary: '#c88aff', accent: '#9effe8' };
    case 'sunwheat':
    default:
      return { shape: 'seed', primary: '#f5c86b', accent: '#9be07a' };
  }
}

/**
 * Serene, responsive HD-2D HTML5 HUD for Wildhearth:
 * - World info (All 6 Biomes, Day/Clock, Phase, Weather, Gold, Cozy Buff, Coords/Chunk)
 * - Compact Multiplayer Online & Invite Pill + Floating Mini-Drawer
 * - Mana Bar & 6-Spell Arcane Bar
 * - 6-slot Hotbar + 24-slot Inventory (click-to-swap, Eat/Drink consumables, Q to toss)
 * - Arcane Enchanting Table (K), Hearth Cauldron (U), Waystone Network (P), Wandering Merchant (O)
 * - Shared Living Codex ("First discovered by [Player] in [Biome]")
 * - Interactive Fishing Charge, Bite Callout, Reel Minigame, and Catch Banner
 * - Rich hover tooltips explaining Rarity, Enchantments, & Functional Modifier Tags
 */
export class HudUI {
  private readonly root: HTMLDivElement;
  private readonly atlas: PixelArtAtlas;
  private readonly actions: HudActions;

  private readonly biomeEl: HTMLElement;
  private readonly phaseEl: HTMLElement;
  private readonly clockEl: HTMLElement;
  private readonly weatherEl: HTMLElement;
  private readonly goldEl: HTMLElement;
  private readonly coordsEl: HTMLElement;
  private readonly buffPillEl: HTMLElement;
  private readonly fpsEl: HTMLElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly enchantBtn: HTMLButtonElement;
  private readonly cookBtn: HTMLButtonElement;
  private readonly waystoneBtn: HTMLButtonElement;
  private readonly merchantBtn: HTMLButtonElement;
  private readonly enchantPromptEl: HTMLElement;
  private readonly cauldronPromptEl: HTMLElement;
  private readonly waystonePromptEl: HTMLElement;
  private readonly merchantPromptEl: HTMLElement;
  private readonly manaFillEl: HTMLElement;
  private readonly manaLabelEl: HTMLElement;
  private readonly spellBarEl: HTMLElement;
  private readonly hotbarEl: HTMLElement;
  private readonly fishingHudEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly tooltipEl: HTMLElement;

  // Compact Multiplayer Pill & Drawer
  private readonly mpWrapEl: HTMLElement;
  private readonly mpStatusBtn: HTMLButtonElement;
  private readonly mpDotEl: HTMLElement;
  private readonly mpStatusTextEl: HTMLElement;
  private readonly mpInviteBtn: HTMLButtonElement;
  private readonly mpDrawerEl: HTMLElement;
  private readonly mpRoomBadgeEl: HTMLElement;
  private readonly mpDrawerCopyBtn: HTMLButtonElement;
  private readonly mpPeersEl: HTMLElement;
  private readonly mpNameInput: HTMLInputElement;
  private readonly mpNameSaveBtn: HTMLButtonElement;
  private readonly mpJoinInput: HTMLInputElement;
  private readonly mpJoinBtn: HTMLButtonElement;

  private readonly invModal: HTMLElement;
  private readonly invGrid: HTMLElement;
  private readonly invStatsEl: HTMLElement;
  private readonly codexModal: HTMLElement;
  private readonly codexList: HTMLElement;
  private readonly codexCountEl: HTMLElement;
  private readonly helpModal: HTMLElement;
  private readonly enchantModal: HTMLElement;
  private readonly enchantSubtitleEl: HTMLElement;
  private readonly enchantToolsEl: HTMLElement;
  private readonly enchantCatalystsEl: HTMLElement;
  private readonly enchantOptionsEl: HTMLElement;
  private readonly enchantSummaryEl: HTMLElement;
  private readonly enchantApplyBtn: HTMLButtonElement;

  // Phase 3 Modals
  private readonly cauldronModal: HTMLElement;
  private readonly cauldronSubtitleEl: HTMLElement;
  private readonly cauldronGridEl: HTMLElement;
  private readonly cauldronPreviewEl: HTMLElement;
  private readonly cauldronSummaryEl: HTMLElement;
  private readonly cauldronBrewBtn: HTMLButtonElement;

  private readonly waystonesModal: HTMLElement;
  private readonly waystonesSubtitleEl: HTMLElement;
  private readonly waystonesListEl: HTMLElement;
  private readonly waystonesSummaryEl: HTMLElement;
  private readonly waystonePlaceBtn: HTMLButtonElement;

  private readonly merchantModal: HTMLElement;
  private readonly merchantSubtitleEl: HTMLElement;
  private readonly merchantGoldEl: HTMLElement;
  private readonly merchantBuyListEl: HTMLElement;
  private readonly merchantSellListEl: HTMLElement;

  // Phase 4 Minimal Play-Mode Elements & Modals
  private readonly levelPillEl: HTMLElement;
  private readonly xpBarTrackEl: HTMLElement;
  private readonly xpBarFillEl: HTMLElement;
  private readonly bossBarEl: HTMLElement;
  private readonly bossNameEl: HTMLElement;
  private readonly bossTitleEl: HTMLElement;
  private readonly bossLvEl: HTMLElement;
  private readonly bossChilledEl: HTMLElement;
  private readonly bossHpFillEl: HTMLElement;
  private readonly bossHpTextEl: HTMLElement;
  private readonly buildStripEl: HTMLElement;
  private readonly buildStripLabelEl: HTMLElement;
  private readonly buildDoneBtn: HTMLButtonElement;

  private readonly questsBtn: HTMLButtonElement;
  private readonly powersBtn: HTMLButtonElement;
  private readonly buildBtn: HTMLButtonElement;

  private readonly questsModal: HTMLElement;
  private readonly questsSubtitleEl: HTMLElement;
  private readonly questsListEl: HTMLElement;
  private readonly bossesListEl: HTMLElement;

  private readonly powersModal: HTMLElement;
  private readonly powersStatsEl: HTMLElement;
  private readonly powersApEl: HTMLElement;
  private readonly powersGridEl: HTMLElement;

  private readonly buildModal: HTMLElement;
  private readonly buildSubtitleEl: HTMLElement;
  private readonly buildGridEl: HTMLElement;
  private readonly cityHeroDescEl: HTMLElement;
  private readonly conjureCityBtn: HTMLButtonElement;

  private openModal: HudModalKind = 'none';
  private swapFromSlot: number | null = null;
  private lastInventorySig = '';
  private lastWorldLifeModalSig = '';
  private lastQuestsModalSig = '';
  private lastPowersModalSig = '';
  private lastBuildModalSig = '';
  private lastFishingPhase = '';
  private lastInventory: Inventory | null = null;

  private lastProgression: ProgressionSnapshot = {
    level: 1,
    xp: 0,
    xpToNext: phase4Config.progression.baseXpToLevel,
    ap: phase4Config.progression.startingAp,
    unlockedSkills: [],
    quests: phase4Config.quests.map((q) => ({
      id: q.id,
      title: q.title,
      description: q.description,
      progress: 0,
      targetCount: q.targetCount,
      completed: false,
      claimed: false,
      xpReward: q.xpReward,
      goldReward: q.goldReward,
      apReward: q.apReward,
      targetBossBiome: 'targetId' in q && q.targetId ? BOSS_BIOME_BY_ID.get(q.targetId) : undefined,
    })),
    biomeFreezeRemaining: 0,
  };
  private lastAllBosses: BossSnapshot[] = phase4Config.bosses.map((b) => ({
    id: b.id as BossId,
    name: b.name,
    title: b.title,
    biome: b.biome as BiomeId,
    level: b.level,
    hp: b.maxHp,
    maxHp: b.maxHp,
    x: b.x,
    z: b.z,
    alive: true,
    respawnRemaining: 0,
    accentColor: b.accentColor,
    chilled: false,
  }));
  private lastActiveBuildKind: BuildingKind | null = null;

  private currentMana = phase2Config.mana.maxMana;
  private nearEnchantTable = false;
  private nearCauldron = false;
  private nearWaystone = false;
  private nearMerchant = false;
  private gold = 40;
  private buffTimer = 0;
  private playerX = 0;
  private playerZ = 0;

  private waystones: WaystoneEntry[] = phase3Config.waystones.starterWaystones.map((w) => ({
    id: w.id,
    name: w.name,
    biome: w.biome as BiomeId,
    x: w.x,
    z: w.z,
    discovered: true,
  }));

  private mpDrawerOpen = false;
  private mpInviteFlashTimer: ReturnType<typeof setTimeout> | null = null;
  private mpStatus: MultiplayerStatusSnapshot = {
    connected: false,
    connecting: false,
    roomCode: 'SOLO',
    playerName: 'Traveler',
    inviteUrl: '',
    peers: [],
    nearbyFriendsCount: 0,
  };

  private spellOrderKey = '';
  private readonly spellButtons = new Map<SpellId, SpellButtonRefs>();
  private readonly spellSnapshots = new Map<SpellId, SpellStateSnapshot>();
  private hoveredSpellId: SpellId | null = null;

  private selectedToolSlot: number | null = null;
  private selectedCatalystSlot: number | null = null;
  private selectedEnchantId: EnchantmentId | null = null;
  private selectedAlchemySlots: number[] = [];

  constructor(atlas: PixelArtAtlas, actions: HudActions) {
    this.atlas = atlas;
    this.actions = actions;

    this.root = document.createElement('div');
    this.root.id = 'wh-hud';
    this.root.innerHTML = `
      <div class="wh-topbar">
        <div class="wh-topbar-left">
          <div class="wh-panel wh-world-card">
            <div class="wh-title-row">
              <span class="wh-biome-name" id="wh-biome">☀ Sunmeadow</span>
              <div class="wh-title-badges">
                <span class="wh-level-pill" id="wh-level-pill">Lv.1</span>
                <span class="wh-phase-pill" id="wh-phase">Day</span>
              </div>
            </div>
            <div class="wh-meta-row">
              <span id="wh-clock">Day 1 · 8:40 AM</span>
              <span id="wh-weather">☀ Clear</span>
              <span class="wh-gold-pill" id="wh-gold">🪙 40g</span>
            </div>
            <div class="wh-coords-row">
              <span id="wh-coords">(0, 0) · Chunk (0, 0)</span>
              <span class="wh-buff-pill" id="wh-buff-pill">✨ Cozy Buff</span>
            </div>
          </div>

          <div class="wh-mp-wrap" id="wh-mp-wrap">
            <div class="wh-mp-pill">
              <button class="wh-mp-status-btn" id="wh-mp-status-btn" type="button" title="Multiplayer room & friends">
                <span class="wh-mp-dot" id="wh-mp-dot"></span>
                <span id="wh-mp-status-text">Solo</span>
                <span class="wh-mp-chevron">▾</span>
              </button>
              <button class="wh-mp-invite-btn" id="wh-mp-invite-btn" type="button" title="Copy invite link">Invite</button>
            </div>
            <div class="wh-panel wh-mp-drawer" id="wh-mp-drawer">
              <div class="wh-mp-drawer-row">
                <span class="wh-mp-room-badge" id="wh-mp-room-code">SOLO</span>
                <button class="wh-btn wh-btn-sm" id="wh-mp-copy-btn" type="button">Copy Invite Link</button>
              </div>
              <div class="wh-mp-section-label">Online Travelers</div>
              <div class="wh-mp-peers" id="wh-mp-peers"></div>
              <div class="wh-mp-form-row">
                <input class="wh-input" id="wh-mp-name-input" type="text" maxlength="18" placeholder="Your name" aria-label="Player name" />
                <button class="wh-btn wh-btn-sm" id="wh-mp-name-save" type="button">Save</button>
              </div>
              <div class="wh-mp-form-row">
                <input class="wh-input" id="wh-mp-join-input" type="text" maxlength="16" placeholder="Room Code" aria-label="Join room code" />
                <button class="wh-btn wh-btn-sm" id="wh-mp-join-btn" type="button">Join</button>
              </div>
            </div>
          </div>
        </div>

        <div class="wh-topbar-right">
          <div class="wh-menu-wrap" id="wh-menu-wrap">
            <button class="wh-btn" id="wh-btn-menu" type="button" title="Menu">☰ Menu</button>
            <div class="wh-panel wh-menu-drawer" id="wh-menu-drawer">
              <button class="wh-btn" id="wh-btn-quests" title="Open Quests & Regional Bosses (L)">⚔ Quests &amp; Bosses (L)</button>
              <button class="wh-btn" id="wh-btn-powers" title="Open Powers & Upgrades (Y)">⚡ Powers &amp; Upgrades (Y)</button>
              <button class="wh-btn" id="wh-btn-build" title="Open City Builder (8)">🏰 Build City (8)</button>
              <button class="wh-btn" id="wh-btn-bag" title="Open Inventory (I or Tab)">Bag 🎒</button>
              <button class="wh-btn" id="wh-btn-codex" title="Open Living Codex (C)">Codex 📖</button>
              <button class="wh-btn" id="wh-btn-waystones" title="Open Waystone Fast Travel (P)">✦ Warp</button>
              <button class="wh-btn" id="wh-btn-enchant" title="Open Arcane Enchanting Table (K)">✨ Enchant</button>
              <button class="wh-btn" id="wh-btn-cook" title="Open Hearth Cauldron (U)">🍲 Cook</button>
              <button class="wh-btn" id="wh-btn-merchant" title="Trade with ${this.esc(MERCHANT_NAME)} (O)">🛒 Trade</button>
              <button class="wh-btn" id="wh-btn-time" title="Skip to next time of day (T)">Time ⏭</button>
              <button class="wh-btn" id="wh-btn-weather" title="Cycle weather: Clear / Rain / Mist (R)">Weather 🌦</button>
              <button class="wh-btn" id="wh-btn-music" title="Play Cozy Melody Note (J)">🎵 Jam Note</button>
              <button class="wh-btn" id="wh-btn-help" title="Controls & Guide (H)">? Guide</button>
            </div>
          </div>
          <button class="wh-btn" id="wh-btn-mute" title="Toggle Audio (M)">🔊</button>
          <div class="wh-panel wh-fps" id="wh-fps" style="display:none">60 FPS</div>
        </div>
      </div>

      <div class="wh-boss-bar" id="wh-boss-bar">
        <div class="wh-boss-header">
          <div class="wh-boss-identity">
            <div class="wh-boss-name" id="wh-boss-name"></div>
            <div class="wh-boss-title" id="wh-boss-title"></div>
          </div>
          <div class="wh-boss-pills">
            <span class="wh-boss-chilled" id="wh-boss-chilled">❄️ CHILLED</span>
            <span class="wh-boss-lv" id="wh-boss-lv">Lv.1</span>
          </div>
        </div>
        <div class="wh-boss-hp-track">
          <div class="wh-boss-hp-fill" id="wh-boss-hp-fill"></div>
          <span class="wh-boss-hp-text" id="wh-boss-hp-text"></span>
        </div>
      </div>

      <div class="wh-toasts" id="wh-toasts"></div>

      <div class="wh-bottom-dock">
        <div class="wh-fishing-hud" id="wh-fishing-hud"></div>
        <div class="wh-context-prompts">
          <button class="wh-enchant-prompt" id="wh-enchant-prompt" type="button">
            ✨ Press K — Arcane Enchanting Table
          </button>
          <button class="wh-enchant-prompt" id="wh-cauldron-prompt" type="button">
            🍲 Press U — Hearth Cauldron
          </button>
          <button class="wh-enchant-prompt" id="wh-waystone-prompt" type="button">
            ✦ Press P — Waystone Network
          </button>
          <button class="wh-enchant-prompt" id="wh-merchant-prompt" type="button">
            🛒 Press O — Trade with Bramble
          </button>
        </div>
        <div class="wh-controls-hint" id="wh-hint">
          WASD Move · Click/Space Fish or Farm · Z/X/V/B/N/G Spells · K Enchant · U Cook · P Warp · O Trade · I Bag · C Codex
        </div>
        <div class="wh-panel wh-arcane-dock" id="wh-arcane-dock">
          <div class="wh-mana-bar">
            <div class="wh-mana-fill" id="wh-mana-fill"></div>
            <span class="wh-mana-label" id="wh-mana-label">Mana: ${phase2Config.mana.maxMana} / ${phase2Config.mana.maxMana} (+${phase2Config.mana.baseRegenPerSec.toFixed(1)}/s)</span>
          </div>
          <div class="wh-spell-bar" id="wh-spell-bar"></div>
        </div>
        <div class="wh-build-strip" id="wh-build-strip">
          <span id="wh-build-strip-label">🏰 Placing: Cozy Cottage — Click ground to build</span>
          <button class="wh-btn wh-btn-sm" id="wh-build-done" type="button">Done (Esc)</button>
        </div>
        <div class="wh-panel wh-hotbar" id="wh-hotbar"></div>
        <div class="wh-xp-bar-track" id="wh-xp-bar-track" title="Level 1 · XP: 0 / ${phase4Config.progression.baseXpToLevel}">
          <div class="wh-xp-bar-fill" id="wh-xp-bar-fill"></div>
        </div>
      </div>

      <div class="wh-panel wh-modal" id="wh-modal-inv">
        <div class="wh-modal-header">
          <div>
            <div class="wh-modal-title">Adventurer Satchel</div>
            <div style="font-size:11.5px;color:var(--wh-muted)" id="wh-inv-stats">Click 2 slots to swap · Q tosses · Eat/Drink consumables</div>
          </div>
          <button class="wh-btn" data-close>Close</button>
        </div>
        <div class="wh-inv-grid" id="wh-inv-grid"></div>
      </div>

      <div class="wh-panel wh-modal" id="wh-modal-codex">
        <div class="wh-modal-header">
          <div>
            <div class="wh-modal-title">Shared Living Codex</div>
            <div style="font-size:11.5px;color:var(--wh-muted)" id="wh-codex-count">0 unique discoveries logged</div>
          </div>
          <button class="wh-btn" data-close>Close</button>
        </div>
        <div class="wh-codex-list" id="wh-codex-list"></div>
      </div>

      <div class="wh-panel wh-modal wh-enchant-modal" id="wh-modal-enchant">
        <div class="wh-modal-header">
          <div>
            <div class="wh-modal-title" style="color:var(--wh-teal)">✨ Arcane Enchanting Table</div>
            <div class="wh-enchant-subtitle" id="wh-enchant-subtitle">Infuse tools with ley-line magic</div>
          </div>
          <button class="wh-btn" data-close>Close</button>
        </div>
        <div class="wh-enchant-body">
          <div class="wh-enchant-step">
            <div class="wh-enchant-step-label">1. Select Tool</div>
            <div class="wh-enchant-list" id="wh-enchant-tools"></div>
          </div>
          <div class="wh-enchant-step">
            <div class="wh-enchant-step-label">2. Select Catalyst</div>
            <div class="wh-enchant-list" id="wh-enchant-catalysts"></div>
          </div>
          <div class="wh-enchant-step">
            <div class="wh-enchant-step-label">3. Enchantment</div>
            <div class="wh-enchant-list" id="wh-enchant-options"></div>
          </div>
        </div>
        <div class="wh-enchant-footer">
          <div class="wh-enchant-summary" id="wh-enchant-summary">Select a tool, catalyst, and enchantment.</div>
          <button class="wh-btn wh-enchant-apply-btn" id="wh-enchant-apply" type="button" disabled>
            ✨ Enchant (${ENCHANT_MANA_COST} Mana)
          </button>
        </div>
      </div>

      <div class="wh-panel wh-modal wh-wide-modal wh-cauldron-modal" id="wh-modal-cauldron">
        <div class="wh-modal-header">
          <div>
            <div class="wh-modal-title" style="color:#ffad52">🍲 Hearth Cauldron</div>
            <div class="wh-enchant-subtitle" id="wh-cauldron-subtitle">Combine ${MIN_ALCHEMY_INGREDIENTS}–${MAX_ALCHEMY_INGREDIENTS} ingredients into cozy meals or potions</div>
          </div>
          <button class="wh-btn" data-close>Close</button>
        </div>
        <div class="wh-cauldron-body">
          <div class="wh-enchant-step">
            <div class="wh-enchant-step-label">1. Pick ${MIN_ALCHEMY_INGREDIENTS}–${MAX_ALCHEMY_INGREDIENTS} Ingredients</div>
            <div class="wh-cauldron-grid" id="wh-cauldron-grid"></div>
          </div>
          <div class="wh-cauldron-preview" id="wh-cauldron-preview"></div>
        </div>
        <div class="wh-enchant-footer">
          <div class="wh-enchant-summary" id="wh-cauldron-summary">Select ${MIN_ALCHEMY_INGREDIENTS}–${MAX_ALCHEMY_INGREDIENTS} ingredients to brew or cook.</div>
          <button class="wh-btn wh-enchant-apply-btn" id="wh-cauldron-brew" type="button" disabled>
            🍲 Brew / Cook
          </button>
        </div>
      </div>

      <div class="wh-panel wh-modal wh-wide-modal wh-waystone-modal" id="wh-modal-waystones">
        <div class="wh-modal-header">
          <div>
            <div class="wh-modal-title" style="color:#c88aff">✦ Waystone Network</div>
            <div class="wh-enchant-subtitle" id="wh-waystone-subtitle">Fast travel across Wildhearth's 6 biomes</div>
          </div>
          <button class="wh-btn" data-close>Close</button>
        </div>
        <div class="wh-waystone-list" id="wh-waystone-list"></div>
        <div class="wh-enchant-footer">
          <div class="wh-enchant-summary" id="wh-waystone-summary">Place a Waystone at your current location.</div>
          <button class="wh-btn wh-enchant-apply-btn" id="wh-waystone-place" type="button">
            ✦ Place Waystone Here (${WAYSTONE_PLACE_COST}g / Kit)
          </button>
        </div>
      </div>

      <div class="wh-panel wh-modal wh-wide-modal wh-merchant-modal" id="wh-modal-merchant">
        <div class="wh-modal-header">
          <div>
            <div class="wh-modal-title">🛒 ${this.esc(MERCHANT_NAME)}</div>
            <div class="wh-enchant-subtitle" id="wh-merchant-subtitle">Buy rare seeds &amp; curios, or sell harvests and fish</div>
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            <span class="wh-gold-pill" id="wh-merchant-gold">🪙 40g</span>
            <button class="wh-btn" data-close>Close</button>
          </div>
        </div>
        <div class="wh-merchant-cols">
          <div class="wh-merchant-col">
            <div class="wh-enchant-step-label">Buy Goods</div>
            <div class="wh-merchant-list" id="wh-merchant-buy"></div>
          </div>
          <div class="wh-merchant-col">
            <div class="wh-enchant-step-label">Sell From Satchel (Click to Sell 1)</div>
            <div class="wh-merchant-list" id="wh-merchant-sell"></div>
          </div>
        </div>
      </div>

      <div class="wh-panel wh-modal wh-quests-modal" id="wh-modal-quests">
        <div class="wh-modal-header">
          <div>
            <div class="wh-modal-title">⚔ Quests &amp; Regional Bosses</div>
            <div class="wh-enchant-subtitle" id="wh-quests-subtitle">Complete realm quests &amp; challenge all 6 regional bosses</div>
          </div>
          <button class="wh-btn" data-close>Close</button>
        </div>
        <div class="wh-quests-layout">
          <div class="wh-quests-section">
            <div class="wh-enchant-step-label" style="color:var(--wh-gold)">Active &amp; Completed Quests</div>
            <div class="wh-quests-scroll" id="wh-quests-list"></div>
          </div>
          <div class="wh-quests-section">
            <div class="wh-enchant-step-label" style="color:#ff8b94">6 Regional Biome Bosses</div>
            <div class="wh-quests-scroll" id="wh-bosses-list"></div>
          </div>
        </div>
      </div>

      <div class="wh-panel wh-modal wh-powers-modal" id="wh-modal-powers">
        <div class="wh-modal-header">
          <div>
            <div class="wh-modal-title" style="color:#d6b8ff">⚡ Powers &amp; Upgrades</div>
            <div class="wh-enchant-subtitle">Spend Ascension Points (AP) across 4 elemental branches</div>
          </div>
          <button class="wh-btn" data-close>Close</button>
        </div>
        <div class="wh-powers-banner">
          <span class="wh-powers-stats" id="wh-powers-stats">Level 1 · 0 / 100 XP</span>
          <span class="wh-powers-ap-pill" id="wh-powers-ap">1 Available AP</span>
        </div>
        <div class="wh-powers-grid" id="wh-powers-grid"></div>
      </div>

      <div class="wh-panel wh-modal wh-build-modal" id="wh-modal-build">
        <div class="wh-modal-header">
          <div>
            <div class="wh-modal-title">🏰 Build City</div>
            <div class="wh-enchant-subtitle" id="wh-build-subtitle">Select a structure to enter Build Mode &amp; conjure anywhere</div>
          </div>
          <button class="wh-btn" data-close>Close</button>
        </div>
        <div class="wh-build-grid" id="wh-build-grid"></div>
        <div class="wh-city-hero">
          <div style="min-width:0;flex:1 1 220px">
            <div style="font-size:13px;font-weight:800;color:var(--wh-gold)">City Genesis</div>
            <div style="font-size:11.5px;color:var(--wh-muted);margin-top:2px" id="wh-city-hero-desc">
              Raise an entire illuminated town around you in one cast!
            </div>
          </div>
          <button class="wh-btn wh-city-hero-btn" id="wh-btn-conjure-city" type="button">
            🏰 CONJURE ENTIRE CITY (City Genesis)
          </button>
        </div>
      </div>

      <div class="wh-panel wh-modal" id="wh-modal-help">
        <div class="wh-modal-header">
          <div class="wh-modal-title">Wildhearth — Adventurer Guide</div>
          <button class="wh-btn" data-close>Close</button>
        </div>
        <div style="font-size:13px;line-height:1.55;color:#e6e0d2;overflow-y:auto">
          <p style="margin:0 0 8px"><strong>Explore 6 Biomes:</strong> Roam <strong>Sunmeadow</strong>, <strong>Mistwood</strong>, <strong>Amber Dunes</strong>, <strong>Frostpeak</strong>, <strong>Bogwhisper</strong>, and <strong>Astral Hollow</strong> — and unlock Waystones (<code>P</code>) for instant travel.</p>
          <p style="margin:0 0 8px"><strong>Multiplayer &amp; Cozy Buff:</strong> Click <strong>Invite</strong> in the top-right pill to share your room link. Travel near friends for passive Mana Regen &amp; Luck bonuses!</p>
          <p style="margin:0 0 8px"><strong>Alchemy, Magic &amp; Trade:</strong> Brew 2–4 ingredients at the <strong>Hearth Cauldron</strong> (<code>U</code>), infuse tools at the <strong>Enchanting Table</strong> (<code>K</code>), and trade with <strong>Bramble</strong> (<code>O</code>).</p>
          <p style="margin:0"><strong>Shortcuts:</strong> <code>WASD</code> Move · <code>Shift</code> Sprint · <code>F</code> Lantern · <code>T</code> Time · <code>R</code> Weather · <code>I</code> Bag · <code>C</code> Codex · <code>K</code> Enchant · <code>U</code> Cook · <code>P</code> Warp · <code>O</code> Trade · <code>M</code> Mute.</p>
        </div>
      </div>

      <div class="wh-tooltip" id="wh-tooltip"></div>

      <div class="wh-touch-controls" id="wh-touch-controls">
        <div class="wh-joy-base" id="wh-joy-base" aria-label="Move joystick">
          <div class="wh-joy-knob" id="wh-joy-knob"></div>
        </div>
        <button class="wh-touch-act-btn" id="wh-touch-act-btn" type="button" aria-label="Action">✦</button>
      </div>
    `;
    document.body.appendChild(this.root);

    this.biomeEl = this.root.querySelector('#wh-biome')!;
    this.phaseEl = this.root.querySelector('#wh-phase')!;
    this.clockEl = this.root.querySelector('#wh-clock')!;
    this.weatherEl = this.root.querySelector('#wh-weather')!;
    this.goldEl = this.root.querySelector('#wh-gold')!;
    this.coordsEl = this.root.querySelector('#wh-coords')!;
    this.buffPillEl = this.root.querySelector('#wh-buff-pill')!;
    this.fpsEl = this.root.querySelector('#wh-fps')!;
    this.muteBtn = this.root.querySelector('#wh-btn-mute')!;
    this.enchantBtn = this.root.querySelector('#wh-btn-enchant')!;
    this.cookBtn = this.root.querySelector('#wh-btn-cook')!;
    this.waystoneBtn = this.root.querySelector('#wh-btn-waystones')!;
    this.merchantBtn = this.root.querySelector('#wh-btn-merchant')!;
    this.enchantPromptEl = this.root.querySelector('#wh-enchant-prompt')!;
    this.cauldronPromptEl = this.root.querySelector('#wh-cauldron-prompt')!;
    this.waystonePromptEl = this.root.querySelector('#wh-waystone-prompt')!;
    this.merchantPromptEl = this.root.querySelector('#wh-merchant-prompt')!;
    this.manaFillEl = this.root.querySelector('#wh-mana-fill')!;
    this.manaLabelEl = this.root.querySelector('#wh-mana-label')!;
    this.spellBarEl = this.root.querySelector('#wh-spell-bar')!;
    this.hotbarEl = this.root.querySelector('#wh-hotbar')!;
    this.fishingHudEl = this.root.querySelector('#wh-fishing-hud')!;
    this.toastEl = this.root.querySelector('#wh-toasts')!;
    this.tooltipEl = this.root.querySelector('#wh-tooltip')!;

    this.mpWrapEl = this.root.querySelector('#wh-mp-wrap')!;
    this.mpStatusBtn = this.root.querySelector('#wh-mp-status-btn')!;
    this.mpDotEl = this.root.querySelector('#wh-mp-dot')!;
    this.mpStatusTextEl = this.root.querySelector('#wh-mp-status-text')!;
    this.mpInviteBtn = this.root.querySelector('#wh-mp-invite-btn')!;
    this.mpDrawerEl = this.root.querySelector('#wh-mp-drawer')!;
    this.mpRoomBadgeEl = this.root.querySelector('#wh-mp-room-code')!;
    this.mpDrawerCopyBtn = this.root.querySelector('#wh-mp-copy-btn')!;
    this.mpPeersEl = this.root.querySelector('#wh-mp-peers')!;
    this.mpNameInput = this.root.querySelector('#wh-mp-name-input')!;
    this.mpNameSaveBtn = this.root.querySelector('#wh-mp-name-save')!;
    this.mpJoinInput = this.root.querySelector('#wh-mp-join-input')!;
    this.mpJoinBtn = this.root.querySelector('#wh-mp-join-btn')!;

    this.invModal = this.root.querySelector('#wh-modal-inv')!;
    this.invGrid = this.root.querySelector('#wh-inv-grid')!;
    this.invStatsEl = this.root.querySelector('#wh-inv-stats')!;
    this.codexModal = this.root.querySelector('#wh-modal-codex')!;
    this.codexList = this.root.querySelector('#wh-codex-list')!;
    this.codexCountEl = this.root.querySelector('#wh-codex-count')!;
    this.helpModal = this.root.querySelector('#wh-modal-help')!;
    this.enchantModal = this.root.querySelector('#wh-modal-enchant')!;
    this.enchantSubtitleEl = this.root.querySelector('#wh-enchant-subtitle')!;
    this.enchantToolsEl = this.root.querySelector('#wh-enchant-tools')!;
    this.enchantCatalystsEl = this.root.querySelector('#wh-enchant-catalysts')!;
    this.enchantOptionsEl = this.root.querySelector('#wh-enchant-options')!;
    this.enchantSummaryEl = this.root.querySelector('#wh-enchant-summary')!;
    this.enchantApplyBtn = this.root.querySelector('#wh-enchant-apply')!;

    this.cauldronModal = this.root.querySelector('#wh-modal-cauldron')!;
    this.cauldronSubtitleEl = this.root.querySelector('#wh-cauldron-subtitle')!;
    this.cauldronGridEl = this.root.querySelector('#wh-cauldron-grid')!;
    this.cauldronPreviewEl = this.root.querySelector('#wh-cauldron-preview')!;
    this.cauldronSummaryEl = this.root.querySelector('#wh-cauldron-summary')!;
    this.cauldronBrewBtn = this.root.querySelector('#wh-cauldron-brew')!;

    this.waystonesModal = this.root.querySelector('#wh-modal-waystones')!;
    this.waystonesSubtitleEl = this.root.querySelector('#wh-waystone-subtitle')!;
    this.waystonesListEl = this.root.querySelector('#wh-waystone-list')!;
    this.waystonesSummaryEl = this.root.querySelector('#wh-waystone-summary')!;
    this.waystonePlaceBtn = this.root.querySelector('#wh-waystone-place')!;

    this.merchantModal = this.root.querySelector('#wh-modal-merchant')!;
    this.merchantSubtitleEl = this.root.querySelector('#wh-merchant-subtitle')!;
    this.merchantGoldEl = this.root.querySelector('#wh-merchant-gold')!;
    this.merchantBuyListEl = this.root.querySelector('#wh-merchant-buy')!;
    this.merchantSellListEl = this.root.querySelector('#wh-merchant-sell')!;

    this.levelPillEl = this.root.querySelector('#wh-level-pill')!;
    this.xpBarTrackEl = this.root.querySelector('#wh-xp-bar-track')!;
    this.xpBarFillEl = this.root.querySelector('#wh-xp-bar-fill')!;
    this.bossBarEl = this.root.querySelector('#wh-boss-bar')!;
    this.bossNameEl = this.root.querySelector('#wh-boss-name')!;
    this.bossTitleEl = this.root.querySelector('#wh-boss-title')!;
    this.bossLvEl = this.root.querySelector('#wh-boss-lv')!;
    this.bossChilledEl = this.root.querySelector('#wh-boss-chilled')!;
    this.bossHpFillEl = this.root.querySelector('#wh-boss-hp-fill')!;
    this.bossHpTextEl = this.root.querySelector('#wh-boss-hp-text')!;
    this.buildStripEl = this.root.querySelector('#wh-build-strip')!;
    this.buildStripLabelEl = this.root.querySelector('#wh-build-strip-label')!;
    this.buildDoneBtn = this.root.querySelector('#wh-build-done')!;

    this.questsBtn = this.root.querySelector('#wh-btn-quests')!;
    this.powersBtn = this.root.querySelector('#wh-btn-powers')!;
    this.buildBtn = this.root.querySelector('#wh-btn-build')!;

    this.questsModal = this.root.querySelector('#wh-modal-quests')!;
    this.questsSubtitleEl = this.root.querySelector('#wh-quests-subtitle')!;
    this.questsListEl = this.root.querySelector('#wh-quests-list')!;
    this.bossesListEl = this.root.querySelector('#wh-bosses-list')!;

    this.powersModal = this.root.querySelector('#wh-modal-powers')!;
    this.powersStatsEl = this.root.querySelector('#wh-powers-stats')!;
    this.powersApEl = this.root.querySelector('#wh-powers-ap')!;
    this.powersGridEl = this.root.querySelector('#wh-powers-grid')!;

    this.buildModal = this.root.querySelector('#wh-modal-build')!;
    this.buildSubtitleEl = this.root.querySelector('#wh-build-subtitle')!;
    this.buildGridEl = this.root.querySelector('#wh-build-grid')!;
    this.cityHeroDescEl = this.root.querySelector('#wh-city-hero-desc')!;
    this.conjureCityBtn = this.root.querySelector('#wh-btn-conjure-city')!;

    this.bindButtons();
    this.bindTouchControls();
    this.bindCompactMenu();
    this.seedInitialMagicHud();
    this.renderMultiplayerHud();
  }

  private bindCompactMenu(): void {
    const menuBtn = this.root.querySelector<HTMLButtonElement>('#wh-btn-menu');
    const menuDrawer = this.root.querySelector<HTMLElement>('#wh-menu-drawer');
    if (!menuBtn || !menuDrawer) return;
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      menuDrawer.classList.toggle('open');
    });
    menuDrawer.addEventListener('click', () => {
      menuDrawer.classList.remove('open');
    });
    document.addEventListener('click', (e) => {
      if (!menuDrawer.contains(e.target as Node) && e.target !== menuBtn) {
        menuDrawer.classList.remove('open');
      }
    });
  }

  private bindTouchControls(): void {
    const joyBase = this.root.querySelector<HTMLElement>('#wh-joy-base');
    const joyKnob = this.root.querySelector<HTMLElement>('#wh-joy-knob');
    const actBtn = this.root.querySelector<HTMLButtonElement>('#wh-touch-act-btn');
    if (!joyBase || !joyKnob || !actBtn) return;

    let activePointerId: number | null = null;
    const maxRadius = 30;

    const updateStick = (clientX: number, clientY: number) => {
      const rect = joyBase.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxRadius) {
        dx = (dx / dist) * maxRadius;
        dy = (dy / dist) * maxRadius;
      }
      joyKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
      this.actions.onVirtualMove?.(dx / maxRadius, dy / maxRadius);
    };

    const resetStick = () => {
      activePointerId = null;
      joyKnob.style.transform = 'translate(0px, 0px)';
      this.actions.onVirtualMove?.(0, 0);
    };

    joyBase.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      activePointerId = e.pointerId;
      joyBase.setPointerCapture(e.pointerId);
      updateStick(e.clientX, e.clientY);
    });
    joyBase.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activePointerId) return;
      e.stopPropagation();
      updateStick(e.clientX, e.clientY);
    });
    joyBase.addEventListener('pointerup', (e) => {
      if (e.pointerId !== activePointerId) return;
      e.stopPropagation();
      resetStick();
    });
    joyBase.addEventListener('pointercancel', resetStick);

    actBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      actBtn.classList.add('pressed');
      this.actions.onVirtualAction?.(true);
    });
    const releaseAct = (e: Event) => {
      e.stopPropagation();
      actBtn.classList.remove('pressed');
      this.actions.onVirtualAction?.(false);
    };
    actBtn.addEventListener('pointerup', releaseAct);
    actBtn.addEventListener('pointercancel', releaseAct);
    actBtn.addEventListener('pointerleave', releaseAct);
  }

  private bindButtons(): void {
    this.root.querySelector('#wh-btn-time')!.addEventListener('click', () => this.actions.onAdvanceTime());
    this.root.querySelector('#wh-btn-weather')!.addEventListener('click', () => this.actions.onCycleWeather());
    this.questsBtn.addEventListener('click', () => this.toggleModal('quests'));
    this.powersBtn.addEventListener('click', () => this.toggleModal('powers'));
    this.buildBtn.addEventListener('click', () => this.toggleModal('build'));
    this.root.querySelector('#wh-btn-bag')!.addEventListener('click', () => this.toggleModal('inventory'));
    this.root.querySelector('#wh-btn-codex')!.addEventListener('click', () => this.toggleModal('codex'));
    this.enchantBtn.addEventListener('click', () => this.toggleModal('enchant'));
    this.cookBtn.addEventListener('click', () => this.toggleModal('cauldron'));
    this.waystoneBtn.addEventListener('click', () => this.toggleModal('waystones'));
    this.merchantBtn.addEventListener('click', () => this.toggleModal('merchant'));
    this.buildDoneBtn.addEventListener('click', () => this.actions.onSelectBuildKind(null));
    this.conjureCityBtn.addEventListener('click', () => {
      this.setModal('none');
      this.actions.onConjureCity();
    });
    this.root.querySelector('#wh-btn-music')!.addEventListener('click', () => this.actions.onPlayMusicNote());
    this.enchantPromptEl.addEventListener('click', () => this.setModal('enchant'));
    this.cauldronPromptEl.addEventListener('click', () => this.setModal('cauldron'));
    this.waystonePromptEl.addEventListener('click', () => this.setModal('waystones'));
    this.merchantPromptEl.addEventListener('click', () => this.setModal('merchant'));
    this.root.querySelector('#wh-btn-help')!.addEventListener('click', () => this.toggleModal('help'));
    this.muteBtn.addEventListener('click', () => {
      const muted = this.actions.onToggleMute();
      this.muteBtn.textContent = muted ? '🔇' : '🔊';
    });

    this.mpStatusBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.mpDrawerOpen = !this.mpDrawerOpen;
      this.mpDrawerEl.classList.toggle('open', this.mpDrawerOpen);
      if (this.mpDrawerOpen) {
        this.renderMultiplayerHud();
      }
    });

    const triggerCopyInvite = () => {
      this.actions.onCopyInvite();
      this.flashInviteCopied();
    };
    this.mpInviteBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      triggerCopyInvite();
    });
    this.mpDrawerCopyBtn.addEventListener('click', triggerCopyInvite);

    const submitName = () => {
      const nextName = this.mpNameInput.value.trim();
      if (nextName.length > 0) {
        this.actions.onRenamePlayer(nextName);
      }
    };
    this.mpNameSaveBtn.addEventListener('click', submitName);
    this.mpNameInput.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') {
        ev.preventDefault();
        submitName();
        this.mpNameInput.blur();
      }
    });
    this.mpNameInput.addEventListener('keyup', (ev) => ev.stopPropagation());

    const submitJoin = () => {
      const code = this.mpJoinInput.value.trim().toUpperCase();
      if (code.length > 0) {
        this.actions.onJoinRoom(code);
        this.mpJoinInput.value = '';
      }
    };
    this.mpJoinBtn.addEventListener('click', submitJoin);
    this.mpJoinInput.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') {
        ev.preventDefault();
        submitJoin();
        this.mpJoinInput.blur();
      }
    });
    this.mpJoinInput.addEventListener('keyup', (ev) => ev.stopPropagation());

    document.addEventListener('click', (ev) => {
      if (this.mpDrawerOpen && !this.mpWrapEl.contains(ev.target as Node)) {
        this.mpDrawerOpen = false;
        this.mpDrawerEl.classList.remove('open');
      }
    });

    this.enchantApplyBtn.addEventListener('click', () => {
      if (
        this.selectedToolSlot === null ||
        this.selectedCatalystSlot === null ||
        this.selectedEnchantId === null
      ) {
        return;
      }
      this.actions.onApplyEnchantment(
        this.selectedToolSlot,
        this.selectedCatalystSlot,
        this.selectedEnchantId
      );
    });

    this.cauldronBrewBtn.addEventListener('click', () => {
      if (
        this.selectedAlchemySlots.length < MIN_ALCHEMY_INGREDIENTS ||
        this.selectedAlchemySlots.length > MAX_ALCHEMY_INGREDIENTS
      ) {
        return;
      }
      this.actions.onCraftAlchemy([...this.selectedAlchemySlots]);
      this.selectedAlchemySlots = [];
      this.renderCauldronModal();
    });

    this.waystonePlaceBtn.addEventListener('click', () => {
      this.actions.onPlaceWaystone();
    });

    this.root.querySelectorAll('[data-close]').forEach((btn) =>
      btn.addEventListener('click', () => this.setModal('none'))
    );
  }

  private flashInviteCopied(): void {
    if (this.mpInviteFlashTimer !== null) {
      clearTimeout(this.mpInviteFlashTimer);
    }
    this.mpInviteBtn.textContent = '✓ Copied!';
    this.mpInviteBtn.classList.add('copied');
    this.mpDrawerCopyBtn.textContent = '✓ Copied!';
    this.mpInviteFlashTimer = setTimeout(() => {
      this.mpInviteBtn.textContent = 'Invite';
      this.mpInviteBtn.classList.remove('copied');
      this.mpDrawerCopyBtn.textContent = 'Copy Invite Link';
      this.mpInviteFlashTimer = null;
    }, 2000);
  }

  private seedInitialMagicHud(): void {
    const initialSpells: SpellStateSnapshot[] = Object.values(SPELL_CONFIGS).map((cfg) => ({
      id: cfg.id,
      name: cfg.name,
      hotkey: cfg.hotkey,
      manaCost: cfg.manaCost,
      cooldownRemaining: 0,
      cooldownTotal: cfg.cooldownSec,
      color: cfg.color,
      description: cfg.description,
      active: false,
    }));
    this.updateMagicHud(
      phase2Config.mana.maxMana,
      phase2Config.mana.maxMana,
      phase2Config.mana.baseRegenPerSec,
      initialSpells,
      false
    );
  }

  isModalOpen(): boolean {
    return this.openModal !== 'none';
  }

  toggleModal(which: Exclude<HudModalKind, 'none'>): void {
    this.setModal(this.openModal === which ? 'none' : which);
  }

  setModal(which: HudModalKind): void {
    this.openModal = which;
    this.swapFromSlot = null;
    this.hoveredSpellId = null;
    this.hideTooltip();
    if (which !== 'none' && this.mpDrawerOpen) {
      this.mpDrawerOpen = false;
      this.mpDrawerEl.classList.remove('open');
    }
    this.invModal.classList.toggle('open', which === 'inventory');
    this.codexModal.classList.toggle('open', which === 'codex');
    this.helpModal.classList.toggle('open', which === 'help');
    this.enchantModal.classList.toggle('open', which === 'enchant');
    this.cauldronModal.classList.toggle('open', which === 'cauldron');
    this.waystonesModal.classList.toggle('open', which === 'waystones');
    this.merchantModal.classList.toggle('open', which === 'merchant');
    this.questsModal.classList.toggle('open', which === 'quests');
    this.powersModal.classList.toggle('open', which === 'powers');
    this.buildModal.classList.toggle('open', which === 'build');
    this.enchantBtn.classList.toggle('active', which === 'enchant');
    this.cookBtn.classList.toggle('active', which === 'cauldron');
    this.waystoneBtn.classList.toggle('active', which === 'waystones');
    this.merchantBtn.classList.toggle('active', which === 'merchant');
    this.questsBtn.classList.toggle('active', which === 'quests');
    this.powersBtn.classList.toggle('active', which === 'powers');
    this.buildBtn.classList.toggle('active', which === 'build');
    this.lastInventorySig = '';
    this.lastQuestsModalSig = '';
    this.lastPowersModalSig = '';
    this.lastBuildModalSig = '';
    this.updateProximityPrompts();
    if (which === 'enchant') {
      this.renderEnchantModal();
    } else if (which === 'cauldron') {
      this.renderCauldronModal();
    } else if (which === 'waystones') {
      this.renderWaystonesModal();
    } else if (which === 'merchant') {
      this.renderMerchantModal();
    } else if (which === 'quests') {
      this.renderQuestsModal();
    } else if (which === 'powers') {
      this.renderPowersModal();
    } else if (which === 'build') {
      this.renderBuildModal();
    }
  }

  updateProgressionHud(
    prog: ProgressionSnapshot,
    activeBoss: BossSnapshot | null,
    allBosses: BossSnapshot[],
    activeBuildKind: BuildingKind | null
  ): void {
    this.lastProgression = prog;
    this.lastAllBosses = allBosses;
    this.lastActiveBuildKind = activeBuildKind;

    // 1. Level pill & 4px golden XP bar
    this.levelPillEl.textContent = `Lv.${prog.level}`;
    const xpPct = prog.xpToNext > 0 ? Math.min(100, Math.max(0, (prog.xp / prog.xpToNext) * 100)) : 0;
    this.xpBarFillEl.style.width = `${xpPct.toFixed(1)}%`;
    this.xpBarTrackEl.title = `Level ${prog.level} · XP: ${Math.floor(prog.xp)} / ${prog.xpToNext}`;

    // 2. Top-center Boss Health Bar (hidden unless a living boss is nearby)
    const showBoss = activeBoss !== null && activeBoss.alive;
    this.bossBarEl.classList.toggle('visible', showBoss);
    if (showBoss && activeBoss) {
      this.bossNameEl.textContent = activeBoss.name;
      this.bossTitleEl.textContent = activeBoss.title;
      this.bossLvEl.textContent = `Lv.${activeBoss.level}`;
      this.bossChilledEl.classList.toggle('active', activeBoss.chilled);
      const hpPct =
        activeBoss.maxHp > 0 ? Math.min(100, Math.max(0, (activeBoss.hp / activeBoss.maxHp) * 100)) : 0;
      this.bossHpFillEl.style.width = `${hpPct.toFixed(1)}%`;
      this.bossHpTextEl.textContent = `${Math.ceil(activeBoss.hp)} / ${activeBoss.maxHp} HP`;
    }

    // 3. Build Strip above hotbar
    const inBuildMode = activeBuildKind !== null;
    this.buildStripEl.classList.toggle('visible', inBuildMode);
    if (inBuildMode && activeBuildKind) {
      const cfg = PHASE4_BUILDINGS[activeBuildKind];
      const labelName = cfg ? cfg.name : activeBuildKind;
      this.buildStripLabelEl.textContent = `🏰 Placing: ${labelName} — Click ground to build`;
    }

    // 4. Open Phase 4 modals (cached by signature for zero-flicker scrolling/clicking)
    if (this.openModal === 'quests') {
      this.renderQuestsModal();
    } else if (this.openModal === 'powers') {
      this.renderPowersModal();
    } else if (this.openModal === 'build') {
      this.renderBuildModal();
    }
  }

  private renderQuestsModal(): void {
    const prog = this.lastProgression;
    const bosses = this.lastAllBosses;

    const questsSig = prog.quests
      .map((q) => `${q.id}:${q.progress}:${q.completed ? 1 : 0}:${q.claimed ? 1 : 0}`)
      .join('|');
    const bossesSig = bosses
      .map(
        (b) =>
          `${b.id}:${b.alive ? 1 : 0}:${Math.ceil(b.hp)}:${Math.ceil(b.respawnRemaining)}:${
            b.chilled ? 1 : 0
          }`
      )
      .join('|');
    const sig = `${questsSig}#${bossesSig}`;
    if (sig === this.lastQuestsModalSig) return;
    this.lastQuestsModalSig = sig;

    const claimableCount = prog.quests.filter((q) => q.completed && !q.claimed).length;
    const aliveBossCount = bosses.filter((b) => b.alive).length;
    this.questsSubtitleEl.textContent =
      claimableCount > 0
        ? `${claimableCount} quest reward${claimableCount === 1 ? '' : 's'} ready to claim · ${aliveBossCount}/6 regional bosses active`
        : `${aliveBossCount}/6 regional bosses active across Wildhearth`;

    const prevQuestScroll = this.questsListEl.scrollTop;
    const prevBossScroll = this.bossesListEl.scrollTop;

    this.questsListEl.innerHTML = '';
    for (const q of prog.quests) {
      const claimable = q.completed && !q.claimed;
      const pct = q.targetCount > 0 ? Math.min(100, Math.round((q.progress / q.targetCount) * 100)) : 0;
      const card = document.createElement('div');
      card.className = `wh-quest-card${claimable ? ' claimable' : ''}${q.claimed ? ' claimed' : ''}`;

      const rewardParts: string[] = [];
      if (q.xpReward > 0) rewardParts.push(`+${q.xpReward} XP`);
      if (q.goldReward > 0) rewardParts.push(`+${q.goldReward}g`);
      if (q.apReward > 0) rewardParts.push(`+${q.apReward} AP`);

      card.innerHTML = `
        <div class="wh-quest-top">
          <div style="min-width:0">
            <div class="wh-quest-title">${this.esc(q.title)}</div>
            <div class="wh-quest-desc">${this.esc(q.description)}</div>
          </div>
          ${
            claimable
              ? `<button class="wh-btn wh-claim-btn" type="button">Claim</button>`
              : q.claimed
              ? `<span class="wh-claimed-badge">✓ Claimed</span>`
              : ''
          }
        </div>
        <div class="wh-quest-bottom">
          <div class="wh-quest-progress-wrap">
            <div class="wh-quest-progress-track">
              <div class="wh-quest-progress-fill" style="width:${pct}%"></div>
            </div>
            <span class="wh-quest-count">${Math.min(q.progress, q.targetCount)}/${q.targetCount}</span>
          </div>
          <span class="wh-quest-rewards">${this.esc(rewardParts.join(' · '))}</span>
        </div>
      `;

      const claimBtn = card.querySelector<HTMLButtonElement>('.wh-claim-btn');
      if (claimBtn) {
        claimBtn.addEventListener('click', () => this.actions.onClaimQuest(q.id));
      }
      this.questsListEl.appendChild(card);
    }

    this.bossesListEl.innerHTML = '';
    for (const b of bosses) {
      const biome = BIOME_LABELS[b.biome] ?? BIOME_LABELS.sunmeadow;
      const hpPct = b.maxHp > 0 ? Math.min(100, Math.max(0, (b.hp / b.maxHp) * 100)) : 0;
      const statusText = b.alive
        ? `Alive · ${Math.ceil(b.hp)}/${b.maxHp} HP`
        : `Respawns in ${Math.max(1, Math.ceil(b.respawnRemaining))}s`;

      const card = document.createElement('div');
      card.className = 'wh-boss-card';
      card.innerHTML = `
        <div class="wh-boss-card-top">
          <span class="wh-biome-badge" style="color:${biome.color}">${biome.icon} ${this.esc(biome.name)}</span>
          <span class="wh-boss-lv">Lv.${b.level}</span>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <div style="min-width:0">
            <div style="font-size:12.5px;font-weight:700;color:#ffe8c2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${this.esc(
              b.name
            )}</div>
            <div style="font-size:10.5px;color:var(--wh-muted)">${this.esc(b.title)}</div>
          </div>
          <button class="wh-btn wh-btn-sm" type="button">⚔ Warp</button>
        </div>
        <div class="wh-boss-card-meta">
          <span style="color:${b.alive ? '#ff9aa4' : 'var(--wh-muted)'}">${this.esc(statusText)}</span>
          ${b.alive && b.chilled ? '<span style="color:#8ee6ff;font-weight:700">❄️ Chilled</span>' : ''}
        </div>
        <div class="wh-boss-mini-track">
          <div class="wh-boss-mini-fill" style="width:${b.alive ? hpPct.toFixed(1) : 0}%"></div>
        </div>
      `;

      const warpBtn = card.querySelector('button')!;
      warpBtn.addEventListener('click', () => {
        this.setModal('none');
        this.actions.onWarpToBoss(b.biome);
      });
      this.bossesListEl.appendChild(card);
    }

    this.questsListEl.scrollTop = prevQuestScroll;
    this.bossesListEl.scrollTop = prevBossScroll;
  }

  private renderPowersModal(): void {
    const prog = this.lastProgression;
    const unlockedSet = new Set<SkillId>(prog.unlockedSkills);
    const sig = `${prog.level}|${Math.floor(prog.xp)}|${prog.xpToNext}|${prog.ap}|${prog.unlockedSkills.join(',')}`;
    if (sig === this.lastPowersModalSig) return;
    this.lastPowersModalSig = sig;

    this.powersStatsEl.textContent = `Level ${prog.level} · ${Math.floor(prog.xp)} / ${prog.xpToNext} XP`;
    this.powersApEl.textContent = `${prog.ap} Available AP`;

    const prevScroll = this.powersGridEl.scrollTop;
    this.powersGridEl.innerHTML = '';

    for (const branch of POWER_BRANCHES) {
      const col = document.createElement('div');
      col.className = 'wh-branch-col';
      col.innerHTML = `<div class="wh-branch-header" style="color:${branch.color}">${this.esc(branch.label)}</div>`;

      const branchSkills = PHASE4_SKILLS.filter((s) => s.branch === branch.id).sort(
        (a, b) => a.tier - b.tier
      );

      for (const skill of branchSkills) {
        const isUnlocked = unlockedSet.has(skill.id);
        const prereqMet = !skill.requires || unlockedSet.has(skill.requires);
        const canUnlock = !isUnlocked && prereqMet && prog.ap >= skill.costAp;
        const reqName = skill.requires ? SKILL_NAME_BY_ID.get(skill.requires) ?? skill.requires : null;

        const card = document.createElement('div');
        card.className = `wh-skill-card${isUnlocked ? ' unlocked' : ''}${
          skill.isUltimate ? ' ultimate' : ''
        }`;

        const tierLabel = skill.isUltimate ? `Tier ${skill.tier} · Ultimate` : `Tier ${skill.tier}`;
        const prereqHtml = reqName
          ? `<div class="wh-skill-prereq${prereqMet ? ' met' : ''}">${
              prereqMet ? '✓' : '🔒'
            } Requires: ${this.esc(reqName)}</div>`
          : `<div class="wh-skill-prereq met">✓ Base Tier</div>`;

        card.innerHTML = `
          <div class="wh-skill-top">
            <span class="wh-skill-tier">${tierLabel}</span>
            ${
              isUnlocked
                ? '<span class="wh-claimed-badge">✓ Unlocked</span>'
                : `<span style="font-size:10px;font-weight:700;color:var(--wh-gold)">${skill.costAp} AP</span>`
            }
          </div>
          <div class="wh-skill-name" style="color:${skill.color}">${skill.icon} ${this.esc(skill.name)}</div>
          ${prereqHtml}
          <div class="wh-skill-desc">${this.esc(skill.description)}</div>
        `;

        if (!isUnlocked) {
          const unlockBtn = document.createElement('button');
          unlockBtn.type = 'button';
          unlockBtn.className = 'wh-btn wh-btn-sm';
          unlockBtn.style.width = '100%';
          unlockBtn.style.marginTop = '2px';
          unlockBtn.disabled = !canUnlock;
          unlockBtn.textContent = `Unlock (${skill.costAp} AP)`;
          unlockBtn.addEventListener('click', () => this.actions.onUnlockSkill(skill.id));
          card.appendChild(unlockBtn);
        } else if (skill.isUltimate) {
          const castBtn = document.createElement('button');
          castBtn.type = 'button';
          castBtn.className = 'wh-btn wh-cast-ult-btn';
          castBtn.textContent = 'CAST ULTIMATE';
          castBtn.addEventListener('click', () => {
            this.setModal('none');
            this.actions.onCastUltimate(skill.id as UltimateId);
          });
          card.appendChild(castBtn);
        }

        col.appendChild(card);
      }

      this.powersGridEl.appendChild(col);
    }

    this.powersGridEl.scrollTop = prevScroll;
  }

  private renderBuildModal(): void {
    const unlockedSet = new Set<SkillId>(this.lastProgression.unlockedSkills);
    const hasCityGenesis = unlockedSet.has('city_genesis');
    const hasMasterMason = unlockedSet.has('master_mason');
    const sig = `${this.lastActiveBuildKind ?? 'none'}|${hasMasterMason ? 1 : 0}|${hasCityGenesis ? 1 : 0}`;
    if (sig === this.lastBuildModalSig) return;
    this.lastBuildModalSig = sig;

    this.buildSubtitleEl.textContent = this.lastActiveBuildKind
      ? `Currently placing ${PHASE4_BUILDINGS[this.lastActiveBuildKind]?.name ?? this.lastActiveBuildKind} — click any structure to switch`
      : 'Select a structure to enter Build Mode & click the ground to conjure';

    this.buildGridEl.innerHTML = '';
    for (const cfg of Object.values(PHASE4_BUILDINGS)) {
      const reqSkill = cfg.requiresSkill;
      const locked = reqSkill !== null && !unlockedSet.has(reqSkill);
      const reqName = reqSkill ? SKILL_NAME_BY_ID.get(reqSkill) ?? reqSkill : '';
      const isSelected = this.lastActiveBuildKind === cfg.id;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.disabled = locked;
      btn.className = `wh-build-card${isSelected ? ' active' : ''}`;
      btn.innerHTML = `
        <span class="wh-build-icon">${cfg.icon}</span>
        <div style="min-width:0;flex:1">
          <div style="font-size:12.5px;font-weight:700;color:${isSelected ? 'var(--wh-gold)' : 'var(--wh-text)'}">${this.esc(
            cfg.name
          )}</div>
          <div style="font-size:11px;color:${locked ? '#ff9f9f' : 'var(--wh-teal)'};margin-top:2px">
            ${locked ? `🔒 Requires: ${this.esc(reqName)}` : `${cfg.manaCost} Mana · Click to place`}
          </div>
        </div>
      `;
      btn.addEventListener('click', () => {
        if (locked) return;
        this.actions.onSelectBuildKind(cfg.id);
        this.setModal('none');
      });
      this.buildGridEl.appendChild(btn);
    }

    this.conjureCityBtn.disabled = !hasCityGenesis;
    if (hasCityGenesis) {
      this.cityHeroDescEl.textContent =
        'Ready! Raises a Keep, Cottages, Wizard Spire, Windmill, Fountain & Lamps around you.';
    } else {
      const cgName = SKILL_NAME_BY_ID.get('city_genesis') ?? 'ULTIMATE: Conjure Entire City';
      this.cityHeroDescEl.textContent = `Locked — Unlock "${cgName}" in Geomancy Tier 3 (⚡ Powers & Upgrades).`;
    }
  }

  updateMagicHud(
    mana: number,
    maxMana: number,
    manaRegen: number,
    spells: SpellStateSnapshot[],
    nearEnchantTable: boolean,
    holdingWand = false,
    selectedSpellId?: SpellId
  ): void {
    const arcaneDock = this.root.querySelector<HTMLElement>('#wh-arcane-dock');
    if (arcaneDock) {
      const showArcane = holdingWand || mana < maxMana - 0.5;
      arcaneDock.classList.toggle('visible', showArcane);
    }
    this.currentMana = mana;
    const prevNear = this.nearEnchantTable;
    this.nearEnchantTable = nearEnchantTable;

    const clampedMana = Math.max(0, Math.min(maxMana, mana));
    const pct = maxMana > 0 ? (clampedMana / maxMana) * 100 : 0;
    this.manaFillEl.style.width = `${pct.toFixed(1)}%`;
    this.manaLabelEl.textContent = `Mana: ${Math.floor(clampedMana)} / ${Math.round(maxMana)} (+${manaRegen.toFixed(1)}/s)`;

    this.enchantBtn.classList.toggle('enchant-ready', nearEnchantTable);
    this.updateProximityPrompts();

    const orderKey = spells.map((s) => s.id).join(',');
    if (orderKey !== this.spellOrderKey) {
      this.buildSpellBar(spells);
      this.spellOrderKey = orderKey;
    }

    for (const spell of spells) {
      this.spellSnapshots.set(spell.id, spell);
      const refs = this.spellButtons.get(spell.id);
      if (!refs) continue;

      const onCd = spell.cooldownRemaining > 0.05;
      refs.btn.classList.toggle('active', spell.active);
      refs.btn.classList.toggle('low-mana', mana < spell.manaCost);
      refs.btn.classList.toggle('on-cooldown', onCd);

      if (onCd && spell.cooldownTotal > 0) {
        const cdPct = Math.min(100, Math.max(0, (spell.cooldownRemaining / spell.cooldownTotal) * 100));
        refs.cdSweep.style.height = `${cdPct.toFixed(1)}%`;
        refs.cdText.textContent = `${spell.cooldownRemaining.toFixed(1)}s`;
        refs.cdText.style.display = 'flex';
      } else {
        refs.cdSweep.style.height = '0%';
        refs.cdText.style.display = 'none';
      }
    }

    if (this.hoveredSpellId && this.tooltipEl.classList.contains('visible')) {
      const hovered = this.spellSnapshots.get(this.hoveredSpellId);
      if (hovered) {
        this.renderSpellTooltipContent(hovered);
      }
    }

    if (this.openModal === 'enchant' && prevNear !== nearEnchantTable) {
      this.updateEnchantFooter();
    } else if (this.openModal === 'enchant') {
      this.updateEnchantFooter();
    }
  }

  private updateProximityPrompts(): void {
    const noModal = !this.isModalOpen();
    this.enchantPromptEl.classList.toggle('visible', this.nearEnchantTable && noModal);
    this.cauldronPromptEl.classList.toggle('visible', this.nearCauldron && noModal);
    this.waystonePromptEl.classList.toggle('visible', this.nearWaystone && noModal);
    this.merchantPromptEl.classList.toggle('visible', this.nearMerchant && noModal);
  }

  updateMultiplayerHud(status: MultiplayerStatusSnapshot): void {
    this.mpStatus = status;
    this.renderMultiplayerHud();
    this.updateBuffPill();
  }

  updateWorldLifeHud(
    gold: number,
    nearCauldron: boolean,
    nearWaystone: boolean,
    nearMerchant: boolean,
    waystones: readonly WaystoneEntry[],
    buffTimer: number
  ): void {
    this.gold = gold;
    this.nearCauldron = nearCauldron;
    this.nearWaystone = nearWaystone;
    this.nearMerchant = nearMerchant;
    this.waystones = [...waystones];
    this.buffTimer = buffTimer;

    this.goldEl.textContent = `🪙 ${Math.floor(gold)}g`;
    this.cookBtn.classList.toggle('enchant-ready', nearCauldron);
    this.waystoneBtn.classList.toggle('enchant-ready', nearWaystone);
    this.merchantBtn.classList.toggle('enchant-ready', nearMerchant);
    this.updateProximityPrompts();
    this.updateBuffPill();

    const modalSig = `${this.openModal}|${Math.floor(gold)}|${nearCauldron}|${nearWaystone}|${nearMerchant}|${this.waystones
      .map((w) => `${w.id}:${w.x}:${w.z}`)
      .join(',')}`;
    if (modalSig !== this.lastWorldLifeModalSig) {
      this.lastWorldLifeModalSig = modalSig;
      if (this.openModal === 'cauldron') {
        this.updateCauldronFooter();
      } else if (this.openModal === 'waystones') {
        this.renderWaystonesModal();
      } else if (this.openModal === 'merchant') {
        this.renderMerchantModal();
      }
    }
  }

  private updateBuffPill(): void {
    const friends = this.mpStatus.nearbyFriendsCount;
    const hasBuff = friends > 0 || this.buffTimer > 0.1;
    this.buffPillEl.classList.toggle('active', hasBuff);
    if (!hasBuff) return;
    if (friends > 0) {
      this.buffPillEl.textContent = `✨ Cozy Buff (${friends})`;
    } else {
      this.buffPillEl.textContent = `✨ Cozy ${Math.ceil(this.buffTimer)}s`;
    }
  }

  private renderMultiplayerHud(): void {
    const st = this.mpStatus;
    const count = Math.max(1, st.peers.length);

    this.mpDotEl.classList.toggle('online', st.connected);
    this.mpDotEl.classList.toggle('connecting', !st.connected && st.connecting);
    if (st.connected) {
      this.mpStatusTextEl.textContent = `Online · ${count}`;
    } else if (st.connecting) {
      this.mpStatusTextEl.textContent = 'Joining…';
    } else {
      this.mpStatusTextEl.textContent = 'Solo';
    }

    if (!this.mpDrawerOpen) return;

    this.mpRoomBadgeEl.textContent = st.roomCode || 'SOLO';
    if (document.activeElement !== this.mpNameInput) {
      this.mpNameInput.value = st.playerName || '';
    }

    const selfPeer = st.peers.find((p) => p.isSelf);
    const refX = selfPeer ? selfPeer.x : this.playerX;
    const refZ = selfPeer ? selfPeer.z : this.playerZ;

    this.mpPeersEl.innerHTML = '';
    if (st.peers.length === 0) {
      const soloBiome = BIOME_LABELS.sunmeadow;
      this.mpPeersEl.innerHTML = `
        <div class="wh-mp-peer">
          <div class="wh-mp-peer-left">
            <span class="wh-mp-cloak-dot" style="background:#3a8f6e"></span>
            <span class="wh-mp-peer-name">${this.esc(st.playerName || 'You')} (You)</span>
          </div>
          <div class="wh-mp-peer-right">
            <span class="wh-mp-peer-biome" style="color:${soloBiome.color}">${soloBiome.icon} Offline</span>
          </div>
        </div>
      `;
      return;
    }

    for (const peer of st.peers) {
      const b = BIOME_LABELS[peer.biome] ?? BIOME_LABELS.sunmeadow;
      const isNearby =
        !peer.isSelf &&
        (Math.hypot(peer.x - refX, peer.z - refZ) <= PROXIMITY_BUFF_RADIUS ||
          (st.nearbyFriendsCount > 0 && st.peers.length === 2));

      const row = document.createElement('div');
      row.className = 'wh-mp-peer';
      row.innerHTML = `
        <div class="wh-mp-peer-left">
          <span class="wh-mp-cloak-dot" style="background:${this.esc(peer.cloakColor)}"></span>
          <span class="wh-mp-peer-name">${this.esc(peer.name)}${peer.isSelf ? ' (You)' : ''}</span>
        </div>
        <div class="wh-mp-peer-right">
          ${isNearby ? '<span class="wh-mp-cozy-tag">Cozy Buff</span>' : ''}
          <span class="wh-mp-peer-biome" style="color:${b.color}">${b.icon} ${this.esc(b.name)}</span>
        </div>
      `;
      this.mpPeersEl.appendChild(row);
    }
  }

  private buildSpellBar(spells: SpellStateSnapshot[]): void {
    this.spellBarEl.innerHTML = '';
    this.spellButtons.clear();

    for (const spell of spells) {
      this.spellSnapshots.set(spell.id, spell);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wh-spell-btn';
      btn.style.setProperty('--spell-color', spell.color);
      btn.dataset.spellId = spell.id;

      const label = SHORT_SPELL_NAMES[spell.id] ?? spell.name.split(' ')[0];
      btn.innerHTML = `
        <div class="wh-spell-top">
          <span class="wh-spell-key">${this.esc(spell.hotkey)}</span>
          <span class="wh-spell-cost">${spell.manaCost}</span>
        </div>
        <div class="wh-spell-bottom">
          <span class="wh-spell-dot" style="background:${spell.color};box-shadow:0 0 7px ${spell.color}"></span>
          <span class="wh-spell-name">${this.esc(label)}</span>
        </div>
        <div class="wh-spell-cd-sweep"></div>
        <div class="wh-spell-cd-text"></div>
      `;

      const cdSweep = btn.querySelector('.wh-spell-cd-sweep') as HTMLElement;
      const cdText = btn.querySelector('.wh-spell-cd-text') as HTMLElement;
      this.spellButtons.set(spell.id, { btn, cdSweep, cdText });

      btn.addEventListener('click', () => this.actions.onCastSpell(spell.id));
      btn.addEventListener('mouseenter', (ev) => {
        const snap = this.spellSnapshots.get(spell.id) ?? spell;
        this.showSpellTooltip(snap, ev.clientX, ev.clientY);
      });
      btn.addEventListener('mousemove', (ev) => this.positionTooltip(ev.clientX, ev.clientY));
      btn.addEventListener('mouseleave', () => {
        this.hoveredSpellId = null;
        this.hideTooltip();
      });

      this.spellBarEl.appendChild(btn);
    }
  }

  showToast(title: string, subtitle?: string, accent = '#f5c86b'): void {
    const el = document.createElement('div');
    el.className = 'wh-panel wh-toast';
    el.style.borderLeftColor = accent;
    el.innerHTML = `<div class="wh-toast-title" style="color:${accent}">${this.esc(title)}</div>${
      subtitle ? `<div class="wh-toast-sub">${this.esc(subtitle)}</div>` : ''
    }`;
    this.toastEl.appendChild(el);
    while (this.toastEl.children.length > 4) {
      this.toastEl.firstElementChild?.remove();
    }
    setTimeout(() => el.remove(), 4200);
  }

  updateWorldInfo(
    biome: BiomeId,
    time: WorldTimeState,
    clockText: string,
    px: number,
    pz: number,
    cx: number,
    cz: number,
    fps: number
  ): void {
    this.playerX = px;
    this.playerZ = pz;
    const b = BIOME_LABELS[biome] ?? BIOME_LABELS.sunmeadow;
    this.biomeEl.textContent = `${b.icon} ${b.name}`;
    this.biomeEl.style.color = b.color;
    this.phaseEl.textContent = time.phase === 'golden' ? 'Golden Hour' : time.phase;
    this.clockEl.textContent = `Day ${time.day} · ${clockText}`;
    const wIcon = time.weather === 'rain' ? '🌧 Rain' : time.weather === 'mist' ? '🌫 Mist' : '☀ Clear';
    this.weatherEl.textContent = wIcon;
    this.coordsEl.textContent = `(${Math.round(px)}, ${Math.round(pz)}) · Chunk (${cx}, ${cz})`;
    this.fpsEl.textContent = `${Math.round(fps)} FPS`;
  }

  syncInventory(inventory: Inventory, codex: LivingCodex): void {
    this.lastInventory = inventory;
    const sig =
      `${inventory.activeHotbarIndex}|${this.swapFromSlot}|${this.openModal}|${codex.count()}|` +
      inventory.slots
        .map((s) =>
          s
            ? `${s.id}:${s.count}:${s.waterCharges ?? ''}:${s.maxWaterCharges ?? ''}:${
                s.enchantments?.join('+') ?? ''
              }`
            : '_'
        )
        .join(',');
    if (sig === this.lastInventorySig) return;
    this.lastInventorySig = sig;

    // Render Hotbar (slots 0..5)
    this.hotbarEl.innerHTML = '';
    for (let i = 0; i < HOTBAR_SLOTS; i++) {
      const slotEl = this.createSlotElement(inventory.slots[i], i, i === inventory.activeHotbarIndex, true);
      slotEl.addEventListener('click', () => this.actions.onSelectHotbar(i));
      this.hotbarEl.appendChild(slotEl);
    }

    // Render Inventory Modal when open
    if (this.openModal === 'inventory') {
      const mag = inventory.getMagnetRadius().toFixed(1);
      const luck = Math.round(inventory.getLuckBonus() * 100);
      this.invStatsEl.textContent = `Pull: ${mag}m · Luck: +${luck}% · Click 2 slots to swap · Q toss · Eat/Drink items`;
      this.invGrid.innerHTML = '';
      for (let i = 0; i < inventory.slots.length; i++) {
        const item = inventory.slots[i];
        const slotEl = this.createSlotElement(
          item,
          i,
          i === inventory.activeHotbarIndex,
          i < HOTBAR_SLOTS
        );
        if (this.swapFromSlot === i) slotEl.classList.add('selected-swap');
        slotEl.addEventListener('click', () => {
          if (this.swapFromSlot === null) {
            this.swapFromSlot = i;
            this.lastInventorySig = '';
          } else {
            this.actions.onSwapSlots(this.swapFromSlot, i);
            this.swapFromSlot = null;
            this.lastInventorySig = '';
          }
        });
        if (item && (item.category === 'food' || item.category === 'potion')) {
          const useBtn = document.createElement('button');
          useBtn.type = 'button';
          useBtn.className = 'wh-slot-use-btn';
          useBtn.textContent = item.category === 'potion' ? 'Drink' : 'Eat';
          useBtn.title = `${useBtn.textContent} ${item.name} (or right-click)`;
          useBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            this.actions.onConsumeSlot(i);
          });
          slotEl.appendChild(useBtn);
          slotEl.addEventListener('contextmenu', (ev) => {
            ev.preventDefault();
            this.actions.onConsumeSlot(i);
          });
        }
        this.invGrid.appendChild(slotEl);
      }
    }

    // Render Living Codex when open
    if (this.openModal === 'codex') {
      const entries = codex.getAll();
      this.codexCountEl.textContent = `${entries.length} unique procedural ${
        entries.length === 1 ? 'discovery' : 'discoveries'
      } recorded`;
      this.codexList.innerHTML = '';
      if (entries.length === 0) {
        this.codexList.innerHTML = `<div style="padding:18px;text-align:center;color:var(--wh-muted);font-size:13px">Explore Wildhearth's 6 biomes, forage glowing caps, or fish off the dock to fill the Living Codex!</div>`;
      } else {
        for (const e of entries) {
          const iconUrl = this.atlas.getItemDataUrl(e.iconShape, e.primaryColor, e.accentColor);
          const rCol = RARITY_COLORS[e.rarity];
          const biomeLabel = BIOME_LABELS[e.biome] ?? BIOME_LABELS.sunmeadow;
          const row = document.createElement('div');
          row.className = 'wh-codex-row';
          row.innerHTML = `
            <img class="wh-pixel-icon" src="${iconUrl}" alt="" />
            <div style="flex:1">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <strong style="color:${rCol};font-size:13.5px">${this.esc(e.name)}</strong>
                <span style="font-size:11px;color:var(--wh-muted);text-transform:uppercase">${e.rarity} · ×${e.timesFound}</span>
              </div>
              <div style="font-size:11.5px;color:#d6d0c4;margin-top:2px">
                First discovered by <strong>${this.esc(e.discoveredBy)}</strong> in <strong style="color:${biomeLabel.color}">${biomeLabel.icon} ${this.esc(biomeLabel.name)}</strong>${
                  e.bestWeight ? ` · Best: ${e.bestWeight} lb` : ''
                }
              </div>
              <div class="wh-tt-tags" style="margin-top:5px">
                ${e.sampleTags.map((t) => `<span class="wh-tag-pill">${this.esc(t)}</span>`).join('')}
              </div>
            </div>
          `;
          this.codexList.appendChild(row);
        }
      }
    }

    // Render Phase 2/3 Interactive Modals when open
    if (this.openModal === 'enchant') {
      this.renderEnchantModal();
    } else if (this.openModal === 'cauldron') {
      this.renderCauldronModal();
    } else if (this.openModal === 'waystones') {
      this.renderWaystonesModal();
    } else if (this.openModal === 'merchant') {
      this.renderMerchantModal();
    }
  }

  private renderEnchantModal(): void {
    const slots = this.lastInventory?.slots ?? [];
    const tools: { slot: number; item: ProceduralItem }[] = [];
    const catalysts: { slot: number; item: ProceduralItem }[] = [];

    for (let i = 0; i < slots.length; i++) {
      const item = slots[i];
      if (!item) continue;
      if (item.category === 'tool' && item.toolKind) {
        tools.push({ slot: i, item });
      } else if (CATALYST_CATEGORIES.has(item.category)) {
        catalysts.push({ slot: i, item });
      }
    }

    // Revalidate current selections against live inventory
    if (
      this.selectedToolSlot !== null &&
      !tools.some((entry) => entry.slot === this.selectedToolSlot)
    ) {
      this.selectedToolSlot = null;
    }
    if (
      this.selectedCatalystSlot !== null &&
      !catalysts.some((entry) => entry.slot === this.selectedCatalystSlot)
    ) {
      this.selectedCatalystSlot = null;
    }

    const selectedTool =
      tools.find((entry) => entry.slot === this.selectedToolSlot)?.item ?? null;

    if (this.selectedEnchantId !== null) {
      const cfg = ENCHANTMENT_CONFIGS[this.selectedEnchantId];
      const compatible =
        selectedTool?.toolKind !== undefined &&
        cfg !== undefined &&
        cfg.compatibleTools.includes(selectedTool.toolKind);
      const alreadyApplied = selectedTool?.enchantments?.includes(this.selectedEnchantId) ?? false;
      if (!compatible || alreadyApplied) {
        this.selectedEnchantId = null;
      }
    }

    // Step 1: Tools
    this.enchantToolsEl.innerHTML = '';
    if (tools.length === 0) {
      this.enchantToolsEl.innerHTML = `<div class="wh-enchant-empty">No enchantable tools in satchel.</div>`;
    } else {
      for (const { slot, item } of tools) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `wh-enchant-card${this.selectedToolSlot === slot ? ' selected' : ''}`;
        const iconUrl = this.atlas.getItemDataUrl(item.iconShape, item.primaryColor, item.accentColor);
        const rCol = RARITY_COLORS[item.rarity];
        const enchPills =
          item.enchantments && item.enchantments.length > 0
            ? item.enchantments
                .map((eid) => {
                  const cfg = ENCHANTMENT_CONFIGS[eid];
                  const col = cfg?.auraColor ?? '#ffd45a';
                  return `<span class="wh-enchant-star-pill" style="color:${col};border-color:${col}">★ ${this.esc(
                    cfg?.name ?? eid
                  )}</span>`;
                })
                .join('')
            : `<span class="wh-enchant-card-meta">Unenchanted · Slot ${slot + 1}</span>`;

        card.innerHTML = `
          <img class="wh-pixel-icon" style="width:28px;height:28px" src="${iconUrl}" alt="" />
          <div class="wh-enchant-card-info">
            <div class="wh-enchant-card-title" style="color:${rCol}">${this.esc(item.name)}</div>
            <div class="wh-enchant-stars">${enchPills}</div>
          </div>
        `;
        card.addEventListener('click', () => {
          this.selectedToolSlot = slot;
          this.renderEnchantModal();
        });
        card.addEventListener('mouseenter', (ev) => this.showTooltip(item, ev.clientX, ev.clientY));
        card.addEventListener('mousemove', (ev) => this.positionTooltip(ev.clientX, ev.clientY));
        card.addEventListener('mouseleave', () => this.hideTooltip());
        this.enchantToolsEl.appendChild(card);
      }
    }

    // Step 2: Catalysts (Ley Crystal Shard / reagent / relic / scroll)
    this.enchantCatalystsEl.innerHTML = '';
    if (catalysts.length === 0) {
      this.enchantCatalystsEl.innerHTML = `<div class="wh-enchant-empty">No catalysts (reagents, relics, or scrolls) in satchel.</div>`;
    } else {
      for (const { slot, item } of catalysts) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `wh-enchant-card${this.selectedCatalystSlot === slot ? ' selected' : ''}`;
        const iconUrl = this.atlas.getItemDataUrl(item.iconShape, item.primaryColor, item.accentColor);
        const rCol = RARITY_COLORS[item.rarity];
        card.innerHTML = `
          <img class="wh-pixel-icon" style="width:28px;height:28px" src="${iconUrl}" alt="" />
          <div class="wh-enchant-card-info">
            <div class="wh-enchant-card-title" style="color:${rCol}">${this.esc(item.name)}${
              item.count > 1 ? ` ×${item.count}` : ''
            }</div>
            <div class="wh-enchant-card-meta">${this.esc(item.category)}${
              item.tags.length > 0 ? ` · ${this.esc(item.tags.slice(0, 2).join(', '))}` : ''
            }</div>
          </div>
        `;
        card.addEventListener('click', () => {
          this.selectedCatalystSlot = slot;
          this.renderEnchantModal();
        });
        card.addEventListener('mouseenter', (ev) => this.showTooltip(item, ev.clientX, ev.clientY));
        card.addEventListener('mousemove', (ev) => this.positionTooltip(ev.clientX, ev.clientY));
        card.addEventListener('mouseleave', () => this.hideTooltip());
        this.enchantCatalystsEl.appendChild(card);
      }
    }

    // Step 3: Compatible Enchantments
    this.enchantOptionsEl.innerHTML = '';
    if (!selectedTool?.toolKind) {
      this.enchantOptionsEl.innerHTML = `<div class="wh-enchant-empty">Select a tool in Step 1 to view compatible enchantments.</div>`;
    } else {
      const compatible = Object.values(ENCHANTMENT_CONFIGS).filter((cfg) =>
        cfg.compatibleTools.includes(selectedTool.toolKind!)
      );
      for (const cfg of compatible) {
        const alreadyHas = selectedTool.enchantments?.includes(cfg.id) ?? false;
        const card = document.createElement('button');
        card.type = 'button';
        card.disabled = alreadyHas;
        card.className = `wh-enchant-card${this.selectedEnchantId === cfg.id ? ' selected' : ''}`;
        card.innerHTML = `
          <span class="wh-enchant-swatch" style="background:${cfg.auraColor};box-shadow:0 0 8px ${cfg.auraColor}"></span>
          <div class="wh-enchant-card-info">
            <div class="wh-enchant-card-title" style="color:${cfg.auraColor}">${this.esc(cfg.name)}${
              alreadyHas ? ' (Applied)' : ''
            }</div>
            <div class="wh-enchant-card-meta">${this.esc(cfg.description)}</div>
          </div>
        `;
        card.addEventListener('click', () => {
          if (alreadyHas) return;
          this.selectedEnchantId = cfg.id;
          this.renderEnchantModal();
        });
        this.enchantOptionsEl.appendChild(card);
      }
    }

    this.updateEnchantFooter();
  }

  private updateEnchantFooter(): void {
    const slots = this.lastInventory?.slots ?? [];
    const tool = this.selectedToolSlot !== null ? slots[this.selectedToolSlot] : null;
    const catalyst = this.selectedCatalystSlot !== null ? slots[this.selectedCatalystSlot] : null;
    const ench = this.selectedEnchantId !== null ? ENCHANTMENT_CONFIGS[this.selectedEnchantId] : null;

    this.enchantSubtitleEl.textContent = this.nearEnchantTable
      ? 'Ley energy resonates nearby — ready to infuse tools'
      : 'Previewing recipes · Stand near the Arcane Enchanting Table to infuse';

    const readySelection = Boolean(tool && catalyst && ench);
    const hasMana = this.currentMana >= ENCHANT_MANA_COST;

    this.enchantApplyBtn.disabled = !readySelection;
    this.enchantApplyBtn.classList.toggle('low-mana', !hasMana);
    this.enchantApplyBtn.textContent = `✨ Enchant (${ENCHANT_MANA_COST} Mana)`;

    if (!readySelection) {
      this.enchantSummaryEl.textContent = 'Select a tool, catalyst, and compatible enchantment.';
      return;
    }

    const warnings: string[] = [];
    if (!this.nearEnchantTable) warnings.push('Move closer to table');
    if (!hasMana) warnings.push(`Need ${ENCHANT_MANA_COST} Mana`);

    const suffix = warnings.length > 0 ? ` · ⚠ ${warnings.join(' · ')}` : ' · Ready ✨';
    this.enchantSummaryEl.textContent = `${tool!.name} + ${catalyst!.name} → ★ ${ench!.name}${suffix}`;
  }

  private renderCauldronModal(): void {
    const slots = this.lastInventory?.slots ?? [];
    const candidates: { slot: number; item: ProceduralItem }[] = [];

    for (let i = 0; i < slots.length; i++) {
      const item = slots[i];
      if (!item || item.category === 'tool') continue;
      candidates.push({ slot: i, item });
    }

    this.selectedAlchemySlots = this.selectedAlchemySlots.filter((idx) =>
      candidates.some((entry) => entry.slot === idx)
    );

    this.cauldronGridEl.innerHTML = '';
    if (candidates.length === 0) {
      this.cauldronGridEl.innerHTML = `<div class="wh-enchant-empty" style="grid-column:1/-1">Gather crops, fish, herbs, or reagents to brew in the cauldron.</div>`;
    } else {
      for (const { slot, item } of candidates) {
        const selected = this.selectedAlchemySlots.includes(slot);
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `wh-cauldron-item${selected ? ' selected' : ''}`;
        const iconUrl = this.atlas.getItemDataUrl(item.iconShape, item.primaryColor, item.accentColor);
        const rCol = RARITY_COLORS[item.rarity];
        card.innerHTML = `
          <img class="wh-pixel-icon" style="width:28px;height:28px" src="${iconUrl}" alt="" />
          <div class="wh-enchant-card-info">
            <div class="wh-enchant-card-title" style="color:${rCol}">${this.esc(item.name)}${
              item.count > 1 ? ` ×${item.count}` : ''
            }</div>
            <div class="wh-enchant-card-meta">${this.esc(item.tags.slice(0, 2).join(' · ') || item.category)}</div>
          </div>
          ${selected ? '<span style="font-size:12px;color:#ffad52;font-weight:800">✓</span>' : ''}
        `;
        card.addEventListener('click', () => {
          const existingIdx = this.selectedAlchemySlots.indexOf(slot);
          if (existingIdx !== -1) {
            this.selectedAlchemySlots.splice(existingIdx, 1);
          } else if (this.selectedAlchemySlots.length < MAX_ALCHEMY_INGREDIENTS) {
            this.selectedAlchemySlots.push(slot);
          }
          this.renderCauldronModal();
        });
        card.addEventListener('mouseenter', (ev) => this.showTooltip(item, ev.clientX, ev.clientY));
        card.addEventListener('mousemove', (ev) => this.positionTooltip(ev.clientX, ev.clientY));
        card.addEventListener('mouseleave', () => this.hideTooltip());
        this.cauldronGridEl.appendChild(card);
      }
    }

    // Live Preview Box
    const selectedItems = this.selectedAlchemySlots
      .map((s) => ({ slot: s, item: slots[s] }))
      .filter((x): x is { slot: number; item: ProceduralItem } => Boolean(x.item));

    if (selectedItems.length === 0) {
      this.cauldronPreviewEl.innerHTML = `
        <div class="wh-enchant-step-label" style="color:#ffad52">2. Live Brew Preview</div>
        <div class="wh-enchant-empty">Click ${MIN_ALCHEMY_INGREDIENTS}–${MAX_ALCHEMY_INGREDIENTS} ingredients on the left to preview combined tags, rarity, and value.</div>
      `;
    } else {
      const combinedTags = new Set<ModifierTag>();
      let maxRarityIdx = 0;
      let totalVal = 0;
      let isPotion = false;

      for (const { item } of selectedItems) {
        for (const t of item.tags) combinedTags.add(t);
        const rIdx = RARITY_ORDER.indexOf(item.rarity);
        if (rIdx > maxRarityIdx) maxRarityIdx = rIdx;
        totalVal += item.value;
        if (item.category === 'reagent' || item.category === 'relic' || item.category === 'potion' || item.category === 'fish') {
          isPotion = true;
        }
      }

      const bonusTier = selectedItems.length >= 3 && combinedTags.size >= 3 ? 1 : 0;
      const previewRarity = RARITY_ORDER[Math.min(RARITY_ORDER.length - 1, maxRarityIdx + bonusTier)];
      const previewCol = RARITY_COLORS[previewRarity];
      const estValue = Math.max(10, Math.round(totalVal * (1.35 + selectedItems.length * 0.15)));
      const outputKind = isPotion ? 'Alchemical Potion' : 'Hearth Meal';

      this.cauldronPreviewEl.innerHTML = `
        <div class="wh-enchant-step-label" style="color:#ffad52">2. Live Brew Preview (${selectedItems.length}/${MAX_ALCHEMY_INGREDIENTS})</div>
        <div class="wh-cauldron-slots" id="wh-cauldron-chips"></div>
        <div style="font-size:12.5px;font-weight:700;color:${previewCol}">
          ${outputKind} · ${previewRarity.toUpperCase()} · ~🪙 ${estValue}g
        </div>
        <div class="wh-tt-tags">
          ${[...combinedTags].map((t) => `<span class="wh-tag-pill">${this.esc(t)}</span>`).join('')}
        </div>
      `;

      const chipsEl = this.cauldronPreviewEl.querySelector('#wh-cauldron-chips')!;
      for (const { slot, item } of selectedItems) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'wh-cauldron-chip';
        chip.title = 'Click to remove ingredient';
        const iconUrl = this.atlas.getItemDataUrl(item.iconShape, item.primaryColor, item.accentColor);
        chip.innerHTML = `<img class="wh-pixel-icon" style="width:18px;height:18px" src="${iconUrl}" alt="" /><span>${this.esc(
          item.name
        )}</span><span style="opacity:0.65">✕</span>`;
        chip.addEventListener('click', () => {
          this.selectedAlchemySlots = this.selectedAlchemySlots.filter((idx) => idx !== slot);
          this.renderCauldronModal();
        });
        chipsEl.appendChild(chip);
      }
    }

    this.updateCauldronFooter();
  }

  private updateCauldronFooter(): void {
    const count = this.selectedAlchemySlots.length;
    const ready = count >= MIN_ALCHEMY_INGREDIENTS && count <= MAX_ALCHEMY_INGREDIENTS;

    this.cauldronSubtitleEl.textContent = this.nearCauldron
      ? 'Hearth embers are glowing — ready to brew!'
      : 'Previewing recipes · Stand near the Hearth Cauldron to brew';
    this.cauldronBrewBtn.disabled = !ready;

    if (!ready) {
      this.cauldronSummaryEl.textContent = `Pick ${MIN_ALCHEMY_INGREDIENTS}–${MAX_ALCHEMY_INGREDIENTS} ingredients (${count} selected).`;
    } else if (!this.nearCauldron) {
      this.cauldronSummaryEl.textContent = `${count} ingredients ready · ⚠ Move closer to Cauldron`;
    } else {
      this.cauldronSummaryEl.textContent = `${count} ingredients ready — click Brew / Cook!`;
    }
  }

  private renderWaystonesModal(): void {
    this.waystonesSubtitleEl.textContent = this.nearWaystone
      ? `Waystone resonating nearby · 🪙 ${Math.floor(this.gold)}g`
      : `Discover & warp across Wildhearth · 🪙 ${Math.floor(this.gold)}g`;

    this.waystonesListEl.innerHTML = '';
    for (const ws of this.waystones) {
      const b = BIOME_LABELS[ws.biome] ?? BIOME_LABELS.sunmeadow;
      const row = document.createElement('div');
      row.className = 'wh-waystone-row';
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;min-width:0">
          <span class="wh-biome-badge" style="color:${b.color}">${b.icon} ${this.esc(b.name)}</span>
          <div style="min-width:0">
            <div style="font-size:13px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${this.esc(
              ws.name
            )}</div>
            <div style="font-size:11px;color:var(--wh-muted)">
              (${Math.round(ws.x)}, ${Math.round(ws.z)})${ws.placedBy ? ` · Placed by ${this.esc(ws.placedBy)}` : ''}
            </div>
          </div>
        </div>
        <button class="wh-btn wh-btn-sm" type="button" ${ws.discovered ? '' : 'disabled'}>
          ${ws.discovered ? '✦ Warp' : 'Uncharted'}
        </button>
      `;
      const warpBtn = row.querySelector('button')!;
      warpBtn.addEventListener('click', () => this.actions.onTeleportWaystone(ws.id));
      this.waystonesListEl.appendChild(row);
    }

    const hasWaystoneKit = Boolean(
      this.lastInventory?.slots.some(
        (item) =>
          item &&
          (item.iconShape === 'waystone' ||
            item.baseType === 'waystone_kit' ||
            item.templateKey.includes('waystone'))
      )
    );
    const canPlace = hasWaystoneKit || this.gold >= WAYSTONE_PLACE_COST;
    this.waystonePlaceBtn.disabled = !canPlace;
    this.waystonesSummaryEl.textContent = hasWaystoneKit
      ? 'Portable Waystone Kit in satchel — place anywhere!'
      : canPlace
      ? `Costs ${WAYSTONE_PLACE_COST}g (you have ${Math.floor(this.gold)}g)`
      : `Need ${WAYSTONE_PLACE_COST}g or a Portable Waystone Kit`;
  }

  private renderMerchantModal(): void {
    this.merchantGoldEl.textContent = `🪙 ${Math.floor(this.gold)}g`;
    this.merchantSubtitleEl.textContent = this.nearMerchant
      ? `${MERCHANT_NAME} is right here — open for trade!`
      : `Previewing wares · Walk near ${MERCHANT_NAME} to trade`;

    this.merchantBuyListEl.innerHTML = '';
    for (const offer of MERCHANT_SHOP_ITEMS) {
      const vis = getOfferVisual(offer);
      const iconUrl = this.atlas.getItemDataUrl(vis.shape, vis.primary, vis.accent);
      const canAfford = this.gold >= offer.price;
      const row = document.createElement('div');
      row.className = 'wh-merchant-row';
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;min-width:0">
          <img class="wh-pixel-icon" style="width:28px;height:28px" src="${iconUrl}" alt="" />
          <div style="min-width:0">
            <div style="font-size:12px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${this.esc(
              offer.label
            )}</div>
            <div style="font-size:11px;color:var(--wh-gold)">🪙 ${offer.price}g</div>
          </div>
        </div>
        <button class="wh-btn wh-btn-sm" type="button" ${canAfford ? '' : 'disabled'}>Buy</button>
      `;
      row.querySelector('button')!.addEventListener('click', () => this.actions.onBuyMerchant(offer.id));
      this.merchantBuyListEl.appendChild(row);
    }

    this.merchantSellListEl.innerHTML = '';
    const slots = this.lastInventory?.slots ?? [];
    const sellable: { slot: number; item: ProceduralItem }[] = [];
    for (let i = 0; i < slots.length; i++) {
      const item = slots[i];
      if (!item || item.category === 'tool') continue;
      sellable.push({ slot: i, item });
    }

    if (sellable.length === 0) {
      this.merchantSellListEl.innerHTML = `<div class="wh-enchant-empty">No non-tool items in satchel to sell.</div>`;
    } else {
      for (const { slot, item } of sellable) {
        const iconUrl = this.atlas.getItemDataUrl(item.iconShape, item.primaryColor, item.accentColor);
        const rCol = RARITY_COLORS[item.rarity];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wh-merchant-row wh-merchant-sell-btn';
        btn.innerHTML = `
          <div style="display:flex;align-items:center;gap:8px;min-width:0">
            <img class="wh-pixel-icon" style="width:26px;height:26px" src="${iconUrl}" alt="" />
            <div style="min-width:0">
              <div style="font-size:12px;font-weight:700;color:${rCol};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${this.esc(
                item.name
              )}${item.count > 1 ? ` ×${item.count}` : ''}</div>
              <div style="font-size:10.5px;color:var(--wh-muted)">${this.esc(item.category)}</div>
            </div>
          </div>
          <span class="wh-gold-pill">+${item.value}g</span>
        `;
        btn.addEventListener('click', () => this.actions.onSellSlot(slot));
        btn.addEventListener('mouseenter', (ev) => this.showTooltip(item, ev.clientX, ev.clientY));
        btn.addEventListener('mousemove', (ev) => this.positionTooltip(ev.clientX, ev.clientY));
        btn.addEventListener('mouseleave', () => this.hideTooltip());
        this.merchantSellListEl.appendChild(btn);
      }
    }
  }

  updateFishingHud(snap: FishingSnapshot): void {
    if (snap.phase === 'idle') {
      if (this.lastFishingPhase !== 'idle') {
        this.fishingHudEl.innerHTML = '';
        this.lastFishingPhase = 'idle';
      }
      return;
    }

    if (snap.phase === 'charging') {
      const pct = Math.round(snap.charge * 100);
      this.fishingHudEl.innerHTML = `
        <div class="wh-panel wh-charge-box">
          <div style="font-size:12px;font-weight:700;color:var(--wh-gold)">Casting Power — Release to Cast</div>
          <div class="wh-bar-track"><div class="wh-bar-fill" style="width:${pct}%"></div></div>
        </div>
      `;
      this.lastFishingPhase = 'charging';
      return;
    }

    if (snap.phase === 'waiting') {
      if (this.lastFishingPhase !== 'waiting') {
        const b = BIOME_LABELS[snap.biome] ?? BIOME_LABELS.sunmeadow;
        this.fishingHudEl.innerHTML = `
          <div class="wh-panel" style="padding:7px 14px;font-size:12px;color:#c9f2ff">
            Waiting for a bite in ${this.esc(b.name)} (depth ${snap.waterDepth.toFixed(1)}m)…
          </div>
        `;
        this.lastFishingPhase = 'waiting';
      }
      return;
    }

    if (snap.phase === 'biting') {
      if (this.lastFishingPhase !== 'biting') {
        this.fishingHudEl.innerHTML = `
          <div class="wh-panel wh-bite-callout">! BITE ! Press Click or Space!</div>
        `;
        this.lastFishingPhase = 'biting';
      }
      return;
    }

    if (snap.phase === 'reeling') {
      const leftPct = Math.max(0, (snap.barPos - snap.barSize / 2) * 100);
      const widthPct = snap.barSize * 100;
      const fishPct = snap.fishPos * 100;
      const progPct = Math.round(snap.progress * 100);
      const tensPct = Math.round(snap.tension * 100);
      const rCol = snap.fishRarity ? RARITY_COLORS[snap.fishRarity] : '#fff';

      this.fishingHudEl.innerHTML = `
        <div class="wh-panel wh-reel-panel">
          <div class="wh-reel-header">
            <span style="color:${rCol}">Reeling (${snap.fishRarity ?? 'fish'})</span>
            <span style="color:var(--wh-muted)">Hold Click / Space to raise zone</span>
          </div>
          <div class="wh-reel-lane">
            <div class="wh-reel-zone" style="left:${leftPct.toFixed(1)}%;width:${widthPct.toFixed(1)}%"></div>
            <div class="wh-reel-fish" style="left:${fishPct.toFixed(1)}%"></div>
          </div>
          <div class="wh-reel-meters">
            <div>
              Catch: ${progPct}%
              <div class="wh-bar-track"><div class="wh-bar-fill" style="width:${progPct}%;background:#6ee7a8"></div></div>
            </div>
            <div>
              Line Tension: ${tensPct}%
              <div class="wh-bar-track"><div class="wh-bar-fill" style="width:${tensPct}%;background:#ff6e54"></div></div>
            </div>
          </div>
        </div>
      `;
      this.lastFishingPhase = 'reeling';
      return;
    }

    if (snap.phase === 'caught' && snap.lastCatch && this.lastFishingPhase !== 'caught') {
      const item = snap.lastCatch;
      const rCol = RARITY_COLORS[item.rarity];
      const iconUrl = this.atlas.getItemDataUrl(item.iconShape, item.primaryColor, item.accentColor);
      this.fishingHudEl.innerHTML = `
        <div class="wh-panel wh-catch-card">
          <img class="wh-pixel-icon" style="width:44px;height:44px" src="${iconUrl}" alt="" />
          <div>
            <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.8px;color:var(--wh-gold)">Caught!</div>
            <div style="font-size:15px;font-weight:700;color:${rCol}">${this.esc(item.name)}</div>
            <div style="font-size:11.5px;color:var(--wh-muted)">
              ${item.rarity.toUpperCase()}${item.weight ? ` · ${item.weight} lb` : ''} · ${item.value}g · ${item.tags.join(', ')}
            </div>
          </div>
        </div>
      `;
      this.lastFishingPhase = 'caught';
    }
  }

  private createSlotElement(
    item: ProceduralItem | null,
    index: number,
    isActive: boolean,
    showNumber: boolean
  ): HTMLDivElement {
    const div = document.createElement('div');
    const isEnchanted = Boolean(item?.enchantments && item.enchantments.length > 0);
    div.className = `wh-slot${isActive ? ' active' : ''}${isEnchanted ? ' enchanted' : ''}`;
    if (showNumber) {
      const k = document.createElement('span');
      k.className = 'wh-slot-key';
      k.textContent = String(index + 1);
      div.appendChild(k);
    }
    if (item) {
      div.style.borderColor = isActive ? '#f5c86b' : RARITY_COLORS[item.rarity];
      const img = document.createElement('img');
      img.className = 'wh-pixel-icon';
      img.src = this.atlas.getItemDataUrl(item.iconShape, item.primaryColor, item.accentColor);
      img.alt = item.name;
      div.appendChild(img);

      if (isEnchanted) {
        const badge = document.createElement('span');
        badge.className = 'wh-slot-enchant';
        badge.textContent = '✦';
        div.appendChild(badge);
      }

      if (item.toolKind === 'watering_can' || item.maxWaterCharges !== undefined) {
        const charges = document.createElement('span');
        charges.className = 'wh-slot-charges';
        const isInfinite = item.enchantments?.includes('infinite_water') ?? false;
        if (isInfinite) {
          charges.textContent = '∞';
        } else {
          const cur = item.waterCharges ?? 0;
          const max = item.maxWaterCharges ?? cur;
          charges.textContent = `${cur}/${max}`;
        }
        div.appendChild(charges);
      } else if (item.count > 1) {
        const cnt = document.createElement('span');
        cnt.className = 'wh-slot-count';
        cnt.textContent = String(item.count);
        div.appendChild(cnt);
      }

      div.addEventListener('mouseenter', (ev) => this.showTooltip(item, ev.clientX, ev.clientY));
      div.addEventListener('mousemove', (ev) => this.positionTooltip(ev.clientX, ev.clientY));
      div.addEventListener('mouseleave', () => this.hideTooltip());
    }
    return div;
  }

  private showTooltip(item: ProceduralItem, x: number, y: number): void {
    this.hoveredSpellId = null;
    const rCol = RARITY_COLORS[item.rarity];
    const hasWater = item.toolKind === 'watering_can' || item.maxWaterCharges !== undefined;
    const isInfiniteWater = item.enchantments?.includes('infinite_water') ?? false;
    const waterText = hasWater
      ? ` · Water ${
          isInfiniteWater ? '∞' : `${item.waterCharges ?? 0}/${item.maxWaterCharges ?? item.waterCharges ?? 0}`
        }`
      : '';

    const enchantsHtml =
      item.enchantments && item.enchantments.length > 0
        ? `<div class="wh-tt-enchants">
            <div class="wh-tt-enchants-title">✦ Active Enchantments</div>
            ${item.enchantments
              .map((eid) => {
                const cfg = ENCHANTMENT_CONFIGS[eid];
                const label = cfg?.name ?? eid;
                const col = cfg?.auraColor ?? '#ffd45a';
                const desc = cfg?.description ?? '';
                return `<div class="wh-tt-enchant-row">
                  <span class="wh-tt-enchant-pill" style="color:${col}">★ ${this.esc(label)}</span>
                  ${desc ? `<span class="wh-tt-enchant-desc">${this.esc(desc)}</span>` : ''}
                </div>`;
              })
              .join('')}
          </div>`
        : '';

    const originBiome = BIOME_LABELS[item.biomeOrigin] ?? BIOME_LABELS.sunmeadow;
    this.tooltipEl.innerHTML = `
      <div class="wh-tt-name" style="color:${rCol}">${this.esc(item.name)}</div>
      <div class="wh-tt-sub">${item.rarity} ${item.category} · ${this.esc(originBiome.name)} · ${item.value}g${
        item.weight ? ` · ${item.weight} lb` : ''
      }${waterText}</div>
      <div class="wh-tt-tags">
        ${item.tags.map((t) => `<span class="wh-tag-pill">${this.esc(t)}</span>`).join('')}
      </div>
      ${enchantsHtml}
      <div class="wh-tt-desc">${this.esc(item.description)}</div>
      <div class="wh-tt-tag-notes">
        ${item.tags
          .map((t) => `<div><strong>${this.esc(t)}:</strong> ${this.esc(TAG_DESCRIPTIONS[t])}</div>`)
          .join('')}
      </div>
    `;
    this.tooltipEl.classList.add('visible');
    this.positionTooltip(x, y);
  }

  private showSpellTooltip(spell: SpellStateSnapshot, x: number, y: number): void {
    this.hoveredSpellId = spell.id;
    this.renderSpellTooltipContent(spell);
    this.tooltipEl.classList.add('visible');
    this.positionTooltip(x, y);
  }

  private renderSpellTooltipContent(spell: SpellStateSnapshot): void {
    const status =
      spell.cooldownRemaining > 0.05
        ? `Cooldown: ${spell.cooldownRemaining.toFixed(1)}s / ${spell.cooldownTotal.toFixed(1)}s`
        : spell.active
        ? 'Active'
        : 'Ready';

    this.tooltipEl.innerHTML = `
      <div class="wh-tt-name" style="color:${spell.color}">${this.esc(spell.name)}</div>
      <div class="wh-tt-sub">Hotkey [${this.esc(spell.hotkey)}] · ${spell.manaCost} Mana · ${status}</div>
      <div class="wh-tt-desc">${this.esc(spell.description)}</div>
    `;
  }

  private positionTooltip(x: number, y: number): void {
    const rect = this.tooltipEl.getBoundingClientRect();
    const left = Math.min(window.innerWidth - rect.width - 14, x + 14);
    const top = Math.max(12, y - rect.height - 14);
    this.tooltipEl.style.left = `${Math.max(12, left)}px`;
    this.tooltipEl.style.top = `${top}px`;
  }

  private hideTooltip(): void {
    this.tooltipEl.classList.remove('visible');
  }

  private esc(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
}
