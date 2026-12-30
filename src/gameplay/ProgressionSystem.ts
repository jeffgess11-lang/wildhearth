import phase2Config from '../../data/phase2-config.json';
import phase4Config from '../../data/phase4-config.json';
import type { EventBus } from '../core/events';
import type {
  BiomeId,
  PlayerState,
  ProgressionSnapshot,
  QuestSnapshot,
  SkillId,
} from '../core/types';

const STORAGE_KEY = 'wildhearth_progression_v1';
const GOLDEN_TOUCH_MULTIPLIER = 2;

export type QuestGoalType =
  | 'cast_spell'
  | 'plant_crop'
  | 'defeat_boss'
  | 'build_structure'
  | 'biome_freeze';

interface ProgressionConfig {
  baseXpToLevel: number;
  xpScalePerLevel: number;
  manaPerLevel: number;
  startingAp: number;
  apPerLevel: number;
  xpRewards: {
    harvest: number;
    fish: number;
    codex: number;
    enchant: number;
    alchemy: number;
    build: number;
  };
}

interface SkillDef {
  id: SkillId;
  branch: string;
  tier: number;
  requires?: SkillId;
  name: string;
  costAp: number;
  icon: string;
  color: string;
  isUltimate?: boolean;
  description: string;
}

interface QuestDef {
  id: string;
  title: string;
  description: string;
  goalType: QuestGoalType;
  targetId?: string;
  targetCount: number;
  xpReward: number;
  goldReward: number;
  apReward: number;
}

interface BossDef {
  id: string;
  biome: BiomeId;
}

interface SavedProgressionState {
  level: number;
  xp: number;
  ap: number;
  unlockedSkills: SkillId[];
  questProgress: Record<string, number>;
  claimedQuests: string[];
}

/**
 * Phase 4 Progression, Skill Tree & Quest System:
 * - Leveling & Arcane Points (AP) persistence via localStorage
 * - 4-branch Skill Tree (Cryomancy, Pyromancy, Geomancy, Verdancy) with prerequisites & Ultimates
 * - Regional Boss & Homestead Quests with XP, Gold, and AP rewards
 */
export class ProgressionSystem {
  private readonly events: EventBus;
  private readonly progConfig: ProgressionConfig;
  private readonly skillDefs: readonly SkillDef[];
  private readonly skillById = new Map<SkillId, SkillDef>();
  private readonly questDefs: readonly QuestDef[];
  private readonly questById = new Map<string, QuestDef>();
  private readonly bossBiomeById = new Map<string, BiomeId>();
  private readonly baseMaxMana: number;

  private level = 1;
  private xp = 0;
  private ap: number;
  private readonly unlockedSkills = new Set<SkillId>();
  private readonly questProgress = new Map<string, number>();
  private readonly claimedQuests = new Set<string>();

  constructor(events: EventBus) {
    this.events = events;
    this.progConfig = phase4Config.progression as unknown as ProgressionConfig;
    this.skillDefs = phase4Config.skills as unknown as SkillDef[];
    this.questDefs = phase4Config.quests as unknown as QuestDef[];
    this.baseMaxMana = phase2Config.mana.maxMana;
    this.ap = this.progConfig.startingAp;

    for (const skill of this.skillDefs) {
      this.skillById.set(skill.id, skill);
    }
    for (const quest of this.questDefs) {
      this.questById.set(quest.id, quest);
    }
    const bosses = phase4Config.bosses as unknown as BossDef[];
    for (const boss of bosses) {
      this.bossBiomeById.set(boss.id, boss.biome);
    }

    this.load();
  }

  get xpRewards(): Readonly<ProgressionConfig['xpRewards']> {
    return this.progConfig.xpRewards;
  }

  hasSkill(id: SkillId): boolean {
    return this.unlockedSkills.has(id);
  }

  grantXp(amount: number, player: PlayerState): void {
    if (!Number.isFinite(amount) || amount <= 0) return;

    const multiplier = this.hasSkill('golden_touch') ? GOLDEN_TOUCH_MULTIPLIER : 1;
    const gained = Math.round(amount * multiplier);
    if (gained <= 0) return;

    this.xp += gained;
    let leveledUp = false;

    while (this.xp >= this.xpToNextForLevel(this.level)) {
      this.xp -= this.xpToNextForLevel(this.level);
      this.level += 1;
      this.ap += this.progConfig.apPerLevel;
      player.maxMana += this.progConfig.manaPerLevel;
      player.mana = player.maxMana;
      leveledUp = true;
    }

    this.applyPlayerFields(player);
    this.save();

    if (leveledUp) {
      this.events.emit('progression:levelUp', {
        level: this.level,
        ap: this.ap,
        maxMana: player.maxMana,
      });
    }
  }

  unlockSkill(id: SkillId, player: PlayerState): { success: boolean; message: string } {
    const def = this.skillById.get(id);
    if (!def) {
      return { success: false, message: 'Unknown skill.' };
    }

    if (this.unlockedSkills.has(id)) {
      return { success: false, message: `${def.name} is already unlocked.` };
    }

    if (def.requires && !this.unlockedSkills.has(def.requires)) {
      const reqName = this.skillById.get(def.requires)?.name ?? def.requires;
      return { success: false, message: `Requires ${reqName} first.` };
    }

    if (this.ap < def.costAp) {
      return {
        success: false,
        message: `Need ${def.costAp} AP to unlock ${def.name} (have ${this.ap}).`,
      };
    }

    this.ap -= def.costAp;
    this.unlockedSkills.add(id);
    player.ap = this.ap;
    this.save();

    this.events.emit('progression:skillUnlocked', {
      skillId: id,
      name: def.name,
      color: def.color,
    });

    return { success: true, message: `Unlocked ${def.name}!` };
  }

  recordGoal(goalType: QuestGoalType, targetId?: string, amount = 1): void {
    if (!Number.isFinite(amount) || amount <= 0) return;

    let changed = false;
    for (const quest of this.questDefs) {
      if (quest.goalType !== goalType) continue;
      if (quest.targetId !== undefined && quest.targetId !== targetId) continue;
      if (this.claimedQuests.has(quest.id)) continue;

      const prev = this.questProgress.get(quest.id) ?? 0;
      if (prev >= quest.targetCount) continue;

      const next = Math.min(quest.targetCount, prev + amount);
      if (next !== prev) {
        this.questProgress.set(quest.id, next);
        changed = true;
      }

      if (prev < quest.targetCount && next >= quest.targetCount) {
        this.events.emit('progression:questCompleted', {
          questId: quest.id,
          title: quest.title,
        });
      }
    }

    if (changed) {
      this.save();
    }
  }

  claimQuest(questId: string, player: PlayerState): boolean {
    const quest = this.questById.get(questId);
    if (!quest) return false;
    if (this.claimedQuests.has(questId)) return false;

    const progress = this.questProgress.get(questId) ?? 0;
    if (progress < quest.targetCount) return false;

    this.claimedQuests.add(questId);
    this.ap += quest.apReward;

    const multiplier = this.hasSkill('golden_touch') ? GOLDEN_TOUCH_MULTIPLIER : 1;
    const goldAwarded = Math.round(quest.goldReward * multiplier);
    const xpAwarded = Math.round(quest.xpReward * multiplier);

    player.gold += goldAwarded;
    player.ap = this.ap;

    if (quest.xpReward > 0) {
      this.grantXp(quest.xpReward, player);
    } else {
      this.applyPlayerFields(player);
      this.save();
    }

    this.events.emit('progression:questClaimed', {
      questId: quest.id,
      title: quest.title,
      xp: xpAwarded,
      gold: goldAwarded,
      ap: quest.apReward,
    });

    return true;
  }

  syncPlayer(player: PlayerState): void {
    player.maxMana = this.baseMaxMana + (this.level - 1) * this.progConfig.manaPerLevel;
    if (player.mana > player.maxMana) {
      player.mana = player.maxMana;
    }
    this.applyPlayerFields(player);
  }

  getSnapshot(biomeFreezeRemaining: number): ProgressionSnapshot {
    const quests: QuestSnapshot[] = this.questDefs.map((q) => {
      const progress = Math.min(q.targetCount, this.questProgress.get(q.id) ?? 0);
      const completed = progress >= q.targetCount;
      const claimed = this.claimedQuests.has(q.id);
      const targetBossBiome =
        q.goalType === 'defeat_boss' && q.targetId
          ? this.bossBiomeById.get(q.targetId)
          : undefined;

      return {
        id: q.id,
        title: q.title,
        description: q.description,
        progress,
        targetCount: q.targetCount,
        completed,
        claimed,
        xpReward: q.xpReward,
        goldReward: q.goldReward,
        apReward: q.apReward,
        ...(targetBossBiome !== undefined ? { targetBossBiome } : {}),
      };
    });

    return {
      level: this.level,
      xp: this.xp,
      xpToNext: this.xpToNextForLevel(this.level),
      ap: this.ap,
      unlockedSkills: [...this.unlockedSkills],
      quests,
      biomeFreezeRemaining: Math.max(0, biomeFreezeRemaining),
    };
  }

  private xpToNextForLevel(level: number): number {
    return Math.round(
      this.progConfig.baseXpToLevel *
        Math.pow(this.progConfig.xpScalePerLevel, Math.max(0, level - 1))
    );
  }

  private applyPlayerFields(player: PlayerState): void {
    player.level = this.level;
    player.xp = this.xp;
    player.xpToNext = this.xpToNextForLevel(this.level);
    player.ap = this.ap;
  }

  private save(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const payload: SavedProgressionState = {
        level: this.level,
        xp: this.xp,
        ap: this.ap,
        unlockedSkills: [...this.unlockedSkills],
        questProgress: Object.fromEntries(this.questProgress.entries()),
        claimedQuests: [...this.claimedQuests],
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or private browsing failures
    }
  }

  private load(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<SavedProgressionState>;
      if (!parsed || typeof parsed !== 'object') return;

      if (typeof parsed.level === 'number' && Number.isFinite(parsed.level) && parsed.level >= 1) {
        this.level = Math.floor(parsed.level);
      }
      if (typeof parsed.xp === 'number' && Number.isFinite(parsed.xp) && parsed.xp >= 0) {
        this.xp = Math.floor(parsed.xp);
      }
      if (typeof parsed.ap === 'number' && Number.isFinite(parsed.ap) && parsed.ap >= 0) {
        this.ap = Math.floor(parsed.ap);
      }
      if (Array.isArray(parsed.unlockedSkills)) {
        for (const id of parsed.unlockedSkills) {
          if (typeof id === 'string' && this.skillById.has(id as SkillId)) {
            this.unlockedSkills.add(id as SkillId);
          }
        }
      }
      if (parsed.questProgress && typeof parsed.questProgress === 'object') {
        for (const [qId, count] of Object.entries(parsed.questProgress)) {
          if (
            this.questById.has(qId) &&
            typeof count === 'number' &&
            Number.isFinite(count) &&
            count >= 0
          ) {
            this.questProgress.set(qId, Math.floor(count));
          }
        }
      }
      if (Array.isArray(parsed.claimedQuests)) {
        for (const qId of parsed.claimedQuests) {
          if (typeof qId === 'string' && this.questById.has(qId)) {
            this.claimedQuests.add(qId);
          }
        }
      }
    } catch {
      // Start fresh on malformed storage
    }
  }
}
