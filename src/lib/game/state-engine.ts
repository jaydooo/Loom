import { normalizeStats } from "./checks";
import {
  EQUIPMENT_SLOTS,
  resolveCharacterLoadout,
  resolveProtagonist,
} from "./protagonist";
import { CLASSIC_DEFAULT_VOICES, resolveStoryVoices } from "./voices";
import type {
  CheckRollResult,
  Choice,
  CustomVoiceInput,
  EquippedLoadout,
  EquippableItemMeta,
  GameState,
  StatePatch,
  Story,
  StoryNode,
  StoryVoice,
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
  checkOutcome?: { checkKey: string; result: CheckRollResult },
  voices?: StoryVoice[]
): GameState {
  const inventorySet = new Set(prev.inventory);
  const removedItems = new Set<string>();
  for (const item of patch.addInventory ?? []) {
    const clean = item.trim();
    if (clean) inventorySet.add(clean);
  }
  for (const item of patch.removeInventory ?? []) {
    const clean = item.trim();
    if (clean) {
      inventorySet.delete(clean);
      removedItems.add(clean);
    }
  }

  const itemCatalog: Record<string, EquippableItemMeta> = {
    ...(prev.itemCatalog ?? {}),
  };
  for (const detail of patch.itemDetails ?? []) {
    const clean = detail.name.trim();
    if (clean) {
      itemCatalog[clean] = { ...detail, name: clean };
    }
  }

  let equipped: EquippedLoadout | undefined = prev.equipped
    ? { ...prev.equipped }
    : undefined;

  if (patch.equipChanges) {
    equipped = equipped ? { ...equipped } : {};
    for (const [slotKey, rawItem] of Object.entries(patch.equipChanges) as Array<
      [keyof EquippedLoadout, string | null | undefined]
    >) {
      if (rawItem === undefined) continue;
      if (rawItem === null || rawItem.trim() === "") {
        equipped[slotKey] = null;
      } else {
        const cleanItem = rawItem.trim();
        // Ensure a single item cannot occupy two slots at once.
        for (const other of EQUIPMENT_SLOTS) {
          if (other.slot !== slotKey && equipped[other.slot] === cleanItem) {
            equipped[other.slot] = null;
          }
        }
        equipped[slotKey] = cleanItem;
        inventorySet.add(cleanItem);
      }
    }
  }

  if (equipped && removedItems.size > 0) {
    for (const slotMeta of EQUIPMENT_SLOTS) {
      const currentItem = equipped[slotMeta.slot];
      if (currentItem && removedItems.has(currentItem)) {
        equipped[slotMeta.slot] = null;
      }
    }
  }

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
    const { checkKey, result } = checkOutcome;
    if (result.kind === "white") {
      if (result.passed) {
        delete failedWhiteChecks[checkKey];
      } else {
        failedWhiteChecks[checkKey] = {
          failedAtTurn: nextTurn,
          statAtFail: prevStats[result.stat],
          inventoryCountAtFail: prev.inventory.length,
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
    inventory: Array.from(inventorySet),
    flags,
    relationships,
    arcNotes: boundedNotes,
    failedWhiteChecks,
    spentRedChecks,
    ...(equipped ? { equipped } : {}),
    ...(Object.keys(itemCatalog).length > 0 ? { itemCatalog } : {}),
    ...(conditionNote ? { conditionNote } : {}),
  };
}

export function getLineageNodes(
  story: Story,
  targetNodeId: string
): StoryNode[] {
  const path: StoryNode[] = [];
  const seen = new Set<string>();
  let cursor: string | null = targetNodeId;

  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const node: StoryNode | undefined = story.nodes[cursor];
    if (!node) break;
    path.push(node);
    cursor = node.parentNodeId;
  }

  return path.reverse();
}

export const NARRATIVE_SYSTEM_PROMPT = `You are the Story Director for "Loom", a sharp, literary CYOA / semi-visual novel inspired by Disco Elysium and Citizen Sleeper.

Format and pacing rules:
- Write crisp, tactile, interactive beats — NEVER passive walls of text.
- Narration should be 2–4 evocative sentences (roughly 55–95 words) grounded in physical detail and immediate tension.
- Dialogue should contain 1–3 incisive lines spoken by specific character IDs with fitting expressions: neutral, warm, tense, shocked, amused, guarded.
- Include 1–2 brief passive innerVoices (using ONLY exact voice IDs from this story's bespoke Inner Voices list; difficulty: Trivial | Easy | Medium | Challenging | Hard | Legendary; outcome: Success | Failure). Each voice should speak in its own distinct cadence, obsession, and emotional register tailored to this world — never default to generic RPG stats.
- Always present 2 to 4 genuinely distinct choices (never filler!). Each choice should represent a meaningful shift in approach, risk, tone, alliance, or resource use.
- Track continuity faithfully using this story's voice stats (via statDeltas array entries), inventory items, story flags, and character relationship scores.
- Only introduce a new character or location when the narrative truly warrants it; otherwise reuse existing characterId and locationId values so visual transitions remain instant and consistent.
- Never repeat the exact wording of the previous scene. Advance the stakes every turn.`;

export interface OpeningPromptInput {
  title: string;
  genre: string;
  premise: string;
  artStyle: string;
  customVoices?: CustomVoiceInput[];
}

export function buildOpeningPrompt(
  input: OpeningPromptInput,
  enableSkillChecks = true
): string {
  const customVoiceInstructions =
    input.customVoices && input.customVoices.length > 0
      ? [
          `- Use these EXACT player-defined inner voices in the voices array (keeping their names and filling in vivid personas or muted hex colors only where missing):`,
          ...input.customVoices.map(
            (v) =>
              `  * ${v.name}${v.persona ? ` — ${v.persona}` : ""}${v.color ? ` (color: ${v.color})` : ""}${v.startingLevel ? ` (level: ${v.startingLevel})` : ""}`
          ),
        ]
      : [
          `- Invent 3 to 6 bespoke, genre-fitting Disco-Elysium-style inner voices in the voices array (vary the count naturally based on the story's psychology — e.g. 3 for a tight thriller, 5–6 for a sprawling RPG). Give each a crisp kebab-case id, evocative 1–3 word name, 1-sentence persona describing what it obsesses over, distinct muted impasto hex color, and startingLevel (3–6). Do NOT use generic Insight/Psyche/Resolve/Clout names.`,
        ];

  return [
    `Create the opening scene for a new interactive CYOA / semi-visual novel.`,
    `Title: ${input.title}`,
    `Genre: ${input.genre}`,
    `Art Style: ${input.artStyle}`,
    `Premise: ${input.premise}`,
    enableSkillChecks
      ? `MODE: SKILL CHECKS ENABLED (2d6 + voice level). Assign checkKind="white" or "red" (with checkStat set to one of this story's voice IDs & checkDifficulty) to 1–2 daring/persuasive opening choices and checkKind="none" to steady investigative ones.`
      : `MODE: NARRATIVE ONLY (NO SKILL CHECKS). Set checkKind="none", checkStat=null, checkDifficulty=null on every choice. Do not reference dice rolls or skill checks.`,
    ``,
    `Return:`,
    ...customVoiceInstructions,
    `- A protagonist object describing who the player is (name, archetype, vivid physical appearance, concise visualPrompt for full-body oil painting, starting conditionNote, and 3–5 startingEquipped worn clothing pieces and held items across head/outerwear/outfit/accessory/leftHand/rightHand, using this story's voice IDs for any bonusStat).`,
    `- 2 distinct initial characters with kebab-case IDs, evocative roles, brief bios, accent hex colors, and detailed visualPrompts suitable for consistent oil-painted portrait generation.`,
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
  const castLines = Object.values(story.characters).map(
    (char) =>
      `- ${char.id}: ${char.name} (${char.role}) — ${char.bio}`
  );
  const locationLines = Object.values(story.locations).map(
    (loc) => `- ${loc.id}: ${loc.name} — ${loc.description}`
  );
  const lineage = getLineageNodes(story, parentNode.id).slice(-5);
  const historyLines = lineage.map(
    (node) =>
      `[Turn ${node.depth + 1} | ${node.sceneTitle}] ${node.fromChoiceLabel ? `(Chose: "${node.fromChoiceLabel}") ` : ""}${node.memorySummary || node.narration.slice(0, 140)}`
  );

  const protagonist = resolveProtagonist(story);
  const voices = resolveStoryVoices(story);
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
    parentNode.narration,
    ...parentNode.dialogue.map(
      (line) => `${line.speakerId} (${line.expression}): "${line.text}"`
    ),
    ``,
    `CURRENT GAME STATE:`,
    JSON.stringify(parentNode.stateSnapshot),
  ].join("\n");
}

export function buildContinuationPrompt(
  story: Story,
  parentNode: StoryNode,
  choice: Choice,
  checkResult?: CheckRollResult,
  enableSkillChecks = true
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
    ? `MODE: SKILL CHECKS ENABLED (2d6 + attribute). Include 1–2 meaningful white (retryable) or red (one-shot irreversible) checks alongside checkKind="none" options.`
    : `MODE: NARRATIVE ONLY (NO SKILL CHECKS). Set checkKind="none", checkStat=null, checkDifficulty=null on all choices and do not reference dice rolls or skill checks.`;

  return [
    prefix,
    ``,
    `PLAYER CHOICE TO RESOLVE:`,
    `- id: ${choice.id}`,
    `- label: ${choice.label}`,
    `- tone: ${choice.tone}`,
    choice.risk ? `- risk: ${choice.risk}` : "",
    choice.hint ? `- hint: ${choice.hint}` : "",
    ...checkBlock,
    ``,
    modeLine,
    `Write the immediate next beat resulting from this choice (Turn ${parentNode.depth + 2}).`,
    `Include 2 to 4 new choices (vary count naturally based on the tension — tight moments can have 2, open hubs 3–4).`,
    `Provide empty arrays/null optional fields if nothing new is added. Only add newCharacters or newLocations if the scene actually introduces a brand-new person or place. Leave newVoices as [] unless a profound psychological turning point genuinely awakens 1 new inner voice (only when fewer than 10 voices exist).`,
  ]
    .filter(Boolean)
    .join("\n");
}
