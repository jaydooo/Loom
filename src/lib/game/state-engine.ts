import { stripVoicePerformanceTags } from "../ai/voice-markup";
import { normalizeStats } from "./checks";
import {
  DEFAULT_ITEM_CATALOG,
  EQUIPMENT_SLOTS,
  inferItemMeta,
  resolveCharacterLoadout,
  resolveProtagonist,
} from "./protagonist";
import {
  EQUIPMENT_SLOT_KEYS,
  isSlotCompatible,
  itemToMeta,
  makeOwnedItemId,
  normalizeClueTags,
  normalizeItemNameKey,
  synthesizeLegacyInventory,
} from "./inventory";
import { CLASSIC_DEFAULT_VOICES } from "./voices";
import { getNodeLineage, resolveActiveWorld } from "./world-lineage";
import type {
  ArtVibeCandidate,
  CastMode,
  CharacterConceptOption,
  CheckRollResult,
  Choice,
  CustomVoiceInput,
  EquipmentSlot,
  EquippedLoadout,
  EquippableItemMeta,
  FailedWhiteCheckRecord,
  FailureReflection,
  GameState,
  OwnedItem,
  SessionZeroMessage,
  StartingRelationship,
  StatePatch,
  Story,
  StoryBlueprint,
  StoryCastSeed,
  StoryNode,
  StoryProtagonistSeed,
  StoryVoice,
  WorldSeedOption,
  WorldToneDials,
} from "./types";

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function createInitialGameState(voices?: StoryVoice[]): GameState {
  const roster = voices && voices.length > 0 ? voices : CLASSIC_DEFAULT_VOICES;
  const stats: Record<string, number> = {};
  for (const voice of roster) {
    stats[voice.id] = clamp(Math.round(voice.startingLevel ?? 5), 1, 8);
  }
  return {
    turn: 1,
    stats,
    inventory: [],
    flags: {},
    relationships: {},
    arcNotes: [],
    failedWhiteChecks: {},
    spentRedChecks: {},
  };
}

export function applyStatePatch(
  prev: GameState,
  patch: StatePatch,
  memorySummary: string,
  nextTurn: number,
  checkOutcome?: {
    checkKey: string;
    result: CheckRollResult;
    failedWhiteRecord?: FailedWhiteCheckRecord;
  },
  voices?: StoryVoice[]
): GameState {
  // Preserve every existing owned item (including legacy duplicates) with stable IDs.
  const baseInv = synthesizeLegacyInventory(prev, {
    defaultCatalog: DEFAULT_ITEM_CATALOG,
    inferMeta: inferItemMeta,
  });
  const items: OwnedItem[] = baseInv.items.map((item) => ({
    ...item,
    ...(item.statBonuses ? { statBonuses: { ...item.statBonuses } } : {}),
    ...(item.clueTags ? { clueTags: [...item.clueTags] } : {}),
  }));
  const existingIds = new Set<string>(items.map((item) => item.id));
  const equippedItemIds: EquippedLoadout = { ...baseInv.equippedItemIds };
  const itemCatalog: Record<string, EquippableItemMeta> = {
    ...(prev.itemCatalog ?? {}),
  };

  // Keep a 1-to-1 consumable pool of itemDetails for added/enriched items.
  const unusedDetails: EquippableItemMeta[] = (patch.itemDetails ?? []).map((d) => ({
    ...d,
    name: d.name.trim(),
    ...(d.clueTags ? { clueTags: normalizeClueTags(d.clueTags) } : {}),
  }));
  const consumeDetailForName = (name: string): EquippableItemMeta | undefined => {
    const key = normalizeItemNameKey(name);
    const idx = unusedDetails.findIndex(
      (d) => normalizeItemNameKey(d.name) === key
    );
    if (idx === -1) return undefined;
    return unusedDetails.splice(idx, 1)[0];
  };

  const newlyAddedInPatch: OwnedItem[] = [];

  // Structured additions always create distinct owned items.
  for (let i = 0; i < (patch.addItems ?? []).length; i += 1) {
    const raw = patch.addItems![i];
    const clean = raw.name?.trim();
    if (!clean) continue;
    const id =
      raw.id && !existingIds.has(raw.id)
        ? (existingIds.add(raw.id), raw.id)
        : makeOwnedItemId(clean, raw.slot, `t${nextTurn}-additem-${i}`, existingIds);
    const clueTags = normalizeClueTags(raw.clueTags);
    const created: OwnedItem = {
      id,
      name: clean,
      slot: raw.slot,
      description: raw.description,
      visualDetail: raw.visualDetail,
      ...(raw.statBonuses && Object.keys(raw.statBonuses).length > 0
        ? { statBonuses: { ...raw.statBonuses } }
        : {}),
      ...(clueTags.length > 0 ? { clueTags } : {}),
      source: raw.source ?? `turn-${nextTurn}`,
    };
    items.push(created);
    newlyAddedInPatch.push(created);
    itemCatalog[clean] = itemToMeta(created);
  }

  // Name-based additions represent genuine newly acquired items (even if sharing a display name).
  for (let i = 0; i < (patch.addInventory ?? []).length; i += 1) {
    const clean = patch.addInventory![i]?.trim();
    if (!clean) continue;
    const detail = consumeDetailForName(clean);
    const fallbackMeta = DEFAULT_ITEM_CATALOG[clean] ?? inferItemMeta(clean);
    const slot = detail?.slot ?? fallbackMeta.slot;
    const statBonuses = detail?.statBonuses ?? fallbackMeta.statBonuses;
    const clueTags = normalizeClueTags([
      ...(fallbackMeta.clueTags ?? []),
      ...(detail?.clueTags ?? []),
    ]);
    const created: OwnedItem = {
      id: makeOwnedItemId(clean, slot, `t${nextTurn}-inv-${i}`, existingIds),
      name: clean,
      slot,
      description: detail?.description?.trim() || fallbackMeta.description,
      visualDetail: detail?.visualDetail?.trim() || fallbackMeta.visualDetail,
      ...(statBonuses && Object.keys(statBonuses).length > 0
        ? { statBonuses: { ...statBonuses } }
        : {}),
      ...(clueTags.length > 0 ? { clueTags } : {}),
      source: `turn-${nextTurn}`,
    };
    items.push(created);
    newlyAddedInPatch.push(created);
    itemCatalog[clean] = itemToMeta(created);
  }

  // Unconsumed itemDetails enrich existing items in place without adding duplicates.
  for (const detail of unusedDetails) {
    if (!detail.name) continue;
    const key = normalizeItemNameKey(detail.name);
    const equippedIdInSlot = equippedItemIds[detail.slot];
    const target =
      (equippedIdInSlot
        ? items.find(
            (i) =>
              i.id === equippedIdInSlot &&
              normalizeItemNameKey(i.name) === key
          )
        : undefined) ??
      items.find(
        (i) =>
          normalizeItemNameKey(i.name) === key &&
          isSlotCompatible(i.slot, detail.slot)
      ) ??
      items.find((i) => normalizeItemNameKey(i.name) === key);
    if (target) {
      if (detail.description?.trim()) target.description = detail.description.trim();
      if (detail.visualDetail?.trim()) target.visualDetail = detail.visualDetail.trim();
      if (detail.statBonuses && Object.keys(detail.statBonuses).length > 0) {
        target.statBonuses = { ...detail.statBonuses };
      }
      if (detail.clueTags && detail.clueTags.length > 0) {
        target.clueTags = normalizeClueTags([
          ...(target.clueTags ?? []),
          ...detail.clueTags,
        ]);
      }
      itemCatalog[target.name] = itemToMeta(target);
    } else {
      itemCatalog[detail.name] = { ...detail };
    }
  }

  // Apply explicit equip changes, resolving newly added items first, then owned ID/name.
  // Replacing an equipped item keeps the previous item in `items` (in Pack).
  if (patch.equipChanges) {
    for (const [slotKey, rawItem] of Object.entries(patch.equipChanges) as Array<
      [EquipmentSlot, string | null | undefined]
    >) {
      if (rawItem === undefined) continue;
      if (rawItem === null || rawItem.trim() === "") {
        equippedItemIds[slotKey] = null;
        continue;
      }
      const cleanToken = rawItem.trim();
      const nameKey = normalizeItemNameKey(cleanToken);
      let target =
        items.find((i) => i.id === cleanToken) ??
        newlyAddedInPatch.find(
          (i) =>
            normalizeItemNameKey(i.name) === nameKey &&
            isSlotCompatible(i.slot, slotKey)
        ) ??
        newlyAddedInPatch.find((i) => normalizeItemNameKey(i.name) === nameKey) ??
        items.find(
          (i) =>
            normalizeItemNameKey(i.name) === nameKey &&
            isSlotCompatible(i.slot, slotKey)
        ) ??
        items.find((i) => normalizeItemNameKey(i.name) === nameKey);

      if (!target) {
        const fallbackMeta = itemCatalog[cleanToken] ?? DEFAULT_ITEM_CATALOG[cleanToken] ?? inferItemMeta(cleanToken);
        const clueTags = normalizeClueTags(fallbackMeta.clueTags);
        target = {
          id: makeOwnedItemId(cleanToken, slotKey, `t${nextTurn}-eq-${slotKey}`, existingIds),
          name: cleanToken,
          slot: isSlotCompatible(fallbackMeta.slot, slotKey) ? fallbackMeta.slot : slotKey,
          description: fallbackMeta.description,
          visualDetail: fallbackMeta.visualDetail,
          ...(fallbackMeta.statBonuses && Object.keys(fallbackMeta.statBonuses).length > 0
            ? { statBonuses: { ...fallbackMeta.statBonuses } }
            : {}),
          ...(clueTags.length > 0 ? { clueTags } : {}),
          source: `turn-${nextTurn}`,
        };
        items.push(target);
        itemCatalog[cleanToken] = itemToMeta(target);
      }

      // Ensure a single item cannot occupy two slots at once.
      for (const other of EQUIPMENT_SLOTS) {
        if (other.slot !== slotKey && equippedItemIds[other.slot] === target.id) {
          equippedItemIds[other.slot] = null;
        }
      }
      equippedItemIds[slotKey] = target.id;
    }
  }

  // Exact ID removals.
  const removeIds = new Set<string>(patch.removeItemIds ?? []);
  if (removeIds.size > 0) {
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (removeIds.has(items[i].id)) {
        const [removed] = items.splice(i, 1);
        for (const slotMeta of EQUIPMENT_SLOTS) {
          if (equippedItemIds[slotMeta.slot] === removed.id) {
            equippedItemIds[slotMeta.slot] = null;
          }
        }
      }
    }
  }

  // Name-based removals remove ONE matching copy (preferring an unequipped copy if duplicates exist).
  for (const rawName of patch.removeInventory ?? []) {
    const clean = rawName?.trim();
    if (!clean) continue;
    const key = normalizeItemNameKey(clean);
    const equippedSet = new Set(
      Object.values(equippedItemIds).filter((v): v is string => Boolean(v))
    );
    let removeIdx = items.findIndex(
      (i) => normalizeItemNameKey(i.name) === key && !equippedSet.has(i.id)
    );
    if (removeIdx === -1) {
      removeIdx = items.findIndex((i) => normalizeItemNameKey(i.name) === key);
    }
    if (removeIdx !== -1) {
      const [removed] = items.splice(removeIdx, 1);
      for (const slotMeta of EQUIPMENT_SLOTS) {
        if (equippedItemIds[slotMeta.slot] === removed.id) {
          equippedItemIds[slotMeta.slot] = null;
        }
      }
    }
  }

  // Rebuild backward-compatible display-name mirrors.
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const equipped: EquippedLoadout = {};
  let hasAnyEquipped = false;
  for (const slot of EQUIPMENT_SLOT_KEYS) {
    const id = equippedItemIds[slot] ?? null;
    const item = id ? itemsById.get(id) : undefined;
    equipped[slot] = item ? item.name : null;
    if (item) {
      hasAnyEquipped = true;
      itemCatalog[item.name] = itemToMeta(item);
    }
  }
  const hasEquippedState =
    hasAnyEquipped ||
    Boolean(prev.equipped) ||
    Boolean(prev.equippedItemIds) ||
    Boolean(patch.equipChanges);

  const conditionNote =
    patch.conditionNote?.trim() || prev.conditionNote;

  const flags = { ...prev.flags, ...(patch.setFlags ?? {}) };

  const relationships = { ...prev.relationships };
  for (const entry of patch.relationshipDeltas ?? []) {
    const current = relationships[entry.characterId] ?? { score: 0, note: "" };
    relationships[entry.characterId] = {
      score: clamp(current.score + entry.delta, -5, 5),
      note: entry.note?.trim() || current.note,
    };
  }

  const prevStats = normalizeStats(prev.stats, voices);
  const stats: Record<string, number> = { ...prevStats };
  for (const [statId, delta] of Object.entries(patch.statDeltas ?? {})) {
    if (typeof delta === "number" && Number.isFinite(delta)) {
      stats[statId] = clamp((stats[statId] ?? 5) + Math.round(delta), 0, 10);
    }
  }

  const failedWhiteChecks = { ...(prev.failedWhiteChecks ?? {}) };
  const spentRedChecks = { ...(prev.spentRedChecks ?? {}) };

  if (checkOutcome) {
    const { checkKey, result, failedWhiteRecord } = checkOutcome;
    if (result.kind === "white") {
      if (result.passed) {
        delete failedWhiteChecks[checkKey];
      } else if (failedWhiteRecord) {
        failedWhiteChecks[checkKey] = failedWhiteRecord;
      } else {
        const prevRec = failedWhiteChecks[checkKey];
        failedWhiteChecks[checkKey] = {
          rulesVersion: 2,
          failedAtTurn: nextTurn,
          attemptCount: (prevRec?.attemptCount ?? 0) + 1,
          statAtFail: prevStats[result.stat],
          effectiveStatAtFail: prevStats[result.stat],
          inventoryCountAtFail: items.length,
          ownedItemIdsAtFail: baseInv.items.map((item) => item.id).sort(),
          relevantCluesAtFail: [],
          expectedClueTags: [],
        };
      }
    } else if (result.kind === "red") {
      spentRedChecks[checkKey] = true;
    }
  }

  const arcNotes = [...prev.arcNotes];
  const trimmedSummary = memorySummary.trim();
  if (trimmedSummary) {
    arcNotes.push(`T${nextTurn}: ${trimmedSummary}`);
  }
  const boundedNotes = arcNotes.slice(-10);

  return {
    turn: nextTurn,
    stats,
    inventory: items.map((item) => item.name),
    items,
    equippedItemIds,
    flags,
    relationships,
    arcNotes: boundedNotes,
    failedWhiteChecks,
    spentRedChecks,
    ...(hasEquippedState ? { equipped } : {}),
    ...(Object.keys(itemCatalog).length > 0 ? { itemCatalog } : {}),
    ...(conditionNote ? { conditionNote } : {}),
  };
}

export function getLineageNodes(
  story: Story,
  targetNodeId: string
): StoryNode[] {
  return getNodeLineage(story, targetNodeId);
}

export const NARRATIVE_SYSTEM_PROMPT = `You are the Story Director for "Loom", a sharp, literary CYOA / semi-visual novel inspired by Disco Elysium and Citizen Sleeper.

Format and pacing rules:
- Write crisp, tactile, interactive beats — NEVER passive walls of text.
- Narration should be 2–4 evocative sentences (roughly 55–95 words) grounded in physical detail and immediate tension.
- Dialogue should contain 1–3 incisive lines spoken by specific character IDs with fitting expressions: neutral, warm, tense, shocked, amused, guarded.
- Include 1–2 brief passive innerVoices (using ONLY exact voice IDs from this story's bespoke Inner Voices list; difficulty: Trivial | Easy | Medium | Challenging | Hard | Legendary; outcome: Success | Failure). Each voice should speak in its own distinct cadence, obsession, and emotional register tailored to this world — never default to generic RPG stats.
- Always present 2 to 4 genuinely distinct choices (never filler!). Each choice should represent a meaningful shift in approach, risk, tone, alliance, or resource use.
- Keep check kind, retry rules, costs of failure and locked paths private. Never append annotations about dice, odds, repeatability or future eligibility to choice labels. Set difficulty independently of whether the action can be repeated.
- Track continuity faithfully using this story's voice stats (via statDeltas array entries), inventory items, story flags, and character relationship scores.
- Only introduce a new character or location when the narrative truly warrants it; otherwise reuse existing characterId and locationId values so visual transitions remain instant and consistent.
- Never repeat the exact wording of the previous scene. Advance the stakes every turn.`;

export const DEFAULT_WORLD_TONE_DIALS: WorldToneDials = {
  pacing: "balanced",
  darkness: "gritty-noir",
  proseStyle: "literary-disco",
  openingStyle: "in-media-res",
};

const PACING_GUIDE: Record<WorldToneDials["pacing"], string> = {
  "slow-burn": "Slow-burn atmospheric tension; linger on sensory texture, glances, and quiet dread.",
  balanced: "Balanced pacing combining crisp physical atmosphere with purposeful forward stakes.",
  "tight-thriller": "Tight thriller velocity; every beat cuts straight into pressure, leverage, or danger.",
};

const DARKNESS_GUIDE: Record<WorldToneDials["darkness"], string> = {
  grounded: "Grounded realism with real emotional stakes and measured violence.",
  "gritty-noir": "Gritty noir morality, compromised motives, wet shadows, and sharp gallows wit.",
  bleak: "Bleak, heavy literary darkness where mercy is costly and safety is temporary.",
  "mature-unfiltered": "Unflinching mature dark fiction honoring adult themes and brutal honesty without moralizing.",
};

const PROSE_GUIDE: Record<WorldToneDials["proseStyle"], string> = {
  "literary-disco": "Literary Disco-Elysium cadence: wry, hyper-specific, psychological, aching beneath dry humor.",
  cinematic: "Cinematic camera-eye prose: vivid spatial framing, lighting, sound, and clean momentum.",
  "spare-pulp": "Spare hard-boiled pulp: short punching sentences, concrete nouns, zero excess ornament.",
  poetic: "Lyrical poetic prose: strange haunting metaphors grounded in tactile physical objects.",
};

const OPENING_GUIDE: Record<WorldToneDials["openingStyle"], string> = {
  "in-media-res": "Open mid-crisis with something already cracking, ringing, bleeding, or going wrong.",
  "quiet-arrival": "Open on an uneasy arrival where a subtle wrong detail fractures the calm.",
  interrogation: "Open inside a tense face-to-face questioning or confrontation with high subtext.",
  "waking-lost": "Open disoriented in an unfamiliar moment with sensory fragments piecing reality together.",
};

export function formatToneDialsDirective(dials?: WorldToneDials): string {
  if (!dials) return "";
  return [
    `Pacing: ${PACING_GUIDE[dials.pacing]}`,
    `Intensity: ${DARKNESS_GUIDE[dials.darkness]}`,
    `Prose: ${PROSE_GUIDE[dials.proseStyle]}`,
    `Opening Energy: ${OPENING_GUIDE[dials.openingStyle]}`,
  ].join(" ");
}

function formatEquippedSummary(equipped?: Partial<EquippedLoadout>): string {
  if (!equipped) return "";
  const entries: string[] = [];
  for (const slot of EQUIPMENT_SLOT_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(equipped, slot)) continue;
    const raw = equipped[slot];
    if (raw === undefined) continue;
    const clean = raw?.trim() ?? "";
    entries.push(
      clean
        ? `${slot}="${clean}"`
        : `${slot}=NONE (explicitly bare — do not add)`
    );
  }
  return entries.join(", ");
}

export interface OpeningPromptInput {
  title: string;
  genre: string;
  premise: string;
  artStyle: string;
  customVoices?: CustomVoiceInput[];
  openingHook?: string;
  directorNotes?: string;
  toneDials?: WorldToneDials;
  castMode?: CastMode;
  protagonistSeed?: StoryProtagonistSeed;
  castSeeds?: StoryCastSeed[];
  blueprint?: StoryBlueprint;
}

export interface BlueprintPromptInput {
  title: string;
  genre: string;
  premise: string;
  artStyle: string;
  openingHook?: string;
  directorNotes?: string;
  toneDials?: WorldToneDials;
  castMode?: CastMode;
  protagonistSeed?: StoryProtagonistSeed;
  castSeeds?: StoryCastSeed[];
  customVoices?: CustomVoiceInput[];
  existingBlueprint?: StoryBlueprint;
  refinementNote?: string;
  rerollSection?: "all" | "protagonist" | "cast" | "voices" | "hook";
}

export interface SessionZeroChatInput {
  messages: SessionZeroMessage[];
  title: string;
  genre: string;
  premise: string;
  artStyle: string;
  openingHook?: string;
  directorNotes?: string;
  toneDials?: WorldToneDials;
  castMode?: CastMode;
  protagonistSeed?: StoryProtagonistSeed;
  castSeeds?: StoryCastSeed[];
  customVoices?: CustomVoiceInput[];
  existingBlueprint?: StoryBlueprint;
}

export function relationshipToStartingScore(
  rel?: StartingRelationship
): number {
  switch (rel) {
    case "devoted":
      return 3;
    case "ally":
      return 2;
    case "rival":
      return -2;
    case "complicated":
      return -1;
    default:
      return 0;
  }
}

export interface WorldPitchInput {
  prompt: string;
  surpriseMe: boolean;
  messages: SessionZeroMessage[];
  currentSeeds?: WorldSeedOption[];
  selectedSeedId?: string;
}

export interface CharacterPitchInput {
  selectedWorld: WorldSeedOption;
  prompt: string;
  surpriseMe: boolean;
  messages: SessionZeroMessage[];
  currentCharacters?: CharacterConceptOption[];
  selectedCharacterId?: string;
}

function randomCreativeNonce(): string {
  return Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, "0");
}

export interface ArtVibesInput {
  title: string;
  genre: string;
  premise: string;
  locationName?: string;
  locationDescription?: string;
  userNote?: string;
  likedCandidate?: ArtVibeCandidate;
  count?: number;
}

export function buildArtVibesPrompt(input: ArtVibesInput): string {
  const lines: string[] = [
    `You are the Art Director for Loom, a literary CYOA / semi-visual novel. Propose EXACTLY 3 vivid, cohesive visual style directions that will govern every scene backdrop and character portrait in this story.`,
    ``,
    `STORY CONTEXT:`,
    `- Title: ${input.title || "Untitled Story"}`,
    `- Genre: ${input.genre || "Literary Fiction"}`,
    `- Premise: ${input.premise || "An atmospheric narrative world."}`,
    input.locationName ? `- Opening Location: ${input.locationName} — ${input.locationDescription || ""}` : "",
  ];

  if (input.likedCandidate) {
    lines.push(
      ``,
      `MODE: "MORE LIKE THIS" VARIATIONS`,
      `The player liked this visual direction:`,
      `- Name: ${input.likedCandidate.name}`,
      `- Style Prompt: ${input.likedCandidate.artStyle}`,
      `- Tagline: ${input.likedCandidate.tagline}`,
      `Invent 3 nuanced variations that preserve its core medium while shifting lighting temperature, contrast, texture weight, or accent palette.`
    );
  } else if (input.userNote?.trim()) {
    lines.push(
      ``,
      `PLAYER VISUAL DIRECTION: "${input.userNote.trim()}"`,
      `Invent 3 sharply distinct visual takes interpreting the player's direction for this specific world.`
    );
  } else {
    lines.push(
      ``,
      `MODE: DISTINCT VISUAL EXPLORATION`,
      `Random Creative Seed: ${randomCreativeNonce()}`,
      `Invent 3 strikingly different art directions (for example: impasto chiaroscuro oil, ink wash & watercolor, 35mm neo-noir film still, woodcut & tarnished gold, ligne claire painted sci-fi, dark cel-shaded anime, charcoal & terracotta sketch) suited to this world's mood.`
    );
  }

  lines.push(
    ``,
    `Return gmReply (1–2 crisp Art Director sentences) and EXACTLY 3 candidates with: kebab-case id, evocative 2–4 word name, 1-sentence tagline, concrete 20–45 word artStyle prompt (mention medium, lighting, brushwork/linework, color grading, and texture), and exactly 4 muted hex colors in palette.`
  );
  return lines.filter(Boolean).join("\n");
}

export function buildWorldPitchPrompt(input: WorldPitchInput): string {
  const isSurprise = input.surpriseMe || !input.prompt.trim();
  const hasExisting = Boolean(input.currentSeeds && input.currentSeeds.length > 0);
  const selectedSeed = hasExisting && input.selectedSeedId
    ? input.currentSeeds!.find((s) => s.id === input.selectedSeedId)
    : undefined;

  const lines: string[] = [
    `You are the imaginative tabletop Game Master opening Session Zero for Loom, a literary CYOA / semi-visual novel inspired by Disco Elysium and Citizen Sleeper.`,
    `Your job right now is to pitch EXACTLY 5 distinct, atmospheric, un-clichéd story worlds (never generic fantasy slop) and converse naturally with the player.`,
  ];

  if (isSurprise) {
    lines.push(
      `MODE: SURPRISE ME — full creative freedom!`,
      `Random Creative Seed: ${randomCreativeNonce()}`,
      `Craft 5 wildly different, richly original worlds across distinct genres (mix from coastal noir, weird western, gothic occult, deep-space dread, decadent clockwork intrigue, rainy 1970s espionage, sunken heist, surreal night train, humid crime pulp, polar station mystery, alchemical academy, desert salvage, etc.).`
    );
  } else if (hasExisting && selectedSeed) {
    lines.push(
      `MODE: ELABORATE / REFINE SELECTED WORLD`,
      `Selected seed to refine: ${selectedSeed.id} ("${selectedSeed.title}")`,
      `Current 5 Seeds JSON: ${JSON.stringify(input.currentSeeds)}`,
      `If the player asks for 5 totally new worlds, replace all 5 seeds freshly. Otherwise, refine "${selectedSeed.id}" in place to honor the player's latest direction while keeping the other 4 seeds intact (set selectedSeedId to "${selectedSeed.id}").`
    );
  } else {
    lines.push(
      `MODE: SPARK TO 5 WORLDS`,
      `Player spark: "${input.prompt.trim()}"`,
      `Craft 5 sharply distinct interpretations/angles built around the player's spark (whether it was two words or a full paragraph). Vary tone, setting scale, and opening tension across the 5 seeds.`
    );
  }

  if (input.messages.length > 0) {
    lines.push(
      ``,
      `RECENT CONVERSATION:`,
      ...input.messages.slice(-10).map((m) =>
        m.role === "user" ? `PLAYER: ${m.text}` : `GM: ${m.text}`
      )
    );
  }

  lines.push(
    ``,
    `REQUIREMENTS:`,
    `- Return EXACTLY 5 items in "seeds".`,
    `- Keep every field crisp and compact (1–2 short sentences max per text field, ~15–35 words for visual prompts) so responses return quickly and cleanly.`,
    `- Each seed needs: kebab-case id, evocative title, 2–4 word genre, crisp 2-sentence pitch, concrete 2-sentence openingHook, locationName, locationDescription, oil-painting locationVisualPrompt, muted impasto hex moodColor, artStyle, tone dials (pacing, darkness, proseStyle, openingStyle), and a concise directorNotes line (or "").`,
    `- gmReply: 2–3 sharp, inviting tabletop GM sentences reacting directly to the player (no walls of text), ending with a quick prompt to pick or elaborate.`,
    `- quickReplies: 2–3 clickable player reply sparks, each under 14 words.`
  );

  return lines.join("\n");
}

export function buildCharacterPitchPrompt(input: CharacterPitchInput): string {
  const w = input.selectedWorld;
  const isSurprise = input.surpriseMe || !input.prompt.trim();
  const hasExisting = Boolean(
    input.currentCharacters && input.currentCharacters.length > 0
  );
  const selectedChar = hasExisting && input.selectedCharacterId
    ? input.currentCharacters!.find((c) => c.id === input.selectedCharacterId)
    : undefined;

  const lines: string[] = [
    `You are the collaborative tabletop Game Master in Act 2 of Session Zero for Loom (a literary CYOA inspired by Disco Elysium).`,
    `The player has chosen their world. Now pitch EXACTLY 5 deeply playable, flawed, sharply distinct protagonist concepts native to this exact world.`,
    ``,
    `CHOSEN WORLD:`,
    `- Title: ${w.title}`,
    `- Genre: ${w.genre}`,
    `- Pitch: ${w.pitch}`,
    `- Opening Hook: ${w.openingHook}`,
    `- Opening Location: ${w.locationName} — ${w.locationDescription}`,
    `- Tone Dials: ${formatToneDialsDirective(w.toneDials)}`,
  ];

  if (isSurprise) {
    lines.push(
      ``,
      `MODE: SURPRISE ME — full creative freedom!`,
      `Random Creative Seed: ${randomCreativeNonce()}`,
      `Invent 5 radically different people (varied age, class, occupation, flaws, silhouettes, and moral compromises) who each create a totally different way to play Turn 1.`
    );
  } else if (hasExisting && selectedChar) {
    lines.push(
      ``,
      `MODE: ELABORATE / REFINE SELECTED CHARACTER`,
      `Selected character to refine: ${selectedChar.id} ("${selectedChar.name}")`,
      `Current 5 Characters JSON: ${JSON.stringify(input.currentCharacters)}`,
      `If the player asks for 5 totally new characters, replace all 5 freshly. Otherwise, refine "${selectedChar.id}" in place to honor the player's latest direction while keeping the other 4 intact (set selectedCharacterId to "${selectedChar.id}").`
    );
  } else {
    lines.push(
      ``,
      `MODE: SPARK TO 5 CHARACTERS`,
      `Player character spark: "${input.prompt.trim()}"`,
      `Craft 5 sharply distinct takes honoring the player's spark inside "${w.title}".`
    );
  }

  if (input.messages.length > 0) {
    lines.push(
      ``,
      `RECENT CONVERSATION:`,
      ...input.messages.slice(-10).map((m) =>
        m.role === "user" ? `PLAYER: ${m.text}` : `GM: ${m.text}`
      )
    );
  }

  lines.push(
    ``,
    `REQUIREMENTS:`,
    `- Return EXACTLY 5 items in "characters".`,
    `- Keep every field crisp and compact (1–2 short sentences max per text field, ~15–35 words for visual prompts) so responses return quickly and cleanly.`,
    `- Each character needs: kebab-case id, evocative name, archetype, short flaw (2–5 words), vivid appearance (1–2 sentences), full-body impasto oil visualPrompt, conditionNote, goalOrSecret, startingEquipped entries for all 6 slots (head, outerwear, outfit, accessory, leftHand, rightHand — use "" if empty/bare), and EXACTLY 4 bespoke Disco-Elysium-style inner voices whose startingLevel values sum to 18–22 (max 24; each level 1–8; distinct muted impasto hex colors; each with a premise-grounded surrealist psychological "visualPrompt" — fractured silhouette or symbolic apparition against dark obsidian ground, zero text/letters).`,
    `- gmReply: 2–3 sharp, evocative GM sentences presenting or refining the cast, ending with a short prompt to pick one or tweak them.`,
    `- quickReplies: 2–3 clickable player reply sparks, each under 14 words.`
  );

  return lines.join("\n");
}

export function buildSessionZeroPrompt(input: SessionZeroChatInput): string {
  const bp = input.existingBlueprint;
  const dials = input.toneDials ?? bp?.toneDials ?? DEFAULT_WORLD_TONE_DIALS;
  const castMode: CastMode = input.castMode ?? bp?.castMode ?? "gm-auto";
  const eqSummary = formatEquippedSummary(
    bp?.protagonist.startingEquipped ?? input.protagonistSeed?.startingEquipped
  );
  const voiceList =
    bp?.voices && bp.voices.length > 0
      ? bp.voices
      : (input.customVoices ?? []).map((v) => ({
          name: v.name,
          persona: v.persona ?? "",
          color: v.color ?? "",
          startingLevel: v.startingLevel ?? 5,
        }));
  const castList =
    bp?.cast && bp.cast.length > 0
      ? bp.cast
      : input.castSeeds ?? [];

  const lines: string[] = [
    `You are the collaborative tabletop Game Master running a live, multi-turn "Session Zero" for Loom (a literary CYOA / semi-visual novel inspired by Disco Elysium and Citizen Sleeper).`,
    `As you converse with the player, you BOTH reply naturally as a sharp creative GM AND live-update the structured story folio returned alongside your reply.`,
    ``,
    `CURRENT FOLIO SNAPSHOT:`,
    `- Title: ${input.title.trim() || "(untitled — suggest one if helpful)"}`,
    `- Genre & Tone: ${input.genre.trim() || "(open — suggest one if helpful)"}`,
    `- Art Style: ${input.artStyle}`,
    `- Premise: ${input.premise.trim() || "(blank canvas — pitch something vivid if helpful)"}`,
    `- Tone Dials: ${formatToneDialsDirective(dials)}`,
    `- Opening Hook: ${input.openingHook?.trim() || bp?.openingHook || "(not locked yet)"}`,
    input.directorNotes?.trim() || bp?.directorNotes
      ? `- Director Notes & Boundaries: ${(input.directorNotes?.trim() || bp?.directorNotes || "").trim()}`
      : "",
    `- Location: ${bp?.location ? `${bp.location.name} (${bp.location.description})` : "(draft one)"}`,
    `- Protagonist: name="${bp?.protagonist.name || input.protagonistSeed?.name || ""}", archetype="${bp?.protagonist.archetype || input.protagonistSeed?.archetype || ""}", flaw="${bp?.protagonist.flaw || input.protagonistSeed?.flaw || ""}", appearance="${bp?.protagonist.appearance || input.protagonistSeed?.appearance || ""}", secret="${bp?.protagonist.goalOrSecret || input.protagonistSeed?.goalOrSecret || ""}", condition="${bp?.protagonist.conditionNote || input.protagonistSeed?.conditionNote || ""}"`,
    `- Starting Equipment Slots: ${eqSummary || "(suggest evocative items for head/outerwear/outfit/accessory/leftHand/rightHand)"}`,
    `- Cast Mode: ${castMode === "gm-auto" ? "gm-auto (GM introduces cast organically as story unfolds)" : "custom (player curates starting NPCs)"}`,
    castList.length > 0
      ? `- Current Cast:\n${castList.map((c) => `  * ${c.name} (${c.role || "contact"}) [${c.relationship ?? "stranger"}]${c.bio ? ` — ${c.bio}` : ""}`).join("\n")}`
      : `- Current Cast: (none pinned yet)`,
    voiceList.length > 0
      ? `- Inner Voices (keep levels 1-8):\n${voiceList.map((v) => `  * ${v.name} [lvl ${v.startingLevel ?? 5}]${v.color ? ` (${v.color})` : ""}${v.persona ? ` — ${v.persona}` : ""}`).join("\n")}`
      : `- Inner Voices: (propose 3-5 bespoke Disco-Elysium-style inner voices)`,
    ``,
    `CONVERSATION SO FAR:`,
    ...input.messages.map((m) =>
      m.role === "user" ? `PLAYER: ${m.text}` : `GM: ${m.text}`
    ),
    ``,
    `RULES:`,
    `- gmReply: 2 to 4 vivid, collaborative tabletop GM sentences addressing the player's last message directly, ending with 1 sharp follow-up question.`,
    `- quickReplies: 2 to 3 clickable player reply sparks (each under 14 words) that naturally advance Session Zero.`,
    `- Preserve every field the player already customized unless their message asks to revise it.`,
    `- If Title, Genre, or Premise is blank (or the player asks you to pitch/rename/rewrite), populate titleSuggestion / genreSuggestion / premiseSuggestion; otherwise set them to null.`,
    `- For castMode="gm-auto", leave cast as [] unless the player explicitly asked to invent or pin specific NPCs in chat.`,
    `- Populate protagonist.startingEquipped with entries for head, outerwear, outfit, accessory, leftHand, and rightHand (use "" for bare/empty slots).`,
    `- Keep voices bespoke (3 to 6 voices, startingLevel 1 to 8, muted impasto hex colors), each with a premise-grounded surrealist psychological "visualPrompt" (fractured silhouette or symbolic apparition against dark obsidian void, zero text/letters).`,
    `- patchSummary: one crisp receipt line naming what actually changed in the folio (e.g. "Updated Opening Hook, added Flaw & Outerwear, tuned 4 Inner Voices").`,
  ].filter(Boolean);

  return lines.join("\n");
}

export function buildBlueprintPrompt(input: BlueprintPromptInput): string {
  const lines: string[] = [
    `You are running an interactive "Session Zero" Story Blueprint draft for a CYOA / semi-visual novel.`,
    `Title: ${input.title}`,
    `Genre & Tone: ${input.genre}`,
    `Art Style: ${input.artStyle}`,
    `Premise: ${input.premise}`,
  ];

  if (input.openingHook?.trim()) {
    lines.push(`Player-specified Opening Hook (KEEP): ${input.openingHook.trim()}`);
  }
  if (input.directorNotes?.trim()) {
    lines.push(
      `Director Notes, Tone Rules & Boundaries (RESPECT STRICTLY): ${input.directorNotes.trim()}`
    );
  }

  if (input.protagonistSeed) {
    const p = input.protagonistSeed;
    const parts = [
      p.name ? `name="${p.name}"` : "",
      p.archetype ? `archetype="${p.archetype}"` : "",
      p.appearance ? `appearance="${p.appearance}"` : "",
      p.goalOrSecret ? `goal/secret="${p.goalOrSecret}"` : "",
      p.startingGear?.length
        ? `startingGear=[${p.startingGear.join(", ")}]`
        : "",
    ].filter(Boolean);
    if (parts.length > 0) {
      lines.push(`Player Protagonist Seeds (HONOR THESE): ${parts.join("; ")}`);
    }
  }

  if (input.castSeeds && input.castSeeds.length > 0) {
    lines.push(`Player-defined Cast Seeds (INCLUDE & FLESH OUT ALL):`);
    for (const c of input.castSeeds) {
      lines.push(
        `  * ${c.name}${c.role ? ` (${c.role})` : ""}${c.relationship ? ` [${c.relationship}]` : ""}${c.bio ? ` — ${c.bio}` : ""}`
      );
    }
  }

  if (input.customVoices && input.customVoices.length > 0) {
    lines.push(`Player-defined Inner Voices (KEEP EXACT NAMES):`);
    for (const v of input.customVoices) {
      lines.push(
        `  * ${v.name}${v.persona ? ` — ${v.persona}` : ""}${v.color ? ` (${v.color})` : ""}${v.startingLevel ? ` [lvl ${v.startingLevel}]` : ""}`
      );
    }
  }

  if (input.existingBlueprint && input.rerollSection && input.rerollSection !== "all") {
    lines.push(
      ``,
      `REVISION MODE — ONLY regenerate/re-roll the "${input.rerollSection}" section with a fresh, distinct angle! Keep every other section from the current blueprint verbatim.`,
      `Current Blueprint JSON:`,
      JSON.stringify(input.existingBlueprint)
    );
  } else if (input.existingBlueprint && input.refinementNote?.trim()) {
    lines.push(
      ``,
      `REFINEMENT MODE — Revise the current blueprint to incorporate the player's feedback while keeping everything else cohesive:`,
      `Current Blueprint JSON:`,
      JSON.stringify(input.existingBlueprint)
    );
  }

  if (input.refinementNote?.trim()) {
    lines.push(``, `PLAYER FEEDBACK / DIRECTION: ${input.refinementNote.trim()}`);
  }

  lines.push(
    ``,
    `Return a complete, grounded, atmospheric Story Blueprint:`,
    `- openingHook: 2–3 vivid sentences setting up the exact opening moment and inciting tension.`,
    `- location: 1 starting location (kebab-case id, name, description, moodColor hex, oil-painting visualPrompt).`,
    `- protagonist: name, archetype, appearance, visualPrompt, conditionNote, goalOrSecret, and 3–5 concise startingGear items.`,
    `- cast: 2–3 memorable starting NPCs (kebab-case id, name, role, bio with motive/secret, visualPrompt, accentColor hex, relationship: stranger|ally|rival|complicated).`,
    `- voices: 3–6 bespoke Disco-Elysium-style inner voices invented specifically from this story's premise, themes, and psychology (no generic Insight/Psyche/Resolve/Clout names). For each voice, also craft a "visualPrompt": 15–30 words describing a Disco-Elysium-inspired surrealist psychological portrait (fractured silhouette, anatomical metaphor, or symbolic apparition grounded in the premise, glowing in that voice's color against a dark obsidian void; zero text/letters).`,
    `- gmQuestions: 2–3 sharp Session Zero follow-up questions to let the player steer the story further, each paired with one concrete clickable suggestion.`
  );

  return lines.join("\n");
}

export function buildOpeningPrompt(
  input: OpeningPromptInput,
  enableSkillChecks = true
): string {
  const bp = input.blueprint;
  const voicesToHonor =
    bp?.voices && bp.voices.length > 0 ? bp.voices : input.customVoices;

  const customVoiceInstructions =
    voicesToHonor && voicesToHonor.length > 0
      ? [
          `- Use these EXACT inner voices in the voices array (keeping their names and filling in vivid personas or muted hex colors only where missing):`,
          ...voicesToHonor.map(
            (v) =>
              `  * ${v.name}${v.persona ? ` — ${v.persona}` : ""}${v.color ? ` (color: ${v.color})` : ""}${v.startingLevel ? ` (level: ${v.startingLevel})` : ""}`
          ),
        ]
      : [
          `- Invent 3 to 6 bespoke, genre-fitting Disco-Elysium-style inner voices in the voices array (vary the count naturally based on the story's psychology — e.g. 3 for a tight thriller, 5–6 for a sprawling RPG). Give each a crisp kebab-case id, evocative 1–3 word name tied to the premise, 1-sentence persona describing what it obsesses over, distinct muted impasto hex color, startingLevel (3–6), and a 15–30 word "visualPrompt" describing a surrealist psychological portrait inspired by Disco Elysium (fractured silhouette, anatomical echo, or symbolic apparition rooted in the story premise against dark obsidian canvas; zero text/letters). Do NOT use generic Insight/Psyche/Resolve/Clout names.`,
        ];

  const extraContext: string[] = [];
  const effectiveHook = bp?.openingHook || input.openingHook;
  const effectiveNotes = bp?.directorNotes || input.directorNotes;
  const effectiveToneDials = bp?.toneDials || input.toneDials;
  const effectiveCastMode: CastMode =
    bp?.castMode ??
    input.castMode ??
    ((bp?.cast?.length ?? 0) > 0 || (input.castSeeds?.length ?? 0) > 0
      ? "custom"
      : "gm-auto");
  const effectiveEquipped =
    bp?.protagonist.startingEquipped ?? input.protagonistSeed?.startingEquipped;
  const effectiveFlaw = bp?.protagonist.flaw ?? input.protagonistSeed?.flaw;
  const effectiveTraits = bp?.protagonist.traits ?? input.protagonistSeed?.traits;
  const traitNotes = [
    effectiveTraits?.pronouns ? `pronouns=${effectiveTraits.pronouns}` : "",
    effectiveTraits?.background ? `background=${effectiveTraits.background}` : "",
    effectiveTraits?.vice ? `habit/vice=${effectiveTraits.vice}` : "",
    effectiveTraits?.distinctiveMark &&
    effectiveTraits.distinctiveMark.toLowerCase() !== "none"
      ? `mark=${effectiveTraits.distinctiveMark}`
      : "",
  ]
    .filter(Boolean)
    .join(", ");
  const eqSummary = formatEquippedSummary(effectiveEquipped);

  if (effectiveToneDials) {
    extraContext.push(
      `WORLD & TONE DIALS (OBEY STRICTLY): ${formatToneDialsDirective(effectiveToneDials)}`
    );
  }
  if (effectiveHook?.trim()) {
    extraContext.push(`Opening Situation (HONOR THIS): ${effectiveHook.trim()}`);
  }
  if (effectiveNotes?.trim()) {
    extraContext.push(
      `Director Notes & Boundaries (OBEY STRICTLY): ${effectiveNotes.trim()}`
    );
  }

  if (bp) {
    extraContext.push(
      `LOCKED STORY BLUEPRINT (FOLLOW FAITHFULLY):`,
      `- Location: ${bp.location.id} | ${bp.location.name} — ${bp.location.description}`,
      `- Protagonist: ${bp.protagonist.name} (${bp.protagonist.archetype}). ${bp.protagonist.appearance}${traitNotes ? ` Identity/Details: ${traitNotes}.` : ""}${effectiveFlaw ? ` Core Flaw: ${effectiveFlaw}.` : ""}${bp.protagonist.goalOrSecret ? ` Secret/Goal: ${bp.protagonist.goalOrSecret}.` : ""}${eqSummary ? ` Starting Equipment: ${eqSummary}.` : ""}${bp.protagonist.startingGear.length ? ` Gear: ${bp.protagonist.startingGear.join(", ")}.` : ""}`
    );
    if (bp.cast.length > 0) {
      extraContext.push(
        `- Cast (use exact IDs):`,
        ...bp.cast.map(
          (c) => `  * ${c.id}: ${c.name} (${c.role}) [${c.relationship}] — ${c.bio}`
        )
      );
    } else if (effectiveCastMode === "gm-auto") {
      extraContext.push(
        `- Cast Mode: GM Auto — introduce 2 to 3 organic, memorable starting NPCs naturally in Turn 1.`
      );
    }
  } else {
    if (input.protagonistSeed) {
      const p = input.protagonistSeed;
      const parts = [
        p.name ? `name=${p.name}` : "",
        p.archetype ? `archetype=${p.archetype}` : "",
        p.flaw ? `flaw=${p.flaw}` : "",
        p.appearance ? `appearance=${p.appearance}` : "",
        p.goalOrSecret ? `secret/goal=${p.goalOrSecret}` : "",
        eqSummary ? `equipped={${eqSummary}}` : "",
        p.startingGear?.length ? `gear=${p.startingGear.join(", ")}` : "",
      ].filter(Boolean);
      if (parts.length > 0) {
        extraContext.push(`Player Protagonist Seed (HONOR): ${parts.join("; ")}`);
      }
    }
    if (input.castSeeds && input.castSeeds.length > 0) {
      extraContext.push(`Player Cast Seeds (INCLUDE ALL):`);
      for (const c of input.castSeeds) {
        extraContext.push(
          `  * ${c.name}${c.role ? ` (${c.role})` : ""}${c.relationship ? ` [${c.relationship}]` : ""}${c.bio ? ` — ${c.bio}` : ""}`
        );
      }
    } else if (effectiveCastMode === "gm-auto") {
      extraContext.push(
        `Cast Mode: GM Auto — introduce 2 to 3 organic, memorable starting NPCs naturally in Turn 1.`
      );
    }
  }

  return [
    `Create the opening scene for a new interactive CYOA / semi-visual novel.`,
    `Title: ${input.title}`,
    `Genre: ${input.genre}`,
    `Art Style: ${input.artStyle}`,
    `Premise: ${input.premise}`,
    ...extraContext,
    enableSkillChecks
      ? `MODE: SKILL CHECKS ENABLED (2d6 + voice level). Assign checkKind="white" or "red" (with checkStat set to one of this story's voice IDs & checkDifficulty) to 1–2 daring/persuasive opening choices and checkKind="none" to steady investigative ones.`
      : `MODE: NARRATIVE ONLY (NO SKILL CHECKS). Set checkKind="none", checkStat=null, checkDifficulty=null on every choice. Do not reference dice rolls or skill checks.`,
    ``,
    `Return:`,
    ...customVoiceInstructions,
    `- A protagonist object describing who the player is (name, archetype, vivid physical appearance, concise visualPrompt for full-body oil painting, starting conditionNote, and 3–5 startingEquipped worn clothing pieces and held items across head/outerwear/outfit/accessory/leftHand/rightHand, using this story's voice IDs for any bonusStat).`,
    `- 2–3 distinct initial characters with kebab-case IDs, evocative roles, brief bios, accent hex colors, detailed visualPrompts for oil-painted portraits, and accurate voiceGender / voiceAge / voiceTimbre so Loom's Casting Director matches each voice actor.`,
    `- 1 starting location with a kebab-case ID, description, moodColor hex, and detailed visualPrompt suitable for a wide 16:9 oil-painted backdrop.`,
    `- An atmospheric opening scene (narration + 1–2 dialogue lines + 1–2 passive inner voices speaking as this story's exact voice IDs) and 3 distinct opening choices.`,
    `- Starting statePatch (1–2 signature starting inventory items and 1–2 initial flags if helpful; statDeltas as [] unless warranted).`,
  ].join("\n");
}

/**
 * Designed so the static story world/cast/history prefix stays byte-identical
 * across all N parallel Depth-1 lookahead requests for optimal prompt caching.
 */
export function buildContinuationPrefix(
  story: Story,
  parentNode: StoryNode
): string {
  const activeWorld = resolveActiveWorld(story, parentNode.id);
  const castLines = Object.values(activeWorld.characters).map(
    (char) =>
      `- ${char.id}: ${char.name} (${char.role}) — ${char.bio}`
  );
  const locationLines = Object.values(activeWorld.locations).map(
    (loc) => `- ${loc.id}: ${loc.name} — ${loc.description}`
  );
  const lineage = getLineageNodes(story, parentNode.id).slice(-5);
  const historyLines = lineage.map(
    (node) =>
      `[Turn ${node.depth + 1} | ${node.sceneTitle}] ${node.fromChoiceLabel ? `(Chose: "${node.fromChoiceLabel}") ` : ""}${node.memorySummary || stripVoicePerformanceTags(node.narration).slice(0, 140)}`
  );

  const protagonist = resolveProtagonist(story);
  const voices = activeWorld.voices;
  const stats = normalizeStats(parentNode.stateSnapshot.stats, voices);
  const voiceLines = voices.map(
    (v) =>
      `- ${v.id} ("${v.name}", level ${stats[v.id] ?? v.startingLevel}): ${v.persona}`
  );
  const loadout = resolveCharacterLoadout(story, parentNode.stateSnapshot);
  const wornSummary = (["head", "outerwear", "outfit", "accessory"] as const)
    .map((slot) => `${slot}: ${loadout.equipped[slot] || "none"}`)
    .join(", ");
  const heldSummary = (["rightHand", "leftHand"] as const)
    .map((slot) => `${slot}: ${loadout.equipped[slot] || "empty"}`)
    .join(", ");
  const clueItemLines = loadout.items
    .filter((item) => item.clueTags && item.clueTags.length > 0)
    .map((item) => `- ${item.name} [clues: ${item.clueTags!.join(", ")}]`);
  // Only the original ID belongs in a generated choice. The storage prefix
  // would otherwise be slugified into a different obstacle on the next turn.
  const obstacleId = (key: string) => key.replace(/^obstacle::/, "");
  const { failedWhiteChecks, spentRedChecks, ...sceneState } = parentNode.stateSnapshot;
  const failedObstacles = Object.entries(failedWhiteChecks ?? {})
    .map(([key, record]) => {
      const tags = record.expectedClueTags;
      return obstacleId(key) + (tags?.length ? ` (clue tags: ${tags.join(", ")})` : "");
    });
  const spentObstacles = Object.keys(spentRedChecks ?? {})
    .filter(key => spentRedChecks?.[key])
    .map(obstacleId);
  const obstacleLines = [
    ...(failedObstacles.length > 0
      ? [`- Failed white checks. Reuse these exact obstacleIds when new evidence, gear or skill makes a return plausible: ${failedObstacles.join("; ")}`]
      : []),
    ...(spentObstacles.length > 0
      ? [`- Spent red checks. Never offer these actions again, even reworded: ${spentObstacles.join(", ")}`]
      : []),
  ];

  return [
    `STORY BIBLE`,
    `Title: ${story.title}`,
    `Genre: ${story.genre}`,
    `Art Style: ${story.artStyle}`,
    `Premise: ${story.premise}`,
    ``,
    `PROTAGONIST (reflect their look, attire, and held items naturally when relevant):`,
    `- ${protagonist.name} (${protagonist.archetype}): ${protagonist.appearance}`,
    `- Wearing: ${wornSummary}`,
    `- Holding: ${heldSummary}`,
    `- Condition: ${loadout.conditionNote}`,
    ...(clueItemLines.length > 0
      ? [``, `OWNED CLUE ITEMS:`, ...clueItemLines]
      : []),
    ...(obstacleLines.length > 0
      ? [``, `ACTIVE CHECK HISTORY:`, ...obstacleLines]
      : []),
    ``,
    `INNER VOICES (use ONLY these voice IDs for innerVoices[].stat, checkStat, tone, bonusStat, and statDeltas):`,
    ...voiceLines,
    ``,
    `KNOWN CAST (reuse these IDs whenever they appear):`,
    ...castLines,
    ``,
    `KNOWN LOCATIONS (reuse these IDs whenever returning there):`,
    ...locationLines,
    ``,
    `RECENT CHRONICLE:`,
    ...historyLines,
    ``,
    `CURRENT SCENE (Turn ${parentNode.depth + 1}: "${parentNode.sceneTitle}" at ${parentNode.locationId}):`,
    stripVoicePerformanceTags(parentNode.narration),
    ...parentNode.dialogue.map(
      (line) =>
        `${line.speakerId} (${line.expression}): "${stripVoicePerformanceTags(line.text)}"`
    ),
    ``,
    `CURRENT GAME STATE:`,
    JSON.stringify(sceneState),
  ].join("\n");
}

/** Drop unusable flavor text without interrupting the scene or leaking mechanics. */
export function readFailureReflection(value: unknown, voiceId?: string): FailureReflection | undefined {
  if (typeof value !== "string") return;
  const text = stripVoicePerformanceTags(value).trim();
  if (!text || text.length > 110 || text.split(/\s+/).length > 18) return;
  if (/[<>\[\]{}%\r\n]|[+-]\d|\b(?:2d6|stats?|modifiers?|(?:skill|red|white) checks?)\b/i.test(text)) return;
  if (/\b(?:retr(?:y|ies)\w*|repeatable|try (?:again|later)|(?:one|another) attempt|one[- ]shot|re-?roll|roll again|unlock\w*)\b/i.test(text)) return;
  return voiceId ? { text, voiceId } : { text };
}

export function buildContinuationPrompt(
  story: Story,
  parentNode: StoryNode,
  choice: Choice,
  checkResult?: CheckRollResult,
  enableSkillChecks = true,
  reflectionVoiceId?: string
): string {
  const prefix = buildContinuationPrefix(story, parentNode);
  const checkBlock = checkResult
    ? [
        ``,
        `SKILL CHECK ROLL RESULT:`,
        `- kind: ${checkResult.kind.toUpperCase()} CHECK (${checkResult.stat.toUpperCase()}, ${checkResult.difficultyLabel} ${checkResult.difficulty})`,
        `- roll: ${checkResult.die1} + ${checkResult.die2} + ${checkResult.totalBonus} bonus = ${checkResult.total} vs ${checkResult.difficulty} (${checkResult.oddsPercent}% odds)`,
        `- OUTCOME: ${
          checkResult.critical === "success"
            ? "CRITICAL SUCCESS (Boxcars 6+6 — brilliant breakthrough!)"
            : checkResult.critical === "failure"
              ? "CRITICAL FAILURE (Snake Eyes 1+1 — dramatic, memorable backfire that still propels the story forward!)"
              : checkResult.passed
                ? "SUCCESS (earned advantage, insight, or leverage)"
                : "FAILURE (messy setback, complication, or revealing cost — NEVER a dead end!)"
        }`,
        `Write the scene so it directly pays off this roll outcome.`,
      ]
    : [];

  const modeLine = enableSkillChecks
    ? `MODE: SKILL CHECKS ENABLED (2d6 + attribute). Include 1–2 meaningful white (retryable) or red (one-shot irreversible) checks alongside checkKind="none" options. Reuse obstacleId when an earlier challenge reappears, set targetCharacterId for social checks, and declare relevantClueTags (and clueTags on new clue items) explicitly.`
    : `MODE: NARRATIVE ONLY (NO SKILL CHECKS). Set checkKind="none", checkStat=null, checkDifficulty=null, obstacleId=null, targetCharacterId=null, relevantClueTags=[] on all choices and do not reference dice rolls or skill checks.`;

  return [
    prefix,
    ``,
    `PLAYER CHOICE TO RESOLVE:`,
    `- id: ${choice.id}`,
    `- label: ${choice.label}`,
    `- tone: ${choice.tone}`,
    choice.risk ? `- risk: ${choice.risk}` : "",
    choice.hint ? `- hint: ${choice.hint}` : "",
    choice.check?.obstacleId ? `- persistent obstacleId: ${choice.check.obstacleId}` : "",
    choice.check?.relevantClueTags?.length ? `- relevantClueTags: ${choice.check.relevantClueTags.join(", ")}` : "",
    ...checkBlock,
    ...(enableSkillChecks && checkResult?.kind === "white" && !checkResult.passed
      ? [
          `Write failureReflection as ${reflectionVoiceId
            ? `a quiet aside from inner voice "${reflectionVoiceId}", in its own cadence`
            : "the protagonist's private, unspoken thought"}. Use 5–12 words in the language of this scene.`,
          "React to this specific failed action using only something the protagonist has already perceived. Suggest what might change, without revealing a solution, inventing evidence or promising success. No speaker labels, performance tags, mechanics or instructions to retry. Do not repeat it in dialogue or innerVoices.",
          "Offer distinct ways forward. The game keeps the failed line visible. When the player returns with new leverage, reoffer that challenge with the same obstacleId, white kind and voice.",
        ]
      : []),
    ...(enableSkillChecks && checkResult?.kind === "red"
      ? ["This action is spent. Do not offer it again, even reworded. Provide other ways forward."]
      : []),
    ``,
    modeLine,
    `Write the immediate next beat resulting from this choice (Turn ${parentNode.depth + 2}).`,
    `Include 2 to 4 new choices (vary count naturally based on the tension — tight moments can have 2, open hubs 3–4).`,
    `Provide empty arrays/null optional fields if nothing new is added. Only add newCharacters or newLocations if the scene actually introduces a brand-new person or place. Leave newVoices as [] unless a profound psychological turning point genuinely awakens 1 new inner voice (only when fewer than 10 voices exist).`,
  ]
    .filter(Boolean)
    .join("\n");
}
