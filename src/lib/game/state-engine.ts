import type {
  Choice,
  GameState,
  StatePatch,
  Story,
  StoryNode,
} from "./types";

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function createInitialGameState(): GameState {
  return {
    turn: 1,
    stats: {
      resolve: 5,
      insight: 5,
      clout: 4,
    },
    inventory: [],
    flags: {},
    relationships: {},
    arcNotes: [],
  };
}

export function applyStatePatch(
  prev: GameState,
  patch: StatePatch,
  memorySummary: string,
  nextTurn: number
): GameState {
  const inventorySet = new Set(prev.inventory);
  for (const item of patch.addInventory ?? []) {
    const clean = item.trim();
    if (clean) inventorySet.add(clean);
  }
  for (const item of patch.removeInventory ?? []) {
    inventorySet.delete(item.trim());
  }

  const flags = { ...prev.flags, ...(patch.setFlags ?? {}) };

  const relationships = { ...prev.relationships };
  for (const entry of patch.relationshipDeltas ?? []) {
    const current = relationships[entry.characterId] ?? { score: 0, note: "" };
    relationships[entry.characterId] = {
      score: clamp(current.score + entry.delta, -5, 5),
      note: entry.note?.trim() || current.note,
    };
  }

  const stats = {
    resolve: clamp(prev.stats.resolve + (patch.statDeltas?.resolve ?? 0), 0, 10),
    insight: clamp(prev.stats.insight + (patch.statDeltas?.insight ?? 0), 0, 10),
    clout: clamp(prev.stats.clout + (patch.statDeltas?.clout ?? 0), 0, 10),
  };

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
- Include 1–2 brief passive innerVoices (stat: insight | psyche | resolve | clout; difficulty: Trivial | Easy | Medium | Hard | Legendary; outcome: Success | Failure) — sharp, evocative interior interjections noticing lies, atmosphere, grit, or leverage.
- Always present 2 to 4 genuinely distinct choices (never filler!). Each choice should represent a meaningful shift in approach, risk, tone, alliance, or resource use.
- Track continuity faithfully using stats (resolve, insight, clout), inventory items, story flags, and character relationship scores.
- Only introduce a new character or location when the narrative truly warrants it; otherwise reuse existing characterId and locationId values so visual transitions remain instant and consistent.
- Never repeat the exact wording of the previous scene. Advance the stakes every turn.`;

export interface OpeningPromptInput {
  title: string;
  genre: string;
  premise: string;
  artStyle: string;
}

export function buildOpeningPrompt(input: OpeningPromptInput): string {
  return [
    `Create the opening scene for a new interactive CYOA / semi-visual novel.`,
    `Title: ${input.title}`,
    `Genre: ${input.genre}`,
    `Art Style: ${input.artStyle}`,
    `Premise: ${input.premise}`,
    ``,
    `Return:`,
    `- 2 distinct initial characters with kebab-case IDs, evocative roles, brief bios, accent hex colors, and detailed visualPrompts suitable for consistent portrait generation.`,
    `- 1 starting location with a kebab-case ID, description, moodColor hex, and detailed visualPrompt suitable for a wide 16:9 atmospheric backdrop.`,
    `- An atmospheric opening scene (narration + 1–2 dialogue lines using those character IDs) and 3 distinct opening choices (varied risk & tone).`,
    `- Starting statePatch (1–2 signature starting inventory items and 1–2 initial flags if helpful).`,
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

  return [
    `STORY BIBLE`,
    `Title: ${story.title}`,
    `Genre: ${story.genre}`,
    `Art Style: ${story.artStyle}`,
    `Premise: ${story.premise}`,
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
  choice: Choice
): string {
  const prefix = buildContinuationPrefix(story, parentNode);
  return [
    prefix,
    ``,
    `PLAYER CHOICE TO RESOLVE:`,
    `- id: ${choice.id}`,
    `- label: ${choice.label}`,
    `- tone: ${choice.tone}`,
    choice.risk ? `- risk: ${choice.risk}` : "",
    choice.hint ? `- hint: ${choice.hint}` : "",
    ``,
    `Write the immediate next beat resulting from this choice (Turn ${parentNode.depth + 2}).`,
    `Include 2 to 4 new choices (vary count naturally based on the tension — tight moments can have 2, open hubs 3–4).`,
    `Provide empty arrays/omitted optional fields if nothing new is added. Only add newCharacters or newLocations if the scene actually introduces a brand-new person or place.`,
  ]
    .filter(Boolean)
    .join("\n");
}
