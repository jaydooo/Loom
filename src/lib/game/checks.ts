import {
  EQUIPMENT_SLOT_KEYS,
  normalizeClueTag,
  normalizeClueTags,
} from "./inventory";
import { resolveCharacterLoadout } from "./protagonist";
import {
  CLASSIC_DEFAULT_VOICES,
  inferVoiceForTone,
  isSocialAffinityVoice,
  resolveStoryVoices,
} from "./voices";
import type {
  CheckDifficultyLabel,
  CheckModifier,
  CheckRollResult,
  Choice,
  ChoiceCheck,
  FailedWhiteCheckRecord,
  FailureReflection,
  GameState,
  OwnedItem,
  Story,
  StoryNode,
  StoryVoice,
} from "./types";

export const DIFFICULTY_TARGET: Record<CheckDifficultyLabel, number> = {
  Easy: 8,
  Medium: 10,
  Challenging: 12,
  Hard: 14,
};

export function normalizeStats(
  stats: GameState["stats"],
  voices?: StoryVoice[]
): Record<string, number> {
  const list = voices && voices.length > 0 ? voices : CLASSIC_DEFAULT_VOICES;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(stats ?? {})) {
    if (typeof v === "number" && Number.isFinite(v)) {
      out[k] = v;
    }
  }
  for (const voice of list) {
    if (typeof out[voice.id] !== "number" || !Number.isFinite(out[voice.id])) {
      out[voice.id] = voice.startingLevel ?? 5;
    }
  }
  return out;
}

export function makeCheckKey(parentNodeId: string, choiceId: string): string {
  return `${parentNodeId}::${choiceId}`;
}

/**
 * Returns the persistent check key scoped to the obstacle when `choice.check.obstacleId`
 * is present; otherwise falls back to `${parentNodeId}::${choice.id}`.
 */
export function getCheckKey(
  parentNodeId: string,
  choice: Pick<Choice, "id" | "check">
): string {
  const obstacleId = choice.check?.obstacleId
    ? normalizeClueTag(choice.check.obstacleId)
    : "";
  if (obstacleId) {
    return `obstacle::${obstacleId}`;
  }
  return makeCheckKey(parentNodeId, choice.id);
}

function isTruthyFlagValue(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) && value !== 0;
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    return lower !== "" && lower !== "false" && lower !== "0" && lower !== "no";
  }
  return false;
}

function humanizeTag(tag: string): string {
  const spaced = tag.replace(/[-_]+/g, " ").trim();
  if (!spaced) return tag;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export interface ClueSourceEntry {
  source: "item" | "flag";
  label: string;
  itemId?: string;
}

export function expandClueTagAliases(tags?: string[]): string[] {
  const out = new Set<string>();
  for (const tag of normalizeClueTags(tags)) {
    out.add(tag);
    if (tag.startsWith("clue-") && tag.length > 5) {
      out.add(tag.slice(5));
    }
  }
  return Array.from(out);
}

/**
 * Collects explicit clue tags owned in the current timeline from `items[].clueTags`
 * and truthy `state.flags` (including stripped `clue-` prefix aliases).
 */
export function collectStateClueTags(
  story: Pick<Story, "title">,
  state: GameState
): { byTag: Map<string, ClueSourceEntry>; tags: string[] } {
  const byTag = new Map<string, ClueSourceEntry>();
  const loadout = resolveCharacterLoadout(story as Story, state);

  for (const item of loadout.items) {
    for (const tag of expandClueTagAliases(item.clueTags)) {
      if (!byTag.has(tag)) {
        byTag.set(tag, { source: "item", label: item.name, itemId: item.id });
      }
    }
  }

  for (const [key, val] of Object.entries(state.flags ?? {})) {
    if (!isTruthyFlagValue(val)) continue;
    for (const tag of expandClueTagAliases([key])) {
      if (!byTag.has(tag)) {
        byTag.set(tag, { source: "flag", label: humanizeTag(tag) });
      }
    }
  }

  return {
    byTag,
    tags: Array.from(byTag.keys()).sort(),
  };
}

export function getCheckRelevantTags(
  check: ChoiceCheck,
  record?: FailedWhiteCheckRecord
): string[] {
  const obstacleTag = check.obstacleId ? [normalizeClueTag(check.obstacleId)] : [];
  return normalizeClueTags([
    ...(check.relevantClueTags ?? []),
    ...(record?.expectedClueTags ?? []),
    ...obstacleTag,
  ]).sort();
}

function getEquippedGearBonusForStat(
  equippedItems: Partial<Record<string, OwnedItem>>,
  stat: string
): { total: number; boostingItemIds: string[] } {
  const seenIds = new Set<string>();
  const boostingItemIds: string[] = [];
  let total = 0;

  for (const slot of EQUIPMENT_SLOT_KEYS) {
    const item = equippedItems[slot];
    if (!item || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    const bonus = item.statBonuses?.[stat] ?? 0;
    if (typeof bonus === "number" && Number.isFinite(bonus) && bonus > 0) {
      total += bonus;
      boostingItemIds.push(item.id);
    }
  }

  return { total: Math.min(2, total), boostingItemIds };
}

function lookupFailedWhiteRecord(
  state: GameState,
  checkKey: string,
  legacyFallbackKey?: string
): FailedWhiteCheckRecord | undefined {
  return (
    state.failedWhiteChecks?.[checkKey] ??
    (legacyFallbackKey ? state.failedWhiteChecks?.[legacyFallbackKey] : undefined)
  );
}

export function buildFailedWhiteCheckRecord(
  story: Story,
  parentNode: StoryNode,
  choice: Choice,
  check: ChoiceCheck,
  nextTurn: number,
  voices?: StoryVoice[],
  reflection?: FailureReflection
): FailedWhiteCheckRecord {
  const roster = voices && voices.length > 0 ? voices : resolveStoryVoices(story);
  const state = parentNode.stateSnapshot;
  const stats = normalizeStats(state.stats, roster);
  const baseStat = stats[check.stat] ?? 5;
  const loadout = resolveCharacterLoadout(story, state);
  const { total: gearBonus } = getEquippedGearBonusForStat(
    loadout.equippedItems,
    check.stat
  );

  const checkKey = getCheckKey(parentNode.id, choice);
  const legacyKey = makeCheckKey(parentNode.id, choice.id);
  const prevRecord = lookupFailedWhiteRecord(
    state,
    checkKey,
    legacyKey !== checkKey ? legacyKey : undefined
  );
  const expectedClueTags = getCheckRelevantTags(check, prevRecord);
  const { byTag } = collectStateClueTags(story, state);
  const relevantCluesAtFail = expectedClueTags
    .filter((tag) => byTag.has(tag))
    .sort();

  return {
    ...(reflection ? { reflection } : {}),
    rulesVersion: 2,
    failedAtTurn: nextTurn,
    attemptCount: (prevRecord?.attemptCount ?? 0) + 1,
    statAtFail: baseStat,
    effectiveStatAtFail: baseStat + gearBonus,
    inventoryCountAtFail: loadout.items.length,
    ownedItemIdsAtFail: loadout.items.map((item) => item.id).sort(),
    relevantCluesAtFail,
    expectedClueTags,
  };
}

export interface WhiteCheckStatus {
  failed: boolean;
  locked: boolean;
  unlockedBy: "stat" | "gear" | "clue" | "legacy-inventory" | null;
  unlockHint: string | null;
  record?: FailedWhiteCheckRecord;
}

/**
 * Evaluates whether a failed white check is locked or legitimately reopened.
 * - Unrelated items (e.g. socks) never reopen a `rulesVersion: 2` or clue-tagged check.
 * - Swapping one item out for a relevant clue DOES reopen even with constant pack count.
 * - Anti-cheese: equipping gear already owned when the check failed does not reopen it;
 *   only raising base stat or equipping a newly acquired boosting item qualifies.
 * - Legacy pre-3B records without `rulesVersion: 2` and without clue tags retain
 *   the backward-compatible inventory-count fallback.
 */
export function evaluateWhiteCheckStatus(
  story: Story | null | undefined,
  state: GameState,
  checkKey: string,
  check: ChoiceCheck,
  legacyFallbackKey?: string,
  voices?: StoryVoice[]
): WhiteCheckStatus {
  if (check.kind !== "white") {
    return { failed: false, locked: false, unlockedBy: null, unlockHint: null };
  }
  const record = lookupFailedWhiteRecord(state, checkKey, legacyFallbackKey);
  if (!record) {
    return { failed: false, locked: false, unlockedBy: null, unlockHint: null };
  }

  const stats = normalizeStats(state.stats, voices);
  const currentBaseStat = stats[check.stat] ?? 0;
  if (currentBaseStat > record.statAtFail) {
    return {
      failed: true,
      locked: false,
      unlockedBy: "stat",
      unlockHint: null,
      record,
    };
  }

  const relevantTags = getCheckRelevantTags(check, record);
  const hasExplicitClueRule =
    record.rulesVersion === 2 || relevantTags.length > 0;

  if (story) {
    const loadout = resolveCharacterLoadout(story, state);
    if (record.rulesVersion === 2) {
      const { total: gearBonus, boostingItemIds } = getEquippedGearBonusForStat(
        loadout.equippedItems,
        check.stat
      );
      const currentEffective = currentBaseStat + gearBonus;
      const failEffective = record.effectiveStatAtFail ?? record.statAtFail;
      const ownedAtFail = new Set(record.ownedItemIdsAtFail ?? []);
      const hasNewBoostingItem = boostingItemIds.some(
        (itemId) => !ownedAtFail.has(itemId)
      );
      if (currentEffective > failEffective && hasNewBoostingItem) {
        return {
          failed: true,
          locked: false,
          unlockedBy: "gear",
          unlockHint: null,
          record,
        };
      }
    }

    if (hasExplicitClueRule) {
      const { byTag } = collectStateClueTags(story, state);
      const heldAtFail = new Set(normalizeClueTags(record.relevantCluesAtFail));
      const foundRelevantClue = relevantTags.some(
        (tag) => byTag.has(tag) && !heldAtFail.has(tag)
      );
      if (foundRelevantClue) {
        return {
          failed: true,
          locked: false,
          unlockedBy: "clue",
          unlockHint: null,
          record,
        };
      }

      const obstacleSlug = check.obstacleId ? normalizeClueTag(check.obstacleId) : "";
      const explicitTags = normalizeClueTags([
        ...(check.relevantClueTags ?? []),
        ...(record.expectedClueTags ?? []),
      ]).filter((tag) => !heldAtFail.has(tag) && (!obstacleSlug || tag !== obstacleSlug));
      const fallbackTags = relevantTags.filter((tag) => !heldAtFail.has(tag));
      const hintTags = explicitTags.length > 0 ? explicitTags : fallbackTags;
      const hint =
        hintTags.length > 0
          ? `needs relevant clue (${hintTags.slice(0, 2).map(humanizeTag).join(" / ")}) or +stat`
          : "needs a new relevant clue or +stat";
      return {
        failed: true,
        locked: true,
        unlockedBy: null,
        unlockHint: hint,
        record,
      };
    }
  }

  if (hasExplicitClueRule) {
    return {
      failed: true,
      locked: true,
      unlockedBy: null,
      unlockHint: "needs a relevant clue or +stat",
      record,
    };
  }

  // Legacy pre-3B fallback when record lacks `rulesVersion: 2` and no clue tags exist.
  const foundNewClue = state.inventory.length > record.inventoryCountAtFail;
  if (foundNewClue) {
    return {
      failed: true,
      locked: false,
      unlockedBy: "legacy-inventory",
      unlockHint: null,
      record,
    };
  }
  return {
    failed: true,
    locked: true,
    unlockedBy: null,
    unlockHint: "new clue or +stat unlocks",
    record,
  };
}

export function getEffectiveCheck(
  choice: Choice,
  voices?: StoryVoice[],
  enableSkillChecks = true
): ChoiceCheck | null {
  if (!enableSkillChecks) return null;
  // Explicit `null` means `checkKind: "none"`; never coerce it from `risk`.
  if (choice.check === null) return null;
  // Explicit check object always overrides contradictory `risk`.
  if (choice.check) return choice.check;

  // Legacy compatibility: pre-1A saves omit `check` both when undeclared and
  // when an explicit "none" was previously stripped to `undefined`. Keep the
  // risk-based fallback only for those legacy records.
  const list = voices && voices.length > 0 ? voices : CLASSIC_DEFAULT_VOICES;
  if (choice.risk === "high") {
    return {
      kind: "red",
      stat: inferVoiceForTone(choice.tone, list),
      difficulty: DIFFICULTY_TARGET.Challenging,
      difficultyLabel: "Challenging",
    };
  }
  if (choice.risk === "medium") {
    return {
      kind: "white",
      stat: inferVoiceForTone(choice.tone, list),
      difficulty: DIFFICULTY_TARGET.Medium,
      difficultyLabel: "Medium",
    };
  }
  return null;
}

export interface ChoiceCheckPresentation {
  check: ChoiceCheck | null;
  checkKey: string;
  locked: boolean;
  spent: boolean;
  modifiers: CheckModifier[];
  statValue: number;
  oddsPercent: number | null;
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Resolves the target NPC for social trust modifiers:
 * 1. Explicit `check.targetCharacterId` (`null` opts out; non-empty string always wins).
 * 2. Legacy/omitted social check: match a unique named character in `choice.label`,
 *    else use the scene's speaker ONLY when exactly one unique character spoke.
 *    Never blindly assumes `dialogue[0]`.
 */
export function resolveSocialTargetCharacterId(
  story: Story,
  node: StoryNode,
  choice: Choice,
  check: ChoiceCheck,
  voice?: StoryVoice
): string | null {
  if (check.targetCharacterId === null) {
    return null;
  }
  if (typeof check.targetCharacterId === "string" && check.targetCharacterId.trim()) {
    return check.targetCharacterId.trim();
  }

  const isSocial =
    check.stat === "psyche" ||
    check.stat === "clout" ||
    isSocialAffinityVoice(voice);
  if (!isSocial) return null;

  const candidateIds = new Set<string>(Object.keys(story.characters ?? {}));
  for (const line of node.dialogue ?? []) {
    if (line.speakerId) candidateIds.add(line.speakerId);
  }
  const candidates = Array.from(candidateIds);
  if (candidates.length === 0) return null;

  const labelLower = choice.label.toLowerCase();
  const fullNameHits = candidates.filter((id) => {
    const name = story.characters[id]?.name?.trim().toLowerCase();
    if (!name || name.length < 3) return false;
    return new RegExp(`\\b${escapeRegExp(name)}\\b`, "i").test(labelLower);
  });
  if (fullNameHits.length === 1) return fullNameHits[0];

  // Count token frequency so shared surnames/titles never falsely match the wrong NPC.
  const tokenOwners = new Map<string, string[]>();
  for (const id of candidates) {
    const name = story.characters[id]?.name?.trim();
    if (!name) continue;
    const tokens = new Set(
      name
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 3)
    );
    for (const token of tokens) {
      const owners = tokenOwners.get(token) ?? [];
      owners.push(id);
      tokenOwners.set(token, owners);
    }
  }
  const uniqueTokenHits = new Set<string>();
  for (const [token, owners] of tokenOwners.entries()) {
    if (owners.length !== 1) continue;
    if (new RegExp(`\\b${escapeRegExp(token)}\\b`, "i").test(labelLower)) {
      uniqueTokenHits.add(owners[0]);
    }
  }
  if (uniqueTokenHits.size === 1) {
    return Array.from(uniqueTokenHits)[0];
  }

  const uniqueSpeakers = Array.from(
    new Set((node.dialogue ?? []).map((line) => line.speakerId).filter(Boolean))
  );
  if (uniqueSpeakers.length === 1) {
    return uniqueSpeakers[0];
  }

  return null;
}

export function getChoiceCheckPresentation(
  story: Story,
  node: StoryNode,
  choice: Choice,
  enableSkillChecks = true
): ChoiceCheckPresentation {
  const storyVoices = resolveStoryVoices(story);
  const check = getEffectiveCheck(choice, storyVoices, enableSkillChecks);
  const checkKey = getCheckKey(node.id, choice);
  const legacyKey = makeCheckKey(node.id, choice.id);
  const fallbackKey = legacyKey !== checkKey ? legacyKey : undefined;

  if (!check) {
    return {
      check: null,
      checkKey,
      locked: false,
      spent: false,
      modifiers: [],
      statValue: 0,
      oddsPercent: null,
    };
  }

  const whiteStatus = evaluateWhiteCheckStatus(
    story,
    node.stateSnapshot,
    checkKey,
    check,
    fallbackKey,
    storyVoices
  );
  const locked = whiteStatus.locked;
  const spent = isRedCheckSpent(
    node.stateSnapshot,
    checkKey,
    check,
    fallbackKey
  );
  const modifiers = computeCheckModifiers(story, node, choice, check);
  const modSum = modifiers.reduce((s, m) => s + m.delta, 0);
  const currentStats = normalizeStats(node.stateSnapshot.stats, storyVoices);
  const statValue = currentStats[check.stat] ?? 5;
  const oddsPercent = calculate2d6Odds(check.difficulty, statValue + modSum);

  return {
    check,
    checkKey,
    locked,
    spent,
    modifiers,
    statValue,
    oddsPercent,
  };
}

export interface ChoiceActionGate {
  reflection?: FailureReflection;
  allowed: boolean;
  isRevisit: boolean;
  blockReason: "not_found" | "locked_white_check" | "spent_red_check" | null;
  unlockHint: string | null;
  targetCharacterId: string | null;
  relevantClueTags: string[];
  presentation: ChoiceCheckPresentation | null;
  committedChildId?: string;
}

function isChildNodeCommittedForGate(story: Story, node: StoryNode): boolean {
  if (typeof node.isDraft === "boolean") {
    return !node.isDraft;
  }
  return story.visitedNodeIds.includes(node.id);
}

/**
 * Single authoritative rules gate shared by UI display, keyboard hotkeys,
 * lookahead prefetch, and server-side prefetch/commit routes.
 */
export function evaluateChoiceAction(
  story: Story,
  parentNode: StoryNode,
  choiceId: string,
  enableSkillChecks = true
): ChoiceActionGate {
  const choice = parentNode.choices.find((c) => c.id === choiceId);
  if (!choice) {
    return {
      allowed: false,
      isRevisit: false,
      blockReason: "not_found",
      unlockHint: null,
      targetCharacterId: null,
      relevantClueTags: [],
      presentation: null,
    };
  }

  const committedChild = Object.values(story.nodes ?? {}).find(
    (node) =>
      node.parentNodeId === parentNode.id &&
      node.fromChoiceId === choice.id &&
      isChildNodeCommittedForGate(story, node)
  );
  const presentation = getChoiceCheckPresentation(
    story,
    parentNode,
    choice,
    enableSkillChecks
  );
  const voices = resolveStoryVoices(story);
  const voice = presentation.check
    ? voices.find((v) => v.id === presentation.check!.stat)
    : undefined;
  const legacyKey = makeCheckKey(parentNode.id, choice.id);
  const fallbackKey =
    legacyKey !== presentation.checkKey ? legacyKey : undefined;
  const failedRecord = presentation.check
    ? lookupFailedWhiteRecord(
        parentNode.stateSnapshot,
        presentation.checkKey,
        fallbackKey
      )
    : undefined;
  const relevantClueTags = presentation.check
    ? getCheckRelevantTags(presentation.check, failedRecord)
    : [];
  const targetCharacterId = presentation.check
    ? resolveSocialTargetCharacterId(
        story,
        parentNode,
        choice,
        presentation.check,
        voice
      )
    : null;

  // Revisiting an already-committed timeline node always remains allowed.
  if (committedChild) {
    return {
      allowed: true,
      isRevisit: true,
      blockReason: null,
      unlockHint: null,
      targetCharacterId,
      relevantClueTags,
      presentation,
      committedChildId: committedChild.id,
    };
  }

  if (presentation.spent) {
    return {
      allowed: false,
      isRevisit: false,
      blockReason: "spent_red_check",
      unlockHint: "one attempt already spent",
      targetCharacterId,
      relevantClueTags,
      presentation,
    };
  }

  if (presentation.locked && presentation.check) {
    const whiteStatus = evaluateWhiteCheckStatus(
      story,
      parentNode.stateSnapshot,
      presentation.checkKey,
      presentation.check,
      fallbackKey,
      voices
    );
    return {
      allowed: false,
      isRevisit: false,
      blockReason: "locked_white_check",
      unlockHint: whiteStatus.unlockHint,
      reflection: whiteStatus.record?.reflection,
      targetCharacterId,
      relevantClueTags,
      presentation,
    };
  }

  return {
    allowed: true,
    isRevisit: false,
    blockReason: null,
    unlockHint: null,
    targetCharacterId,
    relevantClueTags,
    presentation,
  };
}

// Keep the speaker stable when regenerating the same branch. The die result
// and the player's odds have no bearing on whose voice is heard.
export function reflectionVoice(
  parentId: string,
  choiceId: string,
  result: CheckRollResult | undefined,
  voicesEnabled: boolean
): string | undefined {
  if (!voicesEnabled || !result || result.passed || result.kind !== "white") return;
  return fnv1a32(`reflection|${parentId}|${choiceId}`) % 4 === 0 ? result.stat : undefined;
}

export interface DecisionRow {
  choice: Choice;
  /** A recollection of a failed action may have no playable branch in this scene. */
  gate: ChoiceActionGate | null;
  reflection?: FailureReflection;
}

/** Shared display order for clicks and numbered shortcuts. Never create a playable branch here. */
export function getDecisionRows(story: Story, node: StoryNode, checksEnabled: boolean) {
  const rows: DecisionRow[] = [];
  for (const choice of node.choices) {
    const gate = evaluateChoiceAction(story, node, choice.id, checksEnabled);
    if (gate.blockReason !== "spent_red_check") {
      rows.push({ choice, gate, reflection: gate.reflection });
    }
  }

  // A continuation usually offers entirely new actions. Keep the just-failed
  // line dimmed for this beat even when the writer hasn't repeated it.
  const result = node.checkResult;
  if (!checksEnabled || !result || result.passed || result.kind !== "white") return rows;
  const parent = node.parentNodeId && story.nodes[node.parentNodeId];
  if (!parent) return rows;
  const index = parent.choices.findIndex(c => c.id === node.fromChoiceId);
  const previous = parent.choices[index];
  if (!previous) return rows;
  const key = getCheckKey(parent.id, previous);
  if (rows.some(row => row.gate?.presentation?.checkKey === key)) return rows;
  const check = getEffectiveCheck(previous, resolveStoryVoices(story), true);
  if (!check) return rows;
  const status = evaluateWhiteCheckStatus(story, node.stateSnapshot, key, check);
  if (status.locked) {
    rows.splice(index, 0, { choice: previous, gate: null, reflection: status.record?.reflection });
  }
  return rows;
}

/**
 * Pure keyboard shortcut resolver guaranteeing number keys `1`–`9` obey the
 * exact same eligibility rules as clicking choices.
 */
export function resolveChoiceHotkey(
  story: Story,
  currentNode: StoryNode,
  key: string,
  options: {
    enableSkillChecks: boolean;
    hasHiddenBeats: boolean;
    modalOpen: boolean;
    busy: boolean;
  }
): string | null {
  if (
    options.modalOpen ||
    options.hasHiddenBeats ||
    options.busy ||
    !/^[1-9]$/.test(key)
  ) {
    return null;
  }
  const index = Number(key) - 1;
  const row = getDecisionRows(story, currentNode, options.enableSkillChecks)[index];
  return row?.gate?.allowed ? row.choice.id : null;
}

export function isCachedBranchStaleForChecksMode(
  node: StoryNode,
  visitedNodeIds: string[],
  enableSkillChecks: boolean
): boolean {
  return (
    !enableSkillChecks &&
    Boolean(node.checkResult) &&
    !visitedNodeIds.includes(node.id)
  );
}

function fnv1a32(input: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Derives deterministic, attempt-locked raw 2d6 values for a specific choice attempt.
 * Prevents roll-scumming when players toggle gear or regenerate drafts for the same
 * parent choice, while still letting equipment/stat changes move `totalBonus` & odds.
 */
export function deriveAttemptDice(
  storyId: string,
  storyCreatedAt: string,
  parentNodeId: string,
  choiceId: string,
  attemptTag: string | number = "attempt-1"
): [number, number] {
  const material = `${storyId}|${storyCreatedAt}|${parentNodeId}|${choiceId}|${attemptTag}`;
  const h1 = fnv1a32(material, 2166136261);
  const h2 = fnv1a32(`loom-dice-2|${material}`, 314159265);
  // Final avalanche mix (Murmur3 fmix32 style) for uniform distribution across all 36 pairs.
  let mixed = (h1 ^ Math.imul(h2, 0x9e3779b1)) >>> 0;
  mixed ^= mixed >>> 16;
  mixed = Math.imul(mixed, 0x85ebca6b) >>> 0;
  mixed ^= mixed >>> 13;
  mixed = Math.imul(mixed, 0xc2b2ae35) >>> 0;
  mixed ^= mixed >>> 16;
  const idx = (mixed >>> 0) % 36;
  return [Math.floor(idx / 6) + 1, (idx % 6) + 1];
}

export function resolvePrefetchCheckRoll(
  story: Story,
  parentNode: StoryNode,
  choice: Choice,
  enableSkillChecks = true,
  diceOverride?: [number, number]
): CheckRollResult | undefined {
  const voices = resolveStoryVoices(story);
  const check = getEffectiveCheck(choice, voices, enableSkillChecks);
  if (!check) return undefined;
  const modifiers = computeCheckModifiers(story, parentNode, choice, check);
  const statValue =
    normalizeStats(parentNode.stateSnapshot.stats, voices)[check.stat] ?? 5;
  const checkKey = getCheckKey(parentNode.id, choice);
  const legacyKey = makeCheckKey(parentNode.id, choice.id);
  const failedRecord = lookupFailedWhiteRecord(
    parentNode.stateSnapshot,
    checkKey,
    legacyKey !== checkKey ? legacyKey : undefined
  );
  const attemptTag = failedRecord
    ? `retry-${failedRecord.attemptCount ?? 1}-t${failedRecord.failedAtTurn}`
    : "attempt-1";
  const effectiveDice =
    diceOverride ??
    deriveAttemptDice(
      story.id,
      story.createdAt,
      parentNode.id,
      choice.id,
      attemptTag
    );
  return roll2d6Check(check, statValue, modifiers, effectiveDice);
}

/**
 * Computes strictly explainable check modifiers:
 * 1. Explicit `statBonuses` on actively worn/held equipped items (deduped by item ID, max +2).
 * 2. Explicit relevant clue evidence matching `relevantClueTags` / `obstacleId` (+1).
 * 3. Target NPC relationship trust/wariness (+1 / -1) — never blindly `dialogue[0]`.
 * 4. Reopened white-check `"Second attempt"` bonus (+1).
 * No keyword guesswork and no arbitrary inventory-size `"Field evidence"` fallback.
 */
export function computeCheckModifiers(
  story: Story,
  node: StoryNode,
  choice: Choice,
  check: ChoiceCheck
): CheckModifier[] {
  const mods: CheckModifier[] = [];
  const state = node.stateSnapshot;
  const voices = resolveStoryVoices(story);
  const voice = voices.find((v) => v.id === check.stat);
  const loadout = resolveCharacterLoadout(story, state);

  // 1. Explicit bonuses from actively worn or held gear (deduped by item ID, capped at +2).
  let gearBonusTotal = 0;
  const usedItemIds = new Set<string>();
  for (const slotKey of EQUIPMENT_SLOT_KEYS) {
    if (gearBonusTotal >= 2) break;
    const item = loadout.equippedItems[slotKey];
    if (!item || usedItemIds.has(item.id)) continue;
    const rawBonus = item.statBonuses?.[check.stat] ?? 0;
    if (typeof rawBonus !== "number" || !Number.isFinite(rawBonus) || rawBonus <= 0) {
      continue;
    }
    const bonus = Math.min(rawBonus, 2 - gearBonusTotal);
    if (bonus <= 0) continue;
    const tag =
      slotKey === "leftHand" || slotKey === "rightHand" ? "held" : "worn";
    mods.push({ label: `${item.name} (${tag})`, delta: bonus });
    usedItemIds.add(item.id);
    gearBonusTotal += bonus;
  }

  const checkKey = getCheckKey(node.id, choice);
  const legacyKey = makeCheckKey(node.id, choice.id);
  const fallbackKey = legacyKey !== checkKey ? legacyKey : undefined;
  const failedRecord = lookupFailedWhiteRecord(state, checkKey, fallbackKey);

  // 2. Explicit relevant clue evidence (+1) from owned items or truthy flags.
  const relevantTags = getCheckRelevantTags(check, failedRecord);
  if (relevantTags.length > 0) {
    const tagSet = new Set(relevantTags);
    const matchingItem = loadout.items.find(
      (item) =>
        !usedItemIds.has(item.id) &&
        expandClueTagAliases(item.clueTags).some((tag) => tagSet.has(tag))
    );
    if (matchingItem) {
      mods.push({ label: `${matchingItem.name} (clue)`, delta: 1 });
    } else {
      const { byTag } = collectStateClueTags(story, state);
      const matchingTag = relevantTags.find((tag) => {
        const entry = byTag.get(tag);
        return entry?.source === "flag";
      });
      if (matchingTag) {
        mods.push({ label: `Clue: ${humanizeTag(matchingTag)}`, delta: 1 });
      }
    }
  }

  // 3. Explicit target NPC trust/wariness (never guesses `dialogue[0]` in multi-speaker scenes).
  const targetCharacterId = resolveSocialTargetCharacterId(
    story,
    node,
    choice,
    check,
    voice
  );
  if (targetCharacterId) {
    const rel = state.relationships[targetCharacterId];
    const speakerName =
      story.characters[targetCharacterId]?.name.split(" ")[0] ?? "Ally";
    if (rel && rel.score >= 1) {
      mods.push({ label: `${speakerName}'s trust`, delta: 1 });
    } else if (rel && rel.score <= -1) {
      mods.push({ label: `${speakerName} wary`, delta: -1 });
    }
  }

  // 4. Legitimately reopened white check bonus.
  if (check.kind === "white" && failedRecord) {
    const whiteStatus = evaluateWhiteCheckStatus(
      story,
      state,
      checkKey,
      check,
      fallbackKey,
      voices
    );
    if (!whiteStatus.locked) {
      mods.push({ label: "Second attempt", delta: 1 });
    }
  }

  return mods;
}

export function isWhiteCheckLocked(
  state: GameState,
  checkKey: string,
  check: ChoiceCheck,
  voices?: StoryVoice[],
  story?: Story,
  legacyFallbackKey?: string
): boolean {
  return evaluateWhiteCheckStatus(
    story,
    state,
    checkKey,
    check,
    legacyFallbackKey,
    voices
  ).locked;
}

export function isRedCheckSpent(
  state: GameState,
  checkKey: string,
  check: ChoiceCheck,
  legacyFallbackKey?: string
): boolean {
  // A writer can misclassify a returning obstacle. Its recorded outcome wins.
  if (check.kind !== "red" && !checkKey.startsWith("obstacle::")) return false;
  return Boolean(
    state.spentRedChecks?.[checkKey] ||
      (legacyFallbackKey ? state.spentRedChecks?.[legacyFallbackKey] : false)
  );
}

/**
 * Exact 2d6 success odds with Disco Elysium criticals:
 *   - Snake Eyes (1 + 1) always fails (3% minimum failure chance -> max 97%).
 *   - Boxcars (6 + 6) always succeeds (3% minimum success chance -> min 3%).
 */
export function calculate2d6Odds(difficulty: number, totalBonus: number): number {
  let successes = 0;
  for (let d1 = 1; d1 <= 6; d1++) {
    for (let d2 = 1; d2 <= 6; d2++) {
      if (d1 === 1 && d2 === 1) continue;
      if (d1 === 6 && d2 === 6) {
        successes += 1;
        continue;
      }
      if (d1 + d2 + totalBonus >= difficulty) {
        successes += 1;
      }
    }
  }
  return Math.round((successes / 36) * 100);
}

function rollDie(): number {
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const arr = new Uint32Array(1);
    const limit = Math.floor(0xffffffff / 6) * 6;
    let value = 0;
    do {
      globalThis.crypto.getRandomValues(arr);
      value = arr[0];
    } while (value >= limit);
    return (value % 6) + 1;
  }
  return Math.floor(Math.random() * 6) + 1;
}

export function roll2d6Check(
  check: ChoiceCheck,
  statValue: number,
  modifiers: CheckModifier[],
  diceOverride?: [number, number]
): CheckRollResult {
  const [die1, die2] = diceOverride ?? [rollDie(), rollDie()];
  const modSum = modifiers.reduce((sum, m) => sum + m.delta, 0);
  const totalBonus = statValue + modSum;
  const total = die1 + die2 + totalBonus;
  const oddsPercent = calculate2d6Odds(check.difficulty, totalBonus);

  let critical: "success" | "failure" | null = null;
  let passed: boolean;
  if (die1 === 1 && die2 === 1) {
    critical = "failure";
    passed = false;
  } else if (die1 === 6 && die2 === 6) {
    critical = "success";
    passed = true;
  } else {
    passed = total >= check.difficulty;
  }

  return {
    kind: check.kind,
    stat: check.stat,
    difficulty: check.difficulty,
    difficultyLabel: check.difficultyLabel,
    die1,
    die2,
    statValue,
    modifiers,
    totalBonus,
    total,
    oddsPercent,
    passed,
    critical,
  };
}
