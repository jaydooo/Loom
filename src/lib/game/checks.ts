import { resolveCharacterLoadout } from "./protagonist";
import type {
  CheckDifficultyLabel,
  CheckModifier,
  CheckRollResult,
  Choice,
  ChoiceCheck,
  GameState,
  InnerVoiceStat,
  Story,
  StoryNode,
} from "./types";

function inferStatFromTone(tone: string): InnerVoiceStat {
  const lower = tone.toLowerCase();
  if (lower.includes("insight") || lower.includes("analytical")) return "insight";
  if (lower.includes("psyche") || lower.includes("social") || lower.includes("empathy")) {
    return "psyche";
  }
  if (lower.includes("clout") || lower.includes("deceptive") || lower.includes("motor")) {
    return "clout";
  }
  return "resolve";
}

export const DIFFICULTY_TARGET: Record<CheckDifficultyLabel, number> = {
  Easy: 8,
  Medium: 10,
  Challenging: 12,
  Hard: 14,
};

export function normalizeStats(stats: GameState["stats"]): Record<InnerVoiceStat, number> {
  return {
    insight: stats.insight ?? 5,
    psyche: stats.psyche ?? 5,
    resolve: stats.resolve ?? 5,
    clout: stats.clout ?? 4,
  };
}

export function makeCheckKey(parentNodeId: string, choiceId: string): string {
  return `${parentNodeId}::${choiceId}`;
}

export function getEffectiveCheck(choice: Choice): ChoiceCheck | null {
  if (choice.check) return choice.check;
  if (choice.risk === "high") {
    return {
      kind: "red",
      stat: inferStatFromTone(choice.tone),
      difficulty: DIFFICULTY_TARGET.Challenging,
      difficultyLabel: "Challenging",
    };
  }
  if (choice.risk === "medium") {
    return {
      kind: "white",
      stat: inferStatFromTone(choice.tone),
      difficulty: DIFFICULTY_TARGET.Medium,
      difficultyLabel: "Medium",
    };
  }
  return null;
}

const STAT_ITEM_KEYWORDS: Record<InnerVoiceStat, string[]> = {
  insight: ["receiver", "prism", "key", "slate", "card", "map", "chart", "lens"],
  psyche: ["ledger", "schedule", "letter", "note", "diary", "ring", "photo"],
  resolve: ["pick", "fob", "coil", "bar", "crowbar", "knife", "lantern", "coat"],
  clout: ["decree", "token", "badge", "seal", "warrant", "pass", "uniform"],
};

export function computeCheckModifiers(
  story: Story,
  node: StoryNode,
  choice: Choice,
  check: ChoiceCheck
): CheckModifier[] {
  const mods: CheckModifier[] = [];
  const state = node.stateSnapshot;
  const loadout = resolveCharacterLoadout(story, state);
  const keywords = STAT_ITEM_KEYWORDS[check.stat] ?? [];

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

  if (check.stat === "psyche" || check.stat === "clout") {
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
    !isWhiteCheckLocked(state, checkKey, check)
  ) {
    mods.push({ label: "Second attempt", delta: 1 });
  }

  return mods;
}

export function isWhiteCheckLocked(
  state: GameState,
  checkKey: string,
  check: ChoiceCheck
): boolean {
  if (check.kind !== "white") return false;
  const record = state.failedWhiteChecks?.[checkKey];
  if (!record) return false;
  const stats = normalizeStats(state.stats);
  const improvedStat = stats[check.stat] > record.statAtFail;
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
