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
  GameState,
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

export function getChoiceCheckPresentation(
  story: Story,
  node: StoryNode,
  choice: Choice,
  enableSkillChecks = true
): ChoiceCheckPresentation {
  const storyVoices = resolveStoryVoices(story);
  const check = getEffectiveCheck(choice, storyVoices, enableSkillChecks);
  const checkKey = makeCheckKey(node.id, choice.id);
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

  const locked = isWhiteCheckLocked(
    node.stateSnapshot,
    checkKey,
    check,
    storyVoices
  );
  const spent = isRedCheckSpent(node.stateSnapshot, checkKey, check);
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
  const checkKey = makeCheckKey(parentNode.id, choice.id);
  const failedRecord = parentNode.stateSnapshot.failedWhiteChecks?.[checkKey];
  const attemptTag = failedRecord
    ? `retry-${failedRecord.failedAtTurn}`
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

const ARCHETYPE_ITEM_KEYWORDS: Record<string, string[]> = {
  analytical: ["receiver", "prism", "key", "slate", "card", "map", "chart", "lens", "loupe"],
  emotional: ["ledger", "schedule", "letter", "note", "diary", "ring", "photo", "scarf"],
  grit: ["pick", "fob", "coil", "bar", "crowbar", "knife", "lantern", "coat", "parka", "cap"],
  social: ["decree", "token", "badge", "seal", "warrant", "pass", "uniform", "pin"],
};

function keywordsForVoice(voice?: StoryVoice, statId = ""): string[] {
  const hay = `${statId} ${voice?.name ?? ""} ${voice?.persona ?? ""}`.toLowerCase();
  const out = new Set<string>();
  if (/(insight|logic|forensic|telemetry|eye|clock|clue|scan|tech|deduct)/.test(hay)) {
    for (const k of ARCHETYPE_ITEM_KEYWORDS.analytical) out.add(k);
  }
  if (/(psyche|memory|empathy|tide|dream|cabin|fever|heart|ghost|soul)/.test(hay)) {
    for (const k of ARCHETYPE_ITEM_KEYWORDS.emotional) out.add(k);
  }
  if (/(resolve|nerve|grit|half-light|hull|dread|iron|salt|blood|pain|survive)/.test(hay)) {
    for (const k of ARCHETYPE_ITEM_KEYWORDS.grit) out.add(k);
  }
  if (/(clout|poise|tongue|court|backchannel|authority|charm|bluff|oath|velvet)/.test(hay)) {
    for (const k of ARCHETYPE_ITEM_KEYWORDS.social) out.add(k);
  }
  return Array.from(out);
}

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
  const keywords = keywordsForVoice(voice, check.stat);

  let itemBonusCount = 0;
  const usedItems = new Set<string>();

  // First award explicit bonuses from actively worn or held gear.
  for (const [slotKey, itemName] of Object.entries(loadout.equipped)) {
    if (itemBonusCount >= 2) break;
    if (!itemName || usedItems.has(itemName)) continue;
    const meta = loadout.itemCatalog[itemName];
    const bonus = meta?.statBonuses?.[check.stat] ?? 0;
    if (bonus > 0) {
      const tag =
        slotKey === "leftHand" || slotKey === "rightHand" ? "held" : "worn";
      mods.push({ label: `${itemName} (${tag})`, delta: bonus });
      usedItems.add(itemName);
      itemBonusCount += 1;
    }
  }

  // Fall back to loose carried inventory keyword checks for any remaining bonus slot.
  for (const item of state.inventory) {
    if (itemBonusCount >= 2) break;
    if (usedItems.has(item)) continue;
    const lower = item.toLowerCase();
    if (keywords.some((kw) => lower.includes(kw))) {
      mods.push({ label: item, delta: 1 });
      usedItems.add(item);
      itemBonusCount += 1;
    }
  }

  // Fallback clue advantage if the player has gathered extra items beyond Turn 1.
  if (itemBonusCount === 0 && state.inventory.length >= 3) {
    mods.push({ label: "Field evidence", delta: 1 });
  }

  if (
    check.stat === "psyche" ||
    check.stat === "clout" ||
    isSocialAffinityVoice(voice)
  ) {
    const firstSpeakerId = node.dialogue[0]?.speakerId;
    if (firstSpeakerId) {
      const rel = state.relationships[firstSpeakerId];
      const speakerName =
        story.characters[firstSpeakerId]?.name.split(" ")[0] ?? "Ally";
      if (rel && rel.score >= 1) {
        mods.push({ label: `${speakerName}'s trust`, delta: 1 });
      } else if (rel && rel.score <= -1) {
        mods.push({ label: `${speakerName} wary`, delta: -1 });
      }
    }
  }

  const checkKey = makeCheckKey(node.id, choice.id);
  if (
    check.kind === "white" &&
    state.failedWhiteChecks?.[checkKey] &&
    !isWhiteCheckLocked(state, checkKey, check, voices)
  ) {
    mods.push({ label: "Second attempt", delta: 1 });
  }

  return mods;
}

export function isWhiteCheckLocked(
  state: GameState,
  checkKey: string,
  check: ChoiceCheck,
  voices?: StoryVoice[]
): boolean {
  if (check.kind !== "white") return false;
  const record = state.failedWhiteChecks?.[checkKey];
  if (!record) return false;
  const stats = normalizeStats(state.stats, voices);
  const improvedStat = (stats[check.stat] ?? 0) > record.statAtFail;
  const foundNewClue = state.inventory.length > record.inventoryCountAtFail;
  return !(improvedStat || foundNewClue);
}

export function isRedCheckSpent(
  state: GameState,
  checkKey: string,
  check: ChoiceCheck
): boolean {
  return check.kind === "red" && Boolean(state.spentRedChecks?.[checkKey]);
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
