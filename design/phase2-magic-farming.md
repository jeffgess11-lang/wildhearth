# Wildhearth — Phase 2 Design Spec: Magic, Farming & Enchanting

**Scope:** Phase 2 builds directly on Phase 1 (`src/core/types.ts`, `ItemGenerator.ts`, `ChunkManager.ts`, `SkyAndLighting.ts`, `FishingSystem.ts`, `Inventory.ts`, `LocalNetSession`) to add cozy farming, a mana & 6-spell magic loop, and tool enchanting at the starter clearing.

**Design Pillars:** Zero-punishment cozy pacing (crops never die when dry; spells never grief terrain permanently), tag synergy with Phase 1 procedural items (`Dewy`, `Ley-Touched`, `Sun-Baked`, `Frostbound`, `Bioluminescent`), and `TileDelta`-ready state for Phase 3 multiplayer.

---

## 1. Farming Loop

### 1.1 Tile & Crop Lifecycle

```text
[grass / meadow_flower / moss / path]
   │  Use Hoe (Click / Space / E)
   ▼
[tilled_soil] (dry, moistureTimer = 0)
   │  Watering Can OR Rainstorm OR Raincloud Summon OR Dewy Synergy
   ▼
[watered_soil] (moistureTimer = 180s; refreshes on any water event)
   │  Plant Seed / Spore (active hotbar seed + Click / E)
   ▼
[Crop Stages 0 → 1 → 2 → 3] (advances only while watered; never withers if dry)
   │  Harvest at Stage 3 (Click / E, or Hoe with Auto-Replant / Multi-Harvest)
   ▼
[ProceduralItem Harvest + 1–2 Seeds] → plot returns to [tilled_soil] (or Stage 0 if Auto-Replant)
```

| State / Rule | Value / Behavior | Notes |
|---|---|---|
| Tillable `TileKind` | `'grass'`, `'meadow_flower'`, `'moss'` | Blocked on `'deep_water'`, `'shallow_water'`, `'sand'`, `'stone'`, `'dock'`, `'path'`, or tiles with solid `PropData`. |
| Water duration (`moistureTimer`) | `180s` (half of 1 Wildhearth day = `360s`) | Reverts visual state to dry `tilled_soil` at `0`; crop progress is preserved (`>= 0`). |
| Rainstorm auto-watering | While `weather === 'rain' && weatherIntensity >= 0.35`, all loaded `tilled_soil` plots refresh `moistureTimer = 180s` every `2.0s`. | Uses `SkyAndLighting.state.weather`. |
| `Dewy` tag synergy (carried) | Every `4.0s`, if player carries `>= 1` item with `'Dewy'` tag, all dry/planted plots within `radius = 1.5 + 0.5 * min(3, countTag('Dewy'))` tiles get watered (`moistureTimer = 90s`). | Matches `TAG_DESCRIPTIONS.Dewy` in `src/core/types.ts`. |
| `Dewy` tag synergy (harvest/toss) | Harvesting a `Dewy` crop or tossing (`Q`) a `Dewy` item waters a `3x3` (`radius = 1.5`) patch around the plot/landing tile (`moistureTimer = 120s`). | Tossed item triggers once on first ground contact. |
| Dry-plot revert | Empty `tilled_soil` with no crop and `moistureTimer === 0` reverts to original terrain after `360s` (1 full day). | Keeps world clean over long sessions. |

### 1.2 Starter Farming Tools

| `toolKind` | Item Name | Capacity / Action | Acquisition |
|---|---|---|---|
| `'hoe'` | `Hearthwood Hoe` | Tills soil (`1x1`), harvests Stage 3 crops, or clears empty tilled tile (`Shift+Click`). | Starter slot / crafted or placed at starter clearing crate. |
| `'watering_can'` | `Copperleaf Watering Can` | Waters `1x1` plot (`180s` moisture). Max `12` charges; refills to `12` when used facing `'shallow_water'` / `'deep_water'` / during `'rain'`. | Starter slot / placed beside starter pond dock. |

### 1.3 Crops Table

All crops grow across stages `0` (Seed), `1` (Sprout), `2` (Budding), `3` (Harvestable). Base stage duration assumes `360s` real-time day (`SkyAndLighting.ts`).

| Crop Id | Seed Item | Harvest `ProceduralItem` | Base Sec / Stage (`0→3` Total) | Favored Biome (`1.25x`) | Favored `TimePhase` (`1.20x`) | Default `ModifierTag`s | Base Value | Seed Return on Harvest |
|---|---|---|---|---|---|---|---|---|
| `'sunwheat'` | `Sunwheat Seeds` | `Sunwheat` (`iconShape: 'wheat'`, `forage`) | `20s` (`60s`) | `'sunmeadow'` | `'dawn'`, `'day'`, `'golden'` | `['Sun-Baked']` | `18g` | `1` (`+1` at `35%`) |
| `'glowcap'` | `Glowcap Spores` | `Mistwood Glowcap` (`iconShape: 'mushroom'`, `reagent`) | `24s` (`72s`) | `'mistwood'` | `'dusk'`, `'night'` | `['Bioluminescent', 'Ley-Touched']` | `26g` | `1` (`+1` at `35%`) |
| `'starberry'` | `Starberry Cuttings` | `Starberry` (`iconShape: 'berry'`, `forage`) | `28s` (`84s`) | `'sunmeadow'` | `'golden'`, `'night'` | `['Dewy', 'Bioluminescent']` | `32g` | `1` (`+1` at `40%`) |
| `'mist_lotus'` | `Mist-Lotus Pod` | `Mist-Lotus` (`iconShape: 'herb'`, `reagent`) | `34s` (`102s`) | `'mistwood'` | `'dawn'`, `'dusk'`, `'night'` | `['Dewy', 'Ley-Touched']` | `46g` | `1` (`+1` at `25%`) |

*Seed acquisition:* Wild forage harvests (`golden_wheat`, `glowcap`, `sunberry`, `dew_clover`) have a `45%` chance to drop `1` matching seed/spore; Stage 3 harvests always return `>= 1` seed so players never soft-lock.

### 1.4 Formula: Crop Growth Rate

**Expression:**
$$\text{growthRate} = w \cdot \left(\frac{1}{T_{\text{stage}}}\right) \cdot M_{\text{biome}} \cdot M_{\text{time}}$$

**Variables:**

| Symbol | Type | Range | Description |
|---|---|---|---|
| $w$ | `int` | `{0, 1}` | `1` if `moistureTimer > 0`, else `0` (paused when dry). |
| $T_{\text{stage}}$ | `float` | `20–34` | Base seconds per stage for the crop (`Sunwheat: 20`, `Glowcap: 24`, `Starberry: 28`, `Mist-Lotus: 34`). |
| $M_{\text{biome}}$ | `float` | `{1.0, 1.25}` | `1.25` when `tile.biome === crop.favoredBiome`, else `1.0`. |
| $M_{\text{time}}$ | `float` | `{1.0, 1.20}` | `1.20` when `sky.state.phase` is in `crop.favoredPhases`, else `1.0`. |
| $\text{growthRate}$ | `float` | `0.0–0.075` | Stage progress gained per second (`stageProgress += growthRate * dt`, clamped `[0, 3]`). |

**Output Range:** Unbounded in general form, effectively bounded to `[0, 0.075]` stages/sec by table inputs. Min `0` when dry ($w = 0$); max `0.075` (`13.33s/stage`, `40s` total) for `Sunwheat` ($T_{\text{stage}} = 20$) in `sunmeadow` ($1.25$) during `day` ($1.20$).

**Worked Example:** `Glowcap` ($T_{\text{stage}} = 24$) planted in `mistwood` ($M_{\text{biome}} = 1.25$) during `night` ($M_{\text{time}} = 1.20$) while watered ($w = 1$):
$$\text{growthRate} = 1 \cdot \left(\frac{1}{24}\right) \cdot 1.25 \cdot 1.20 = 0.0625\text{ stages/s} \quad (16.0\text{s per stage},\ 48.0\text{s for stages } 0 \to 3)$$

---

## 2. Mana Economy

### 2.1 Core Mana Constants & Sources

| Parameter / Source | Value | Trigger / Condition |
|---|---|---|
| `maxMana` | `100` | Fixed cap on `PlayerState`; initialized to `100` at spawn. |
| Base passive regen | `2.0 / s` | Always active (`0 → 100` in `50s`). |
| Mistwood aura bonus | `+50%` (`+1.0 / s` base) | `chunks.getBiomeAt(x, z) === 'mistwood'`. |
| Waystone / Shrine aura bonus | `+150%` (`+3.0 / s` base) | Distance `<= 6.0m` to any `waystone` or `ruin_pillar` prop. |
| Ley-Siphoning Lantern bonus | `+25%` per stack | `player.state.lanternOn === true` with enchanted lantern (`1–3` stacks). |
| Lantern Wisp spell bonus | `+30%` | While `Lantern Wisp` buff is active (`60s`). |
| Mana Shard pickup (`ley_shard`) | `+25` mana (consumable use or auto-absorb if mana `< 100` via `E`/click) | Existing `ley_shard` template in `ItemGenerator.ts` (forage, sunken chest, relic drops). |
| Fishing catch mana restore | `8–38` mana | Granted immediately on `'fish:caught'` (`FishingSystem`). |

### 2.2 Formula: Passive Mana Regeneration

**Expression:**
$$\text{regenRate} = \text{clamp}\Big(R_{\text{base}} \cdot \big(1 + B_{\text{mist}} + B_{\text{waystone}} + B_{\text{lantern}} + B_{\text{wisp}}\big),\ 0,\ 25\Big)$$

**Variables:**

| Symbol | Type | Range | Description |
|---|---|---|---|
| $R_{\text{base}}$ | `float` | `2.0` | Base passive mana regen per second. |
| $B_{\text{mist}}$ | `float` | `{0.0, 0.50}` | `0.50` if `biome === 'mistwood'`, else `0.0`. |
| $B_{\text{waystone}}$ | `float` | `{0.0, 1.50}` | `1.50` if within `6.0m` of a `waystone` or `ruin_pillar`, else `0.0`. |
| $B_{\text{lantern}}$ | `float` | `0.0–0.75` | `0.25 * leySiphonStacks` (`0..3`) when `lanternOn === true`, else `0.0`. |
| $B_{\text{wisp}}$ | `float` | `{0.0, 0.30}` | `0.30` while `Lantern Wisp` is active, else `0.0`. |
| $\text{regenRate}$ | `float` | `2.0–8.1` (clamped `[0, 25]`) | Mana restored per second (`mana = min(maxMana, mana + regenRate * dt)`). |

**Output Range:** Clamped to `[0, 25]`. Actual reachable range is `[2.0, 8.1]` mana/s: min `2.0` in `sunmeadow` with no bonuses; max `8.1` in `mistwood` within `6.0m` of a shrine/waystone with `Ley-Siphoning III` lit and `Lantern Wisp` active.

**Worked Example:** Player in `mistwood` (`0.50`), away from waystones (`0.0`), Lantern ON with `Ley-Siphoning II` (`0.50`), no wisp (`0.0`):
$$\text{regenRate} = 2.0 \cdot (1 + 0.50 + 0 + 0.50 + 0) = 4.0\text{ mana/s}$$

### 2.3 Formula: Fishing Mana Bonus

**Expression:**
$$\text{fishManaGain} = \text{clamp}\Big(\text{round}\big(M_{\text{base}} + M_{\text{rarity}} + M_{\text{ley}} + M_{\text{biome}}\big),\ 0,\ 100\Big)$$

**Variables:**

| Symbol | Type | Range | Description |
|---|---|---|---|
| $M_{\text{base}}$ | `int` | `8` | Flat mana restored on any completed catch. |
| $M_{\text{rarity}}$ | `int` | `{0, 3, 7, 12, 20}` | Rarity bonus: `common: 0`, `uncommon: 3`, `rare: 7`, `epic: 12`, `mythic: 20`. |
| $M_{\text{ley}}$ | `int` | `{0, 6}` | `6` if caught `ProceduralItem.tags.includes('Ley-Touched')`, else `0`. |
| $M_{\text{biome}}$ | `int` | `{0, 4}` | `4` if caught in `'mistwood'`, else `0`. |
| $\text{fishManaGain}$ | `int` | `8–38` (clamped `[0, 100]`) | Mana added on catch (`mana = min(maxMana, mana + fishManaGain)`). |

**Output Range:** Clamped `[0, 100]`. Reachable min `8` (common Sunmeadow catch, no `Ley-Touched`); reachable max `38` (mythic `Ley-Touched` Mistwood catch).

**Worked Example:** Rare `Ley-Touched` `Lantern Koi` caught in `mistwood`:
$$\text{fishManaGain} = 8 + 7 + 6 + 4 = 25\text{ mana}$$

---

## 3. Core Spells (6 Spells)

**Input Mapping (non-conflicting with Phase 1 keys):**
- **Select Spell:** `[` / `]` or click HUD spell bar (`1–6` remain hotbar slots; `Shift+1..6` quick-selects spell).
- **Cast Active Spell:** `Right-Click` (aimed at `lastPointerWorld`) or `KeyV` (aimed along `facingX, facingZ`).
- **Unlocking:** All 6 spells start unlocked in Phase 2 testing, or unlockable via `Waterlogged Spell Scroll` (`spell_scroll`).

| # | `SpellId` | Display Name | Mana Cost | Cooldown | Target / Area | Exact Mechanics & Edge Cases |
|---|---|---|---|---|---|---|
| 1 | `'raincloud'` | **Raincloud Summon** | `22` | `6.0s` | `5x5` tiles centered on target (`maxRange: 8m`) | Spawns a drifting raincloud for `6.0s`. Immediately waters all `tilled_soil` in `5x5` (`moistureTimer = 180s`) and pulses `2` more refreshes (`t = 3s, 6s`). Triggers `water.addRipple` over ponds. Does not change global `SkyAndLighting.weather`. |
| 2 | `'blink'` | **Blink Step** | `14` | `2.5s` | Dash `4.5m` along aim vector | Teleports/dashes player up to `4.5m` along aim direction (ignoring solid props mid-path). Samples destination backward in `0.35m` steps if landing inside `'deep_water'` or a solid `PropData` radius; if all blocked, dashes to furthest valid point (never strands player; grants `0.2s` post-blink i-frame/hop). |
| 3 | `'fireball'` | **Fireball** | `18` | `3.0s` | Projectile (`speed: 11m/s`, `maxRange: 10m`, `aoeRadius: 1.8m`) | Explodes on first solid prop, ground target, or max range. **3 effects in AoE:** (1) Cooks dropped `fish`/`forage` `WorldItemEntity` into `Roasted <Name>` (`+40%` value, replaces `'Frostbound'` with `'Sun-Baked'`, once per item); (2) Relights/supercharges `'campfire'` props (`+50%` light radius for `45s`); (3) Leaves a harmless warm `'scorched_sparkle'` ground decal for `12s` (cosmetic + embers; does **not** destroy crops or tiles). |
| 4 | `'lantern_wisp'` | **Lantern Wisp** | `20` | `12.0s` | Self buff (`duration: 60s`, orbit radius `1.1m`) | Summons a floating golden-teal point light orbiting the player (`intensity: 3.2`, `range: 12m`). Grants `+30%` passive mana regen (`B_wisp`) and highlights nearby uncollected `WorldItemEntity` pickups with a soft sparkle. Recasting refreshes duration to `60s` (max `1` active wisp). |
| 5 | `'rapid_bloom'` | **Rapid Bloom** | `30` | `8.0s` | `3x3` (`radius: 1.8m`) around target (`maxRange: 6m`) | Advances every crop in `3x3` by `+1.0` stage (`stageProgress = min(3, stageProgress + 1.0)`). Only affects planted plots (`stage < 3`); auto-waters dry plots touched by the spell for `30s` so the growth feels lush. |
| 6 | `'frost_nova'` | **Frost Nova** | `24` | `7.0s` | `radius: 3.5m` around player | Freezes all `'shallow_water'` and `'deep_water'` tiles within `3.5m` into walkable `'frozen_water'` for `15.0s` (`frozenUntil = now + 15.0`). Reverts cleanly to original `TileKind` on expiry; if player is standing on expiring ice over `'deep_water'`, gently nudges player to nearest walkable shore tile (`searchRadius: 6m`) so no soft-lock occurs. |

---

## 4. Enchanting Table

### 4.1 Placement & Interaction

- **Location:** Starter clearing at world coordinates `(-2.5, 0.8)` in Chunk `(0, 0)` (opposite the campfire at `(2.0, -0.6)` and waystone at `(4.5, 0.6)`, inside the `dist < 3.4` tree-free spawn zone).
- **Prop Definition:** `kind: 'enchanting_table'`, `solid: true`, `radius: 0.7`, `emissiveColor: '#b48cff'`.
- **Interaction:** Press `E` (or click table) within `2.4m` to open the Enchanting Modal. Player selects **1 Tool** (`fishing_rod`, `hoe`, `watering_can`, `lantern`) + **1 Enchantment**; UI checks inventory for required **Mana Shards (`ley_shard`)** and **Catalyst**.

### 4.2 Stackable Tool Enchantments

All enchantments are stored on `ProceduralItem.enchantments`, stack up to `maxStacks = 3`, increment tool `rarity` tier visually when stacked (or display Roman numerals `I / II / III`), and render a visible tool aura/tint + particle trail when active.

| `EnchantmentId` | Display Name | Eligible Tools | Max Stacks | Effect per Stack ($s \in \{1,2,3\}$) | Visible Effect | Catalyst Required (per craft) |
|---|---|---|---|---|---|---|
| `'auto_replant'` | **Auto-Replant** | `'hoe'` | `3` | Harvested Stage 3 crops auto-replant at stage `(s - 1) * 0.25` (`0`, `0.25`, `0.50`) without consuming seed; `+15% * s` bonus seed drop. | Emerald leaf-rune glow on hoe head + green petal trail on swing. | `2x Sunwheat` or `2x Wild Amber Wheat` |
| `'infinite_water'` | **Infinite-Water** | `'watering_can'` | `3` | `s >= 1`: infinite charges (never hits `0`). `s = 2`: waters `1x3` line ahead. `s = 3`: waters `3x3` area ahead. | Shimmering aqua rim + continuous mist droplets around spout. | `2x Dewdrop Clover` (`dew_clover`) |
| `'lucky_catch'` | **Lucky-Catch** | `'fishing_rod'` | `3` | Adds `+0.14 * s` to `luckBonus` (`FishingSystem`) and widens catch bar `barSize` by `+0.05 * s`. | Violet-gold starlight glint on rod tip & bobber ripples. | `1x Lost Wayfarer Ring` or `1x Waterlogged Spell Scroll` |
| `'ley_siphon'` | **Ley-Siphoning** | `'lantern'` | `3` | While `lanternOn`, adds `+25% * s` mana regen (`B_lantern`) and `+0.8m * s` point light range. | Cyan-violet flame core + orbiting arcane motes when lit. | `2x Mistwood Glowcap` (`glowcap`) |
| `'multi_harvest'` | **Multi-Harvest** | Any (`'hoe'`, `'fishing_rod'`, `'watering_can'`, `'lantern'`) | `3` | When held/active: `+35% * s` chance to yield `+1` extra crop on harvest (`hoe`), `+1` extra forage item (`watering_can`/`lantern`), or twin bonus catch (`fishing_rod`, `15% * s`). | Golden prismatic halo around tool icon + double-sparkle pickup burst. | `2x Starberry` or `2x Sunberry` |

### 4.3 Formula: Enchanting Mana Shard Cost

**Expression:**
$$\text{shardCost} = C_{\text{base}} \cdot (s_{\text{cur}} + 1)$$

**Variables:**

| Symbol | Type | Range | Description |
|---|---|---|---|
| $C_{\text{base}}$ | `int` | `{2, 3}` | Base `ley_shard` cost (`2` for `auto_replant`, `infinite_water`, `ley_siphon`; `3` for `lucky_catch`, `multi_harvest`). |
| $s_{\text{cur}}$ | `int` | `{0, 1, 2}` | Current stack count of that enchantment on the target tool (`< maxStacks`). |
| $\text{shardCost}$ | `int` | `2–9` | Number of `ley_shard` items consumed for the upgrade. |

**Output Range:** Bounded `[2, 9]` shards over valid inputs (`s_cur < 3`). Min `2` (Rank I of base-2 enchantment); max `9` (Rank III of base-3 enchantment). Total shards to max one `C_base = 2` enchant (`I→III`) = `2 + 4 + 6 = 12`; `C_base = 3` = `3 + 6 + 9 = 18`.

**Worked Example:** Upgrading `Hearthwood Hoe` with `Multi-Harvest` from Rank I ($s_{\text{cur}} = 1$) to Rank II ($C_{\text{base}} = 3$):
$$\text{shardCost} = 3 \cdot (1 + 1) = 6\text{ Ley Crystal Shards} + 2\text{ Starberry/Sunberry catalysts}$$

---

## 5. TypeScript Data Model & Architecture Contracts

Designed to extend `src/core/types.ts`, `src/core/events.ts`, and `src/net/NetTypes.ts` with zero breaking changes to Phase 1.

```ts
// ─── Extensions to src/core/types.ts ─────────────────────────────────────────

export type ToolKind = 'fishing_rod' | 'lantern' | 'basket' | 'hoe' | 'watering_can';

export type CropId = 'sunwheat' | 'glowcap' | 'starberry' | 'mist_lotus';

export type SpellId =
  | 'raincloud'
  | 'blink'
  | 'fireball'
  | 'lantern_wisp'
  | 'rapid_bloom'
  | 'frost_nova';

export type EnchantmentId =
  | 'auto_replant'
  | 'infinite_water'
  | 'lucky_catch'
  | 'ley_siphon'
  | 'multi_harvest';

export interface EnchantmentStack {
  id: EnchantmentId;
  stacks: number; // 1..3
}

// Add to ProceduralItem:
//   toolKind?: ToolKind;
//   waterCharges?: number;
//   maxWaterCharges?: number;
//   seedCropId?: CropId;
//   enchantments?: EnchantmentStack[];
//   cooked?: boolean;

// Add to PropKind: 'enchanting_table'
// Add to TileKind (or overlay): 'frozen_water'

export interface FarmPlotState {
  key: string;                 // `${wx},${wz}` integer tile key
  wx: number;
  wz: number;
  originalKind: TileKind;      // restored if dry empty plot decays
  moistureTimer: number;       // seconds remaining; >0 means watered
  cropId: CropId | null;
  stageProgress: number;       // 0..3 continuous; Math.floor() = visual stage 0..3
  plantedBy: string;
}

export interface TempTileEffect {
  key: string;
  wx: number;
  wz: number;
  kind: 'frozen_water' | 'scorched_sparkle';
  originalKind: TileKind;
  expiresAt: number;           // elapsed world seconds
}

export interface SpellState {
  activeSpell: SpellId;
  cooldowns: Record<SpellId, number>; // remaining seconds
  wispExpiresAt: number;
}

// Add to PlayerState:
//   mana: number;
//   maxMana: number; // 100
```

```ts
// ─── Static Lookup Tables (src/gameplay/Phase2Data.ts) ───────────────────────

export interface CropDef {
  id: CropId;
  name: string;
  seedKey: string;
  harvestKey: string;
  baseStageSeconds: number;
  favoredBiome: BiomeId;
  favoredPhases: readonly TimePhase[];
  defaultTags: readonly ModifierTag[];
  baseValue: number;
}

export interface SpellDef {
  id: SpellId;
  name: string;
  manaCost: number;
  cooldown: number;
  range: number;
  radius: number;
}

export interface EnchantmentDef {
  id: EnchantmentId;
  name: string;
  eligibleTools: readonly ToolKind[];
  maxStacks: number;
  baseShards: number;
  catalystKeys: readonly string[];
  auraColor: string;
}
```

### EventBus & Multiplayer Delta Extensions

| Event / Delta | Payload | Purpose |
|---|---|---|
| `'farm:plotUpdated'` | `{ plot: FarmPlotState }` | Triggers chunk soil/crop mesh update & `LocalNetSession` sync. |
| `'farm:harvested'` | `{ cropId: CropId; items: ProceduralItem[]; wx: number; wz: number }` | Audio/particle burst + Codex check. |
| `'spell:cast'` | `{ spellId: SpellId; x: number; z: number; targetX: number; targetZ: number }` | VFX, SFX, and Phase 3 broadcast. |
| `'tool:enchanted'` | `{ tool: ProceduralItem; enchantment: EnchantmentId; stacks: number }` | Updates tool aura, HUD badge, and fanfare. |
| `NetTypes.TileDelta` | Add optional `plot?: FarmPlotState` and `tempExpiresAt?: number` | Keeps farm plots and Frost Nova ice synchronized in Phase 3 WebSocket mode. |

---

## 6. Feedback Loops, Tuning & Edge Cases

| Loop / Risk | Type | Mitigation / Tuning Lever |
|---|---|---|
| **Rapid Bloom + Mana Regen spam** | Positive (fast harvest loop) | `Rapid Bloom` costs `30` mana with `8s` cooldown (`3x3` only). Even at max waystone+Mistwood regen (`8.1/s`), 1 stage takes `~3.7s` of mana + `8s` cooldown, keeping manual watering & biome planting rewarding. |
| **Multi-Harvest + Auto-Replant compounding** | Positive (exponentiates seed/crop yield) | `Multi-Harvest` caps at `3` stacks (`105%` = `+1` guaranteed crop at Rank III, never exponential) and does not multiply seeds on `Auto-Replant` procs. |
| **Infinite-Water Can vs. Raincloud Summon** | Redundancy risk | `Infinite-Water` stays local (`1x1 → 3x3` at Rank III) and requires walking to plots; `Raincloud Summon` casts at `8m` range (`5x5`) while freeing the player to fish or forage. |
| **Frost Nova expiry over deep water** | Soft-lock edge case | On expiry, check `player.state` tile; if `deep_water`, smoothly snap to nearest non-deep-water tile within `6m` with a splash sound and toast. |
| **Fireball cooking loop** | Exploit check | Track `item.cooked = true` on `ProceduralItem` so repeated Fireballs cannot re-cook and stack `+40%` value infinitely. |
| **Stacking signature in `Inventory.ts`** | Existing code hook | Update `Inventory.stackSignature()` only if `cooked` differs (`${item.name}|${item.rarity}|${tags}|${item.cooked ? 1 : 0}`)—tools remain `stackable: false`, so per-tool `enchantments[]` never collide. |
