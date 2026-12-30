import * as THREE from 'three';
import phase3Config from '../data/phase3-config.json';
import { SoundEngine } from './audio/SoundEngine';
import { EventBus } from './core/events';
import {
  BIOME_LABELS,
  RARITY_COLORS,
  type BiomeId,
  type BuildingKind,
  type ChunkData,
  type EnchantmentId,
  type SkillId,
  type SpellId,
  type UltimateId,
} from './core/types';
import { AlchemySystem } from './gameplay/AlchemySystem';
import { BossSystem } from './gameplay/BossSystem';
import { CityBuilderSystem } from './gameplay/CityBuilderSystem';
import { EnchantingSystem } from './gameplay/EnchantingSystem';
import { FarmingSystem } from './gameplay/FarmingSystem';
import { FishingSystem } from './gameplay/FishingSystem';
import { MagicSystem, type MagicWorldHooks } from './gameplay/MagicSystem';
import { PlayerController } from './gameplay/PlayerController';
import { ProgressionSystem } from './gameplay/ProgressionSystem';
import { WorldItemManager } from './gameplay/WorldItems';
import { WorldLifeSystem } from './gameplay/WorldLifeSystem';
import { LivingCodex } from './items/Codex';
import { Inventory } from './items/Inventory';
import { ItemGenerator } from './items/ItemGenerator';
import { MultiplayerClient } from './net/MultiplayerClient';
import { ChunkMeshBuilder, type BuiltChunkVisual } from './render/ChunkMeshBuilder';
import { HD2DRenderer } from './render/HD2DRenderer';
import { ParticleSystem } from './render/ParticleSystem';
import { PixelArtAtlas } from './render/PixelArtAtlas';
import { SkyAndLighting } from './render/SkyAndLighting';
import { WaterShaderController } from './render/WaterShader';
import { HudUI } from './ui/HudUI';
import { ChunkManager } from './world/ChunkManager';
import { WorldGenerator } from './world/WorldGenerator';

/**
 * Wildhearth — Full Sandbox Orchestrator (Phases 1–4)
 * Coordinates 6-Biome HD-2D World, Fishing, Farming, Magic & 4 God-Tier Ultimates,
 * 6 Regional Biome Bosses, Quests & Ascension Skill Tree, City Builder,
 * Enchanting, Cauldron Alchemy, Waystones, Wandering Merchant, and WebSocket Co-op.
 */
class WildhearthGame {
  private readonly events = new EventBus();
  private readonly sound = new SoundEngine();
  private readonly itemGen = new ItemGenerator(88421);
  private readonly inventory: Inventory;
  private readonly codex = new LivingCodex();

  private readonly hd2d: HD2DRenderer;
  private readonly atlas: PixelArtAtlas;
  private readonly water: WaterShaderController;
  private readonly sky: SkyAndLighting;
  private readonly particles: ParticleSystem;
  private readonly chunkBuilder: ChunkMeshBuilder;
  private readonly chunks: ChunkManager;
  private readonly builtChunks = new Map<string, BuiltChunkVisual>();

  private readonly net: MultiplayerClient;
  private readonly player: PlayerController;
  private readonly worldItems: WorldItemManager;
  private readonly fishing: FishingSystem;
  private readonly farming: FarmingSystem;
  private readonly magic: MagicSystem;
  private readonly enchanting: EnchantingSystem;
  private readonly alchemy: AlchemySystem;
  private readonly worldLife: WorldLifeSystem;
  private readonly progression: ProgressionSystem;
  private readonly bosses: BossSystem;
  private readonly cityBuilder: CityBuilderSystem;
  private readonly magicHooks: MagicWorldHooks;
  private readonly enchantTableLight: THREE.PointLight;
  private readonly cauldronLight: THREE.PointLight;
  private readonly hud: HudUI;

  private readonly clock = new THREE.Clock();
  private elapsed = 0;
  private isActionHeld = false;
  private fpsSmooth = 60;
  private campfireAnimTimer = 0;
  private campfireFrameIdx = 0;
  private musicNoteCursor = 0;
  private selectedSpellId: SpellId = 'fireball';
  private activeBuildKind: BuildingKind | null = null;
  private biomeFreezeRemaining = 0;
  private lastPointerWorld = new THREE.Vector3(5, 0, 5);
  private pointerAimValid = false;
  private applyingRemoteFarmDelta = false;

  constructor(canvas: HTMLCanvasElement) {
    console.info('[Wildhearth] Initializing Ascension Sandbox (Bosses, Quests, Powers, City Builder, Co-op)...');

    this.inventory = new Inventory(this.itemGen.createStarterTools());

    // Rendering Pipeline (Stage 1 -> Stage 5)
    this.hd2d = new HD2DRenderer(canvas);
    this.atlas = new PixelArtAtlas();
    this.water = new WaterShaderController();
    this.sky = new SkyAndLighting(this.hd2d.scene, this.hd2d.renderer);
    this.particles = new ParticleSystem(this.hd2d.scene);
    this.chunkBuilder = new ChunkMeshBuilder(this.atlas, this.water);

    // World Streaming & Procedural Items
    const worldGen = new WorldGenerator(42077);
    this.worldItems = new WorldItemManager(
      this.hd2d.scene,
      this.atlas,
      this.itemGen,
      this.events,
      this.particles
    );

    this.chunks = new ChunkManager(worldGen, 2, {
      onChunkLoaded: (chunk) => this.handleChunkLoaded(chunk),
      onChunkUnloaded: (key) => this.handleChunkUnloaded(key),
    });

    // Real-Time WebSocket Multiplayer Client
    this.net = new MultiplayerClient(this.hd2d.scene, this.atlas, this.events, this.particles, {
      onFarmDelta: (action, wx, wz, cropId) => {
        this.applyingRemoteFarmDelta = true;
        try {
          if (action === 'till') this.farming.till(wx, wz, this.chunks);
          else if (action === 'water') this.farming.water(wx, wz, this.elapsed, 0);
          else if (action === 'plant' && cropId) this.farming.plant(wx, wz, cropId);
        } finally {
          this.applyingRemoteFarmDelta = false;
        }
      },
      onCodexEntry: (entry) => {
        const added = this.codex.mergeRemoteEntry(entry);
        if (added) {
          this.hud.showToast(
            `★ Shared Codex: ${entry.name}`,
            `First discovered by ${entry.discoveredBy} in ${BIOME_LABELS[entry.biome]?.name ?? entry.biome}`,
            RARITY_COLORS[entry.rarity]
          );
        }
      },
      onWaystonePlaced: (ws) => {
        this.worldLife.addWaystone(ws);
        this.hud.showToast(`✦ Waystone Placed: ${ws.name}`, `Placed by ${ws.placedBy ?? 'a friend'}`, '#62ebd6');
      },
    });

    // Gameplay Systems (Phases 1–4 Studio Modules)
    this.player = new PlayerController(this.hd2d.scene, this.atlas, this.events, this.net.playerName);
    this.fishing = new FishingSystem(
      this.hd2d.scene,
      this.events,
      this.water,
      this.particles,
      this.itemGen
    );
    this.farming = new FarmingSystem(
      this.hd2d.scene,
      this.events,
      this.particles,
      this.itemGen,
      (cropId, stage) => this.atlas.getCropTexture(cropId, stage),
      (watered) => this.atlas.getSoilTexture(watered)
    );
    this.magic = new MagicSystem(this.hd2d.scene, this.events, this.particles, this.water);
    this.enchanting = new EnchantingSystem(this.events);
    this.alchemy = new AlchemySystem(this.events);
    this.worldLife = new WorldLifeSystem(
      this.hd2d.scene,
      this.atlas,
      this.events,
      this.particles,
      this.itemGen
    );
    this.progression = new ProgressionSystem(this.events);
    this.progression.syncPlayer(this.player.state);
    this.bosses = new BossSystem(
      this.hd2d.scene,
      this.atlas,
      this.events,
      this.particles,
      this.itemGen,
      this.worldItems
    );
    this.cityBuilder = new CityBuilderSystem(
      this.hd2d.scene,
      this.atlas,
      this.events,
      this.particles
    );

    // Allow walking across Frost Nova / Biome Freeze ice AND player-built Stone Bridges!
    this.chunks.setWalkableOverride(
      (wx, wz) => this.magic.isFrozenWater(wx, wz) || this.cityBuilder.isWalkableBridge(wx, wz)
    );

    this.magicHooks = {
      waterArea: (cx, cz, radiusTiles, elapsed) => this.farming.waterArea(cx, cz, radiusTiles, elapsed),
      advanceCrops: (cx, cz, radiusTiles, stages, elapsed) =>
        this.farming.advanceNearbyCrops(cx, cz, radiusTiles, stages, elapsed),
      cookNearbyItems: (x, z, radius) => this.worldItems.cookItemsNear(x, z, radius),
      damageBossesNear: (x, z, radius, dmg, chill) =>
        this.bosses.damageBossesNear(x, z, radius, dmg, chill),
      hasSkill: (id) => this.progression.hasSkill(id),
      isWalkableTile: (wx, wz) => this.chunks.isWalkable(wx, wz),
      getElevationAt: (wx, wz) => this.chunks.getElevationAt(wx, wz),
      getWaterDepthAt: (wx, wz) => this.chunks.getWaterDepthAt(wx, wz),
      addShake: (amount) => this.hd2d.addShake(amount),
      triggerPlayerBounce: (strength) => this.player.triggerBounce(strength),
    };

    // Glowing point lights above Enchanting Altar & Hearth Cauldron
    const tablePos = this.enchanting.getTablePosition();
    this.enchantTableLight = new THREE.PointLight('#a778ff', 2.2, 9, 1.6);
    this.enchantTableLight.position.set(tablePos.x, 1.85, tablePos.z);
    this.hd2d.scene.add(this.enchantTableLight);

    const cauldPos = this.alchemy.getCauldronPosition();
    this.cauldronLight = new THREE.PointLight('#52f2a8', 1.8, 8, 1.6);
    this.cauldronLight.position.set(cauldPos.x, 1.35, cauldPos.z);
    this.hd2d.scene.add(this.cauldronLight);

    // HUD
    this.hud = new HudUI(this.atlas, {
      onAdvanceTime: () => this.advanceTime(),
      onCycleWeather: () => this.cycleWeather(),
      onToggleMute: () => this.sound.toggleMute(),
      onSelectHotbar: (idx) => {
        this.activeBuildKind = null;
        this.inventory.setActiveSlot(idx);
        this.player.state.activeSlot = idx;
      },
      onSwapSlots: (a, b) => this.inventory.swapSlots(a, b),
      onTossActive: () => this.tossActiveItem(),
      onCastSpell: (spellId) => this.castSpell(spellId),
      onApplyEnchantment: (toolSlot, catalystSlot, enchantmentId) =>
        this.applyEnchantment(toolSlot, catalystSlot, enchantmentId),
      onCopyInvite: () => this.copyInviteLink(),
      onJoinRoom: (roomCode) => this.joinMultiplayerRoom(roomCode),
      onRenamePlayer: (name) => this.renamePlayer(name),
      onCraftAlchemy: (slots) => this.craftAlchemy(slots),
      onConsumeSlot: (slot) => this.consumeItem(slot),
      onTeleportWaystone: (id) => this.teleportToWaystone(id),
      onPlaceWaystone: () => this.placeWaystoneHere(),
      onBuyMerchant: (offerId) => this.buyFromMerchant(offerId),
      onSellSlot: (slot) => this.sellToMerchant(slot),
      onPlayMusicNote: () => this.playCozyMusicNote(),
      onClaimQuest: (questId) => this.progression.claimQuest(questId, this.player.state),
      onWarpToBoss: (biome) => this.warpToBiomeBoss(biome),
      onUnlockSkill: (skillId) => this.unlockSkill(skillId),
      onCastUltimate: (ultimateId) => this.castUltimate(ultimateId),
      onSelectBuildKind: (kind) => {
        this.activeBuildKind = kind;
        if (kind) this.hud.setModal('none');
      },
      onConjureCity: () => this.castUltimate('city_genesis'),
      onVirtualMove: (x, z) => this.player.setVirtualStick(x, z),
      onVirtualAction: (down) => {
        this.sound.unlock();
        if (down) this.handlePrimaryActionDown(false);
        else this.handlePrimaryActionUp();
      },
    });

    // Load initial chunks around spawn
    this.chunks.updateAround(this.player.state.x, this.player.state.z);
    this.player.state.y = this.chunks.getElevationAt(this.player.state.x, this.player.state.z);

    this.bindEvents();
    this.bindInput(canvas);

    this.hud.showToast(
      'Welcome to Wildhearth',
      'Open ☰ Menu for Quests & Bosses (L), Powers (Y), and City Building (8)!',
      '#f5c86b'
    );

    this.hd2d.renderer.setAnimationLoop(() => this.frame());
    console.info('[Wildhearth] Ready — 60 FPS Ascension sandbox active.');
  }

  private handleChunkLoaded(chunk: ChunkData): void {
    const built = this.chunkBuilder.build(chunk, (wx, wz) => this.chunks.getTileAt(wx, wz));
    this.hd2d.scene.add(built.group);
    this.builtChunks.set(chunk.key, built);
    this.worldItems.populateChunk(chunk);
  }

  private handleChunkUnloaded(key: string): void {
    const built = this.builtChunks.get(key);
    if (!built) return;
    this.hd2d.scene.remove(built.group);
    built.dispose();
    this.builtChunks.delete(key);
  }

  private bindEvents(): void {
    this.events.on('player:step', ({ x, z, surface }) => {
      this.sound.playStep(surface);
      if (surface === 'water') {
        this.water.addRipple(x, z, 0.55);
        this.particles.spawnBurst(x, 0.06, z, 4, '#ccf4ff', 1.4, 1.5, 9.0, 1.0);
      } else if (surface === 'grass') {
        this.particles.spawnBurst(x, this.player.state.y + 0.08, z, 3, '#a8db72', 1.1, 1.2, 8.0, 0.95);
      } else if (surface === 'sand') {
        this.particles.spawnBurst(x, this.player.state.y + 0.08, z, 3, '#e8cf96', 1.1, 1.1, 8.0, 0.95);
      }
    });

    this.events.on('item:pickedUp', ({ item, isNewCodex }) => {
      this.sound.playPickup(item.rarity);
      this.player.triggerBounce(0.2);
      if (item.templateKey === 'ley_shard' || item.templateKey === 'astral_prism') {
        this.player.state.mana = Math.min(this.player.state.maxMana, this.player.state.mana + 20);
      }
      if (isNewCodex) {
        this.progression.grantXp(this.progression.xpRewards.codex, this.player.state);
      }
      this.hud.showToast(
        `${isNewCodex ? '★ New Codex: ' : 'Picked up '}${item.name}`,
        `${item.rarity.toUpperCase()} · ${item.tags.join(', ')}`,
        RARITY_COLORS[item.rarity]
      );
    });

    this.events.on('item:cooked', ({ item }) => {
      this.sound.playHarvest();
      this.hud.showToast(`🔥 Hearth-Cooked ${item.name}!`, `Doubled value (${item.value}g) · Pick it up!`, '#ff9c42');
    });

    this.events.on('alchemy:crafted', ({ item }) => {
      this.sound.playAlchemy();
      this.player.triggerBounce(0.28);
      this.progression.grantXp(this.progression.xpRewards.alchemy, this.player.state);
      const cp = this.alchemy.getCauldronPosition();
      this.particles.spawnBurst(cp.x, this.player.state.y + 1.0, cp.z, 26, item.accentColor, 3.0, 3.8, 6.0, 1.8);
      this.hud.showToast(`🍲 Brewed ${item.name}!`, item.buffSummary ?? `${item.tags.join(', ')}`, RARITY_COLORS[item.rarity]);
    });

    this.events.on('alchemy:consumed', ({ item, manaRestored, buffText }) => {
      this.sound.playPickup(item.rarity);
      this.player.triggerBounce(0.24);
      this.particles.spawnBurst(this.player.state.x, this.player.state.y + 1.0, this.player.state.z, 20, '#6ee7a8', 2.4, 3.2, 5.5, 1.7);
      this.hud.showToast(`✨ Enjoyed ${item.name}!`, `+${manaRestored} Mana · ${buffText}`, '#6ee7a8');
    });

    this.events.on('merchant:trade', ({ kind, label, goldDelta }) => {
      this.sound.playCoin();
      this.hud.showToast(
        kind === 'buy' ? `Purchased ${label}` : `Sold ${label}`,
        goldDelta >= 0 ? `+${goldDelta}g earned` : `${goldDelta}g spent`,
        '#f5c86b'
      );
    });

    this.events.on('waystone:teleported', ({ waystone }) => {
      this.sound.playTeleport();
      this.hd2d.addShake(0.12);
      this.player.triggerBounce(0.28);
      const b = BIOME_LABELS[waystone.biome];
      this.hud.showToast(`✦ Warped to ${waystone.name}`, `${b.icon} ${b.name}`, b.color);
    });

    this.events.on('waystone:placed', ({ waystone }) => {
      this.sound.playEnchant();
      this.hud.showToast(`✦ Anchored ${waystone.name}`, 'Available to everyone in your room via Warp (P)!', '#62ebd6');
    });

    // Phase 4: Bosses, Quests, Leveling & City Building Events
    this.events.on('boss:damaged', ({ damage }) => {
      this.sound.playHarvest();
      this.hd2d.addShake(0.1);
      if (damage >= 70) {
        this.hud.showToast(`💥 Critical Arcane Hit (-${damage} HP)!`, undefined, '#ffbe55');
      }
    });

    this.events.on('boss:defeated', ({ bossId, name, xp, gold, ap }) => {
      this.sound.playBossDefeat();
      this.hd2d.addShake(0.32);
      this.player.triggerBounce(0.35);
      const goldMult = this.progression.hasSkill('golden_touch') ? 2 : 1;
      this.player.state.gold += gold * goldMult;
      this.player.state.ap += ap;
      this.progression.recordGoal('defeat_boss', bossId, 1);
      this.progression.grantXp(xp, this.player.state);
      this.hud.showToast(
        `⚔ Defeated ${name}!`,
        `+${xp} XP · +${gold * goldMult}g · +${ap} AP · Mythic Loot Dropped!`,
        '#ffbe55'
      );
    });

    this.events.on('boss:playerHit', ({ bossName, manaDrain }) => {
      this.sound.playEscape();
      this.hd2d.addShake(0.2);
      this.player.state.mana = Math.max(0, this.player.state.mana - manaDrain);
      this.hud.showToast(`${bossName} struck you!`, `-${manaDrain} Mana — dodge with Blink Step (X)!`, '#ff7a6b');
    });

    this.events.on('progression:levelUp', ({ level, ap, maxMana }) => {
      this.sound.playLevelUp();
      this.particles.spawnBurst(this.player.state.x, this.player.state.y + 1.1, this.player.state.z, 34, '#ffe270', 3.8, 4.4, 5.5, 2.0);
      this.hud.showToast(
        `★ LEVEL UP — Level ${level}!`,
        `+1 Ascension Point (${ap} AP ready) · Max Mana ${maxMana} · Press Y to upgrade!`,
        '#ffe270'
      );
    });

    this.events.on('progression:skillUnlocked', ({ name, color }) => {
      this.sound.playEnchant();
      this.particles.spawnBurst(this.player.state.x, this.player.state.y + 1.1, this.player.state.z, 28, color, 3.4, 4.0, 5.5, 1.9);
      this.hud.showToast(`⚡ Power Unlocked: ${name}!`, undefined, color);
    });

    this.events.on('progression:questCompleted', ({ title }) => {
      this.sound.playPickup('epic');
      this.hud.showToast(`⚔ Quest Complete: ${title}`, 'Open Quests (L) to claim XP, Gold & AP!', '#6ee7a8');
    });

    this.events.on('progression:questClaimed', ({ title, xp, gold, ap }) => {
      this.sound.playLevelUp();
      this.hud.showToast(`★ Claimed: ${title}`, `+${xp} XP · +${gold}g · +${ap} AP`, '#ffe270');
    });

    this.events.on('city:built', ({ kind, isCityGenesis }) => {
      if (isCityGenesis) {
        this.sound.playUltimate();
        this.progression.recordGoal('build_structure', undefined, 3);
        this.progression.grantXp(120, this.player.state);
        this.hud.showToast('🏰 CITY GENESIS COMPLETE!', 'An entire illuminated town rose from nothing!', '#ffe270');
      } else {
        this.sound.playBuild();
        this.progression.recordGoal('build_structure', kind, 1);
        const xpGain = this.progression.hasSkill('district_conjurer') ? 25 : this.progression.xpRewards.build;
        this.progression.grantXp(xpGain, this.player.state);
      }
    });

    this.events.on('net:peerJoined', ({ name }) => {
      this.sound.playPickup('rare');
      this.hud.showToast(`${name} joined Wildhearth!`, 'Stand close together for Cozy Proximity Perks.', '#6ee7a8');
    });

    this.events.on('net:peerLeft', ({ name }) => {
      this.hud.showToast(`${name} wandered off`, 'Room remains open for drop-in co-op.', '#b7b3a8');
    });

    this.events.on('net:remoteSpell', ({ playerName, spellId, x, z, color }) => {
      this.sound.playSpell(spellId);
      this.particles.spawnBurst(x, 0.9, z, 22, color, 3.0, 3.4, 6.5, 1.8);
      this.hud.showToast(`✦ ${playerName} cast ${spellId.replace('_', ' ')}!`, undefined, color);
    });

    this.events.on('net:musicNote', ({ noteIndex, x, z }) => {
      this.sound.playMusicNote(noteIndex);
      this.particles.spawnBurst(x, 1.4, z, 8, '#ffe270', 1.8, 2.8, 3.5, 1.7);
    });

    this.events.on('farm:tilled', ({ wx, wz }) => {
      this.sound.playTill();
      this.player.triggerBounce(0.14);
      if (!this.applyingRemoteFarmDelta) this.net.sendFarmDelta('till', wx, wz);
    });

    this.events.on('farm:watered', ({ wx, wz }) => {
      this.sound.playWater();
      this.player.triggerBounce(0.12);
      if (!this.applyingRemoteFarmDelta) this.net.sendFarmDelta('water', wx, wz);
    });

    this.events.on('farm:planted', ({ wx, wz, cropId }) => {
      this.sound.playPlant();
      this.player.triggerBounce(0.14);
      this.progression.recordGoal('plant_crop', cropId, 1);
      if (!this.applyingRemoteFarmDelta) this.net.sendFarmDelta('plant', wx, wz, cropId);
    });

    this.events.on('farm:harvested', ({ wx, wz, count, replanted }) => {
      this.sound.playHarvest();
      this.player.triggerBounce(0.24);
      this.progression.grantXp(this.progression.xpRewards.harvest * count, this.player.state);
      if (!this.applyingRemoteFarmDelta) this.net.sendFarmDelta('harvest', wx, wz);
      if (replanted) {
        this.hud.showToast('✦ Auto-Replant Triggered!', `Harvested ×${count} and replanted fresh seeds.`, '#6ee7a8');
      }
    });

    this.events.on('magic:cast', ({ spellId, x, z, color }) => {
      this.sound.playSpell(spellId);
      this.progression.recordGoal('cast_spell', spellId, 1);
      this.net.sendSpellFx(spellId, x, z, color);
    });

    this.events.on('magic:noMana', ({ needed }) => {
      this.hud.showToast('Not Enough Mana', `Need ${needed} Mana — stand near a Waystone, Hot Spring, or friend!`, '#8f9bff');
    });

    this.events.on('enchant:applied', ({ tool, auraColor }) => {
      this.sound.playEnchant();
      this.hd2d.addShake(0.14);
      this.player.triggerBounce(0.3);
      this.progression.grantXp(this.progression.xpRewards.enchant, this.player.state);
      const pos = this.enchanting.getTablePosition();
      this.particles.spawnBurst(pos.x, this.player.state.y + 1.2, pos.z, 32, auraColor, 3.6, 4.2, 6.0, 1.9);
      this.hud.showToast(`✦ Infused ${tool.name}!`, 'Visible arcane power infused into your tool.', auraColor);
    });

    this.events.on('fish:cast', () => {
      this.sound.playCast();
      this.player.triggerBounce(0.18);
    });

    this.events.on('fish:splash', ({ intensity }) => {
      this.sound.playSplash(intensity);
    });

    this.events.on('fish:bite', () => {
      this.sound.playBite();
      this.hd2d.addShake(0.12);
    });

    this.events.on('fish:caught', ({ item, isNewCodex }) => {
      this.sound.playCatchFanfare(item.rarity);
      this.player.triggerBounce(0.32);
      this.hd2d.addShake(0.16);
      this.progression.grantXp(this.progression.xpRewards.fish, this.player.state);
      const manaGain = item.rarity === 'mythic' ? 35 : item.rarity === 'epic' ? 25 : 12;
      this.player.state.mana = Math.min(this.player.state.maxMana, this.player.state.mana + manaGain);
      this.hud.showToast(
        `${isNewCodex ? '★ Codex Discovery: ' : 'Caught '}${item.name}!`,
        `+${manaGain} Mana · ${item.tags.join(', ')}${item.weight ? ` · ${item.weight} lb` : ''}`,
        RARITY_COLORS[item.rarity]
      );
    });

    this.events.on('fish:escaped', ({ reason }) => {
      this.sound.playEscape();
      this.hud.showToast(
        reason === 'tension' ? 'Line Snapped!' : 'The Fish Slipped Away',
        'Keep the golden marker gently inside the green sweet spot.',
        '#ff8a6b'
      );
    });

    this.events.on('biome:changed', ({ biome }) => {
      const cfg = phase3Config.biomes[biome];
      const lbl = BIOME_LABELS[biome];
      this.hud.showToast(`${lbl.icon} Entering ${lbl.name}`, cfg.tagline, lbl.color);
    });

    this.events.on('toast', ({ title, subtitle, accent }) => {
      this.hud.showToast(title, subtitle, accent);
    });
  }

  private bindInput(canvas: HTMLCanvasElement): void {
    window.addEventListener('resize', () => {
      this.hd2d.resize(window.innerWidth, window.innerHeight);
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (this.hud.isModalOpen()) return;
        this.hd2d.adjustZoom(e.deltaY);
      },
      { passive: true }
    );

    window.addEventListener('blur', () => {
      this.player.clearKeys();
      this.isActionHeld = false;
    });

    const spellHotkeys: Record<string, SpellId> = {
      KeyZ: 'raincloud',
      KeyX: 'blink',
      KeyV: 'fireball',
      KeyB: 'lantern_wisp',
      KeyN: 'rapid_bloom',
      KeyG: 'frost_nova',
    };

    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      this.sound.unlock();
      if (e.repeat) return;

      if (e.code === 'Escape') {
        if (this.activeBuildKind) {
          this.activeBuildKind = null;
        } else if (this.hud.isModalOpen()) {
          this.hud.setModal('none');
        } else if (this.fishing.isBusy()) {
          this.fishing.cancel('cancelled');
        }
        return;
      }

      if (e.code === 'KeyI' || e.code === 'Tab') {
        e.preventDefault();
        this.hud.toggleModal('inventory');
        return;
      }
      if (e.code === 'KeyC') {
        this.hud.toggleModal('codex');
        return;
      }
      if (e.code === 'KeyK') {
        this.hud.toggleModal('enchant');
        return;
      }
      if (e.code === 'KeyU') {
        this.hud.toggleModal('cauldron');
        return;
      }
      if (e.code === 'KeyP') {
        this.hud.toggleModal('waystones');
        return;
      }
      if (e.code === 'KeyO') {
        this.hud.toggleModal('merchant');
        return;
      }
      if (e.code === 'KeyL') {
        this.hud.toggleModal('quests');
        return;
      }
      if (e.code === 'KeyY') {
        this.hud.toggleModal('powers');
        return;
      }
      if (e.code === 'Digit8') {
        this.hud.toggleModal('build');
        return;
      }
      if (e.code === 'KeyH') {
        this.hud.toggleModal('help');
        return;
      }
      if (e.code === 'KeyM') {
        this.sound.toggleMute();
        return;
      }
      if (e.code === 'KeyT') {
        this.advanceTime();
        return;
      }
      if (e.code === 'KeyR') {
        this.cycleWeather();
        return;
      }
      if (e.code === 'KeyF') {
        this.toggleLantern();
        return;
      }
      if (e.code === 'KeyQ') {
        this.tossActiveItem();
        return;
      }
      if (e.code === 'KeyJ') {
        this.playCozyMusicNote();
        return;
      }

      // Hotbar 1..6
      if (e.code.startsWith('Digit')) {
        const n = Number(e.code.slice(5)) - 1;
        if (n >= 0 && n < 6) {
          this.activeBuildKind = null;
          this.inventory.setActiveSlot(n);
          this.player.state.activeSlot = n;
        }
        return;
      }

      if (this.hud.isModalOpen()) return;

      const spellId = spellHotkeys[e.code];
      if (spellId) {
        this.castSpell(spellId);
        return;
      }

      if (e.code === 'Space' || e.code === 'KeyE') {
        e.preventDefault();
        this.handlePrimaryActionDown(false);
        return;
      }

      this.player.onKeyDown(e.code);
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space' || e.code === 'KeyE') {
        this.handlePrimaryActionUp();
        return;
      }
      this.player.onKeyUp(e.code);
    });

    canvas.addEventListener('pointermove', (e) => {
      this.lastPointerWorld.copy(this.hd2d.screenToWorld(e.clientX, e.clientY, this.player.state.y));
      this.pointerAimValid = true;
    });

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.hud.isModalOpen()) return;
      this.sound.unlock();
      this.lastPointerWorld.copy(this.hd2d.screenToWorld(e.clientX, e.clientY, this.player.state.y));
      this.pointerAimValid = true;
      this.handlePrimaryActionDown(true);
    });

    window.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      this.handlePrimaryActionUp();
    });

    // Prevent iPad / iOS Safari double-tap-to-zoom & pinch-zoom outside text inputs
    let lastTouchEnd = 0;
    document.addEventListener(
      'touchend',
      (e) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        const now = Date.now();
        if (now - lastTouchEnd <= 320) {
          e.preventDefault();
        }
        lastTouchEnd = now;
      },
      { passive: false }
    );
    document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
  }

  private resolveTargetTile(fromPointer: boolean): { wx: number; wz: number } {
    if (fromPointer && this.pointerAimValid) {
      const dx = this.lastPointerWorld.x - this.player.state.x;
      const dz = this.lastPointerWorld.z - this.player.state.z;
      if (Math.hypot(dx, dz) <= 3.0) {
        this.player.faceToward(this.lastPointerWorld.x, this.lastPointerWorld.z);
        return {
          wx: Math.floor(this.lastPointerWorld.x),
          wz: Math.floor(this.lastPointerWorld.z),
        };
      }
    }
    const tx = this.player.state.x + this.player.state.facingX * 1.15;
    const tz = this.player.state.z + this.player.state.facingZ * 1.15;
    return { wx: Math.floor(tx), wz: Math.floor(tz) };
  }

  private getEffectiveLuckBonus(biome: BiomeId): number {
    const biomeBonus = phase3Config.biomes[biome]?.luckBonus ?? 0;
    const friendBonus =
      this.player.state.cozyProximityFriends > 0 ? phase3Config.multiplayer.proximityLuckBonus : 0;
    return this.inventory.getLuckBonus() + biomeBonus + friendBonus + this.player.state.buffLuckBonus;
  }

  private handlePrimaryActionDown(fromPointer: boolean): void {
    this.isActionHeld = true;
    const active = this.inventory.getActiveItem();
    const biome = this.chunks.getBiomeAt(this.player.state.x, this.player.state.z);

    // 0. City Build Mode: place selected structure cleanly at cursor or ahead of player!
    if (this.activeBuildKind) {
      const bx =
        fromPointer && this.pointerAimValid
          ? this.lastPointerWorld.x
          : this.player.state.x + this.player.state.facingX * 2.4;
      const bz =
        fromPointer && this.pointerAimValid
          ? this.lastPointerWorld.z
          : this.player.state.z + this.player.state.facingZ * 2.4;
      const placed = this.cityBuilder.placeBuilding(
        this.activeBuildKind,
        bx,
        bz,
        this.player.state,
        this.chunks,
        this.progression.hasSkill('master_mason')
      );
      if (!placed) {
        this.hud.showToast('Cannot Conjure Yet', 'Need more Mana (or unlock Master Mason in Powers Y for Castle Keep).', '#ff9f6b');
      }
      return;
    }

    if (this.fishing.isBusy()) {
      this.fishing.onActionPress(
        this.sky.state.phase,
        this.sky.state.weather,
        this.getEffectiveLuckBonus(biome),
        this.inventory.hasEnchantment('lucky_catch')
      );
      return;
    }

    // Direct clicks on Enchanting Table, Hearth Cauldron, or Wandering Merchant
    if (fromPointer && this.pointerAimValid) {
      const tp = this.enchanting.getTablePosition();
      if (Math.hypot(this.lastPointerWorld.x - tp.x, this.lastPointerWorld.z - tp.z) < 1.35 && this.player.state.nearEnchantTable) {
        this.hud.setModal('enchant');
        return;
      }
      const cp = this.alchemy.getCauldronPosition();
      if (Math.hypot(this.lastPointerWorld.x - cp.x, this.lastPointerWorld.z - cp.z) < 1.3 && this.player.state.nearCauldron) {
        this.hud.setModal('cauldron');
        return;
      }
      const mp = this.worldLife.getMerchantPosition();
      if (Math.hypot(this.lastPointerWorld.x - mp.x, this.lastPointerWorld.z - mp.z) < 1.7 && this.player.state.nearMerchant) {
        this.hud.setModal('merchant');
        return;
      }
    }

    // Eating / Drinking a held Meal or Potion
    if (active && (active.category === 'food' || active.category === 'potion')) {
      this.consumeItem(this.inventory.activeHotbarIndex);
      return;
    }

    // Starlight Arcane Wand: cast the active spell toward cursor / facing direction!
    if (active?.toolKind === 'wand') {
      this.castSpell(this.selectedSpellId);
      return;
    }

    const { wx, wz } = this.resolveTargetTile(fromPointer);

    // 1. Garden Hoe
    if (active?.toolKind === 'hoe') {
      const plot = this.farming.getPlotAt(wx, wz);
      if (plot && plot.cropId && plot.stage >= 3) {
        this.farming.harvest(wx, wz, this.chunks, active, this.elapsed, this.inventory, this.worldItems);
        return;
      }
      if (!this.farming.till(wx, wz, this.chunks)) {
        this.hud.showToast('Cannot Till Here', 'Aim at open grass or Mistwood moss to till soil.', '#b7b3a8');
      }
      return;
    }

    // 2. Watering Can
    if (active?.toolKind === 'watering_can') {
      const hasInfinite = active.enchantments?.includes('infinite_water') ?? false;
      const targetTile = this.chunks.getTileAt(wx, wz);
      if (!hasInfinite && (targetTile.waterDepth > 0 || this.player.state.isWading)) {
        active.waterCharges = active.maxWaterCharges ?? 12;
        this.sound.playSplash(0.7);
        this.particles.spawnBurst(wx + 0.5, 0.15, wz + 0.5, 10, '#8ae8ff', 2.0, 2.5);
        this.hud.showToast('Watering Can Refilled!', `${active.waterCharges}/${active.maxWaterCharges} pours ready.`, '#60b8ff');
        return;
      }
      if (!hasInfinite && (active.waterCharges ?? 0) <= 0) {
        this.hud.showToast('Watering Can Empty', 'Click near water to refill, or enchant with Infinite-Water!', '#ff9f6b');
        return;
      }
      const watered = this.farming.water(wx, wz, this.elapsed, hasInfinite ? 1 : 0);
      if (watered > 0) {
        if (!hasInfinite && active.waterCharges !== undefined) {
          active.waterCharges = Math.max(0, active.waterCharges - 1);
        }
      } else {
        this.hud.showToast('No Tilled Soil Here', 'Use your Garden Hoe (3) to till grass first.', '#b7b3a8');
      }
      return;
    }

    // 3. Seed Packet
    if (active?.category === 'seed' && active.cropId) {
      const plot = this.farming.getPlotAt(wx, wz);
      if (plot && plot.cropId && plot.stage >= 3) {
        this.farming.harvest(wx, wz, this.chunks, this.inventory.findTool('hoe'), this.elapsed, this.inventory, this.worldItems);
        return;
      }
      if (this.farming.plant(wx, wz, active.cropId)) {
        this.inventory.consumeOneAt(this.inventory.activeHotbarIndex);
      } else {
        this.hud.showToast('Need Empty Tilled Soil', 'Till grass with your Garden Hoe (3), then plant your seeds!', '#b7b3a8');
      }
      return;
    }

    // 4. Lantern click toggle
    if (active?.toolKind === 'lantern' && fromPointer) {
      this.toggleLantern();
      return;
    }

    // 5. Harvest mature crop directly
    const plotHere = this.farming.getPlotAt(wx, wz);
    if (plotHere && plotHere.cropId && plotHere.stage >= 3) {
      this.farming.harvest(wx, wz, this.chunks, this.inventory.findTool('hoe'), this.elapsed, this.inventory, this.worldItems);
      return;
    }

    // 6. Fishing Rod (or auto-switch near water!)
    const aimX =
      fromPointer && this.pointerAimValid
        ? this.lastPointerWorld.x - this.player.state.x
        : this.player.state.facingX;
    const aimZ =
      fromPointer && this.pointerAimValid
        ? this.lastPointerWorld.z - this.player.state.z
        : this.player.state.facingZ;

    const hasWaterAhead = this.chunks.findWaterTarget(
      this.player.state.x,
      this.player.state.z,
      aimX,
      aimZ,
      1.8,
      9.5
    );

    if (active?.toolKind === 'fishing_rod' || hasWaterAhead) {
      if (active?.toolKind !== 'fishing_rod') {
        const rodSlot = this.inventory.slots.findIndex((s) => s?.toolKind === 'fishing_rod');
        if (rodSlot >= 0 && rodSlot < 6) {
          this.inventory.setActiveSlot(rodSlot);
          this.player.state.activeSlot = rodSlot;
        }
      }
      if (fromPointer && this.pointerAimValid) {
        this.player.faceToward(this.lastPointerWorld.x, this.lastPointerWorld.z);
      }
      this.fishing.beginCharge();
    }
  }

  private handlePrimaryActionUp(): void {
    this.isActionHeld = false;
    if (this.fishing.snapshot.phase === 'charging') {
      this.fishing.releaseCast(
        this.player.state.x,
        this.player.state.y,
        this.player.state.z,
        this.player.state.facingX,
        this.player.state.facingZ,
        this.chunks
      );
    }
  }

  private castSpell(spellId: SpellId): void {
    this.selectedSpellId = spellId;
    if (this.fishing.isBusy()) return;
    let dirX = this.player.state.facingX;
    let dirZ = this.player.state.facingZ;
    if (this.pointerAimValid && (spellId === 'fireball' || spellId === 'raincloud')) {
      const dx = this.lastPointerWorld.x - this.player.state.x;
      const dz = this.lastPointerWorld.z - this.player.state.z;
      const len = Math.hypot(dx, dz);
      if (len > 0.25) {
        dirX = dx / len;
        dirZ = dz / len;
        this.player.faceToward(this.lastPointerWorld.x, this.lastPointerWorld.z);
      }
    }
    this.magic.castSpell(spellId, this.player.state, dirX, dirZ, this.elapsed, this.magicHooks);
  }

  private unlockSkill(skillId: SkillId): void {
    const res = this.progression.unlockSkill(skillId, this.player.state);
    if (!res.success) {
      this.hud.showToast('Cannot Unlock', res.message, '#ff8a6b');
    }
  }

  private castUltimate(ultimateId: UltimateId): void {
    if (!this.progression.hasSkill(ultimateId)) {
      this.hud.showToast('Ultimate Locked', 'Unlock this Tier 3 power in Powers & Upgrades (Y) first!', '#ff9f6b');
      return;
    }

    this.hud.setModal('none');
    this.events.emit('ultimate:cast', { id: ultimateId, x: this.player.state.x, z: this.player.state.z });

    if (ultimateId === 'biome_freeze') {
      this.biomeFreezeRemaining = 45;
      this.magic.castBiomeFreeze(this.player.state, this.elapsed, this.magicHooks);
      this.bosses.chillAllBosses(12, 95);
      this.progression.recordGoal('biome_freeze', undefined, 1);
      this.sound.playUltimate();
      this.hud.showToast('🌨️ BIOME FREEZE UNLEASHED!', 'All waters flash-frozen & aurora snowfall blankets the biome for 45s!', '#8ee6ff');
    } else if (ultimateId === 'meteor_shower') {
      this.magic.castMeteorShower(this.player.state, this.magicHooks);
      this.sound.playUltimate();
      this.hud.showToast('☄️ METEOR SHOWER!', '7 blazing arcane meteors rain down on the battlefield!', '#ffbe55');
    } else if (ultimateId === 'city_genesis') {
      this.cityBuilder.conjureEntireCity(
        this.player.state.x,
        this.player.state.z,
        this.player.state,
        this.chunks
      );
    } else if (ultimateId === 'world_bloom') {
      const cx = Math.floor(this.player.state.x);
      const cz = Math.floor(this.player.state.z);
      this.farming.advanceNearbyCrops(cx, cz, 24, 3, this.elapsed);
      const biome = this.chunks.getBiomeAt(this.player.state.x, this.player.state.z);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const item = this.itemGen.generateForageItem(biome, 0.85);
        this.worldItems.spawnWorldItem(
          item,
          this.player.state.x + Math.cos(a) * 2.2,
          this.player.state.y + 1.2,
          this.player.state.z + Math.sin(a) * 2.2,
          Math.cos(a) * 1.8,
          4.2,
          Math.sin(a) * 1.8,
          0.6
        );
      }
      this.sound.playUltimate();
      this.particles.spawnBurst(this.player.state.x, this.player.state.y + 1.0, this.player.state.z, 48, '#ff9ec4', 5.5, 4.5, 5.0, 2.0);
      this.hud.showToast('🌸 WORLD BLOOM!', 'All crops matured instantly & rare harvest treasures rained down!', '#ff9ec4');
    }
  }

  private warpToBiomeBoss(biome: BiomeId): void {
    const ws = this.worldLife.getWaystones().find((w) => w.biome === biome);
    if (ws) {
      this.teleportToWaystone(ws.id);
    }
  }

  private applyEnchantment(toolSlot: number, catalystSlot: number, enchantmentId: EnchantmentId): void {
    const res = this.enchanting.applyEnchantment(
      toolSlot,
      catalystSlot,
      enchantmentId,
      this.inventory,
      this.player.state
    );
    if (!res.success) {
      this.hud.showToast('Cannot Enchant', res.message, '#ff8a6b');
    }
  }

  private copyInviteLink(): void {
    const url = this.net.getInviteUrl();
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url).catch(() => {});
    }
    this.hud.showToast('Invite Link Copied!', url, '#6ee7a8');
  }

  private joinMultiplayerRoom(roomCode: string): void {
    const clean = roomCode.trim().toUpperCase();
    if (!clean) return;
    this.net.joinRoom(clean);
    this.hud.showToast(`Joining Room ${clean}`, 'Syncing shared world & friends…', '#62ebd6');
  }

  private renamePlayer(name: string): void {
    const clean = name.trim().slice(0, 18);
    if (!clean) return;
    this.net.setPlayerName(clean);
    this.player.state.name = clean;
    this.hud.showToast(`Name updated: ${clean}`, undefined, '#f5c86b');
  }

  private craftAlchemy(slotIndices: number[]): void {
    const biome = this.chunks.getBiomeAt(this.player.state.x, this.player.state.z);
    const crafted = this.alchemy.craft(slotIndices, this.inventory, biome);
    if (!crafted) {
      this.hud.showToast('Select 2–4 Ingredients', 'Combine forage, fish, crops, or reagents to brew!', '#ff9f6b');
    }
  }

  private consumeItem(slotIndex: number): void {
    this.alchemy.consumeItem(slotIndex, this.inventory, this.player.state);
  }

  private teleportToWaystone(waystoneId: string): void {
    const ws = this.worldLife.teleportTo(waystoneId, this.player.state, this.chunks);
    if (ws) {
      this.chunks.updateAround(this.player.state.x, this.player.state.z);
      this.player.state.y = this.chunks.getElevationAt(this.player.state.x, this.player.state.z);
      this.hud.setModal('none');
    }
  }

  private placeWaystoneHere(): void {
    const biome = this.chunks.getBiomeAt(this.player.state.x, this.player.state.z);
    const ws = this.worldLife.placeWaystoneAt(
      this.player.state.x,
      this.player.state.z,
      biome,
      this.player.state.name,
      this.player.state,
      this.inventory
    );
    if (!ws) {
      this.hud.showToast(
        'Need 60g or Portable Waystone',
        'Sell fish/crops to Bramble the Merchant (O) or buy a Portable Waystone!',
        '#ff9f6b'
      );
      return;
    }
    this.net.sendWaystonePlaced(ws);
  }

  private buyFromMerchant(offerId: string): void {
    const res = this.worldLife.buyOffer(offerId, this.inventory, this.player.state);
    if (!res.success) {
      this.hud.showToast('Cannot Purchase', res.message, '#ff8a6b');
    }
  }

  private sellToMerchant(slotIndex: number): void {
    this.worldLife.sellSlot(slotIndex, this.inventory, this.player.state);
  }

  private playCozyMusicNote(): void {
    const idx = this.musicNoteCursor++ % 8;
    this.sound.playMusicNote(idx);
    this.player.triggerBounce(0.15);
    this.particles.spawnBurst(
      this.player.state.x,
      this.player.state.y + 1.5,
      this.player.state.z,
      8,
      '#ffe270',
      1.8,
      2.6,
      3.5,
      1.8
    );
    this.net.sendMusicNote(idx, this.player.state.x, this.player.state.z);
  }

  private toggleLantern(): void {
    this.player.state.lanternOn = !this.player.state.lanternOn;
    this.sound.playLanternToggle(this.player.state.lanternOn);
    this.hud.showToast(
      this.player.state.lanternOn ? 'Wispglass Lantern Lit' : 'Lantern Dimmed',
      this.player.state.lanternOn ? 'Warm hearthlight chases away the shadows.' : undefined,
      '#ffbe63'
    );
  }

  private tossActiveItem(): void {
    if (this.fishing.isBusy()) return;
    const dropped = this.inventory.removeOneAt(this.inventory.activeHotbarIndex);
    if (!dropped) {
      this.hud.showToast('Cannot Toss', 'Select a harvested item, fish, or relic in your hotbar to toss with Q.', '#b7b3a8');
      return;
    }
    const dirX = this.player.state.facingX || 0;
    const dirZ = this.player.state.facingZ || 1;
    const speed = dropped.tags.includes('Bouncy') ? 6.4 : 4.4;
    this.worldItems.spawnWorldItem(
      dropped,
      this.player.state.x + dirX * 0.6,
      this.player.state.y + 0.6,
      this.player.state.z + dirZ * 0.6,
      dirX * speed,
      4.8,
      dirZ * speed,
      1.35
    );
    this.player.triggerBounce(0.16);
    this.events.emit('item:tossed', {
      item: dropped,
      x: this.player.state.x,
      z: this.player.state.z,
    });
  }

  private advanceTime(): void {
    const nextPhase = this.sky.advanceToNextPhase();
    this.hud.showToast(
      `Time Shifted: ${nextPhase === 'golden' ? 'Golden Hour' : nextPhase.toUpperCase()}`,
      `Day ${this.sky.state.day} · ${this.sky.getFormattedClock()}`,
      '#ffd166'
    );
  }

  private cycleWeather(): void {
    const next = this.sky.cycleWeather();
    this.hud.showToast(
      `Weather: ${next.toUpperCase()}`,
      next === 'rain'
        ? 'Rainstorms automatically water all tilled crops!'
        : next === 'mist'
          ? 'Cool mist rolls in—great for Ghost Trout.'
          : 'Clear skies over Wildhearth.',
      '#7bc8ff'
    );
  }

  private frame(): void {
    try {
      const dt = Math.min(this.clock.getDelta(), 0.05);
      this.elapsed += dt;
      if (dt > 0) {
        this.fpsSmooth += (1 / dt - this.fpsSmooth) * 0.08;
      }

      if (this.biomeFreezeRemaining > 0) {
        this.biomeFreezeRemaining = Math.max(0, this.biomeFreezeRemaining - dt);
      }

      // 1. Player, Chunk Streaming & Proximity Checks
      const movementLocked = this.hud.isModalOpen() || this.fishing.isBusy();
      this.player.update(dt, this.chunks, movementLocked);
      this.chunks.updateAround(this.player.state.x, this.player.state.z);
      this.player.state.nearEnchantTable = this.enchanting.isNearTable(
        this.player.state.x,
        this.player.state.z
      );
      this.player.state.nearCauldron = this.alchemy.isNearCauldron(
        this.player.state.x,
        this.player.state.z
      );
      this.player.state.nearMerchant = this.worldLife.isNearMerchant(
        this.player.state.x,
        this.player.state.z
      );
      this.player.state.nearWaystone = this.worldLife.isNearAnyWaystone(
        this.player.state.x,
        this.player.state.z
      );

      const tileNow = this.chunks.getTileAt(this.player.state.x, this.player.state.z);
      const biome = tileNow.biome;

      // 2. Multiplayer Sync & Cozy Proximity Perks
      this.net.sendPlayerState(this.player.state, biome, dt);
      const { nearbyFriends } = this.net.update(dt, this.elapsed, this.player.state.x, this.player.state.z);
      this.player.state.cozyProximityFriends = nearbyFriends;

      const extraRegen =
        (biome !== 'mistwood' ? phase3Config.biomes[biome]?.manaRegenBonus ?? 0 : 0) +
        (nearbyFriends > 0 ? phase3Config.multiplayer.proximityManaBonus : 0) +
        (tileNow.kind === 'hot_spring' ? 8.0 : 0) +
        this.cityBuilder.getNearbyAuraRegen(
          this.player.state.x,
          this.player.state.z,
          this.progression.hasSkill('district_conjurer')
        );
      if (extraRegen > 0) {
        this.player.state.mana = Math.min(this.player.state.maxMana, this.player.state.mana + extraRegen * dt);
      }

      // 3. Farming, Magic, Bosses, City Builder, World Life & Fishing Loops
      this.farming.update(dt, this.elapsed, this.chunks, this.sky.state.weather === 'rain');
      this.magic.update(dt, this.elapsed, this.player.state, biome, this.inventory, this.magicHooks);
      if (extraRegen > 0) this.player.state.manaRegen += extraRegen;

      this.bosses.update(dt, this.elapsed, this.player.state, this.chunks);
      this.cityBuilder.update(dt, this.elapsed);
      this.worldLife.update(dt, this.elapsed, this.chunks);
      this.fishing.update(
        dt,
        this.elapsed,
        this.player.state.x,
        this.player.state.y,
        this.player.state.z,
        this.player.state.facingX,
        this.player.state.facingZ,
        this.isActionHeld,
        this.inventory,
        this.codex,
        this.net,
        (tension) => this.sound.playReelTick(tension)
      );

      // 4. World Procedural Pickups & Magnetic Pull
      this.worldItems.update(
        dt,
        this.player.state.x,
        this.player.state.y,
        this.player.state.z,
        this.chunks,
        this.inventory,
        this.codex,
        this.net,
        () => this.sound.playBounce()
      );

      // 5. Dynamic Day/Night Lighting, Weather & Biome Freeze Atmosphere
      const freezeActive = this.biomeFreezeRemaining > 0;
      this.sky.update(
        dt,
        this.elapsed,
        this.player.state.x,
        this.player.state.y,
        this.player.state.z,
        biome,
        this.player.state.lanternOn,
        this.inventory.hasBioluminescentGlow(),
        freezeActive
      );

      this.enchantTableLight.intensity = 1.9 + Math.sin(this.elapsed * 2.8) * 0.45;
      this.cauldronLight.intensity = 1.6 + Math.sin(this.elapsed * 4.1) * 0.35;

      const rainInt = this.sky.state.weather === 'rain' ? this.sky.state.weatherIntensity : 0;
      this.chunkBuilder.setRainWetness(rainInt);
      this.sound.setRainLevel(rainInt);

      this.water.update(
        this.elapsed,
        this.sky.currentSunDir,
        this.sky.currentSunColor,
        this.sky.currentSkyColor,
        this.sky.currentFogColor,
        this.sky.currentFogDensity,
        rainInt
      );

      this.particles.update(
        dt,
        this.elapsed,
        this.player.state.x,
        this.player.state.z,
        biome,
        this.sky.state.phase,
        this.sky.state.weather,
        this.sky.state.weatherIntensity,
        freezeActive
      );

      // 6. Wind sway & crackling campfires
      this.campfireAnimTimer += dt;
      const swapCampfire = this.campfireAnimTimer >= 0.16;
      if (swapCampfire) {
        this.campfireAnimTimer = 0;
        this.campfireFrameIdx = (this.campfireFrameIdx + 1) % this.atlas.campfireFrames.length;
      }
      const windSpeed = 2.1 + rainInt * 1.4;
      for (const built of this.builtChunks.values()) {
        for (const s of built.swaySprites) {
          s.mesh.rotation.z = s.baseRotZ + Math.sin(this.elapsed * windSpeed + s.phase) * s.amp;
        }
        if (swapCampfire && built.campfires.length > 0) {
          const nextTex = this.atlas.campfireFrames[this.campfireFrameIdx];
          for (const cf of built.campfires) {
            const mat = cf.material as THREE.MeshStandardMaterial;
            mat.map = nextTex;
            mat.emissiveMap = nextTex;
            mat.needsUpdate = true;
          }
        }
      }

      // 7. Camera & HD-2D Post-Processed Render
      this.hd2d.updateCamera(
        dt,
        this.player.state.x,
        this.player.state.y,
        this.player.state.z,
        this.sky.currentWarmth
      );
      this.hd2d.render();

      // 8. HUD Sync (Decluttered Play Mode + Boss Bar + Progression)
      const { cx, cz } = ChunkManager.worldToChunk(this.player.state.x, this.player.state.z);
      this.hud.updateWorldInfo(
        biome,
        this.sky.state,
        this.sky.getFormattedClock(),
        this.player.state.x,
        this.player.state.z,
        cx,
        cz,
        this.fpsSmooth
      );
      const holdingWand = this.inventory.getActiveItem()?.toolKind === 'wand';
      this.hud.updateMagicHud(
        this.player.state.mana,
        this.player.state.maxMana,
        this.player.state.manaRegen,
        this.magic.getSpellSnapshots(),
        this.player.state.nearEnchantTable,
        holdingWand,
        this.selectedSpellId
      );
      this.hud.updateMultiplayerHud(
        this.net.getStatus(this.player.state.x, this.player.state.z, biome)
      );
      this.hud.updateWorldLifeHud(
        this.player.state.gold,
        this.player.state.nearCauldron,
        this.player.state.nearWaystone,
        this.player.state.nearMerchant,
        this.worldLife.getWaystones(),
        this.player.state.buffTimer
      );
      this.hud.updateProgressionHud(
        this.progression.getSnapshot(this.biomeFreezeRemaining),
        this.bosses.getNearestActiveBoss(this.player.state.x, this.player.state.z),
        this.bosses.getBossSnapshots(),
        this.activeBuildKind
      );
      this.hud.syncInventory(this.inventory, this.codex);
      this.hud.updateFishingHud(this.fishing.snapshot);
    } catch (err) {
      console.error('[Wildhearth] Frame error boundary caught exception:', err);
    }
  }
}

function boot(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  if (!canvas) {
    console.error('[Wildhearth] Missing #game canvas element.');
    return;
  }
  try {
    const game = new WildhearthGame(canvas);
    (window as unknown as { wildhearth?: WildhearthGame }).wildhearth = game;
  } catch (err) {
    console.error('[Wildhearth] Fatal boot error:', err);
    const errBox = document.createElement('div');
    errBox.style.cssText =
      'position:fixed;inset:24px;background:#1e1620;color:#ffd6d6;padding:20px;border-radius:12px;font-family:monospace;white-space:pre-wrap;z-index:9999';
    errBox.textContent = `Wildhearth failed to start:\n${err instanceof Error ? err.stack ?? err.message : String(err)}`;
    document.body.appendChild(errBox);
  }
}

boot();
