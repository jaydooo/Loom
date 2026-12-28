import crypto from "node:crypto";
import { generateText, Output } from "ai";
import {
  NextBeatSchema,
  OpeningBeatSchema,
  type LLMStatePatchInput,
} from "../game/schema";
import {
  NARRATIVE_SYSTEM_PROMPT,
  applyStatePatch,
  buildContinuationPrompt,
  buildOpeningPrompt,
  createInitialGameState,
  type OpeningPromptInput,
} from "../game/state-engine";
import type {
  CharacterProfile,
  Choice,
  LocationProfile,
  ModelConfig,
  PrimitiveFlagValue,
  StatePatch,
  Story,
  StoryNode,
} from "../game/types";
import { buildMockContinuation, buildMockOpening } from "./mock-story";
import { resolveTextModel } from "./providers";

function normalizeFlagValue(raw: string): PrimitiveFlagValue {
  if (raw === "true") return true;
  if (raw === "false") return false;
  const num = Number(raw);
  if (raw.trim() !== "" && Number.isFinite(num)) return num;
  return raw;
}

function normalizeHexColor(raw: string, fallback = "#38bdf8"): string {
  const trimmed = raw.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : fallback;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function normalizeChoices(
  rawChoices: Array<{
    id: string;
    label: string;
    tone: string;
    hint: string | null;
    risk: "low" | "medium" | "high" | null;
  }>
): Choice[] {
  const mapped: Choice[] = rawChoices
    .filter((c) => c.label.trim().length > 0)
    .slice(0, 4)
    .map((c, idx) => ({
      id: c.id.trim() || `choice-${idx + 1}`,
      label: c.label.trim(),
      tone: c.tone.trim() || "bold",
      hint: c.hint?.trim() || undefined,
      risk: c.risk ?? undefined,
    }));

  if (mapped.length >= 2) return mapped;
  const fallbackChoices: Choice[] = [
    ...mapped,
    {
      id: "press-forward",
      label: "Press forward and confront what waits ahead",
      tone: "bold",
      risk: "medium",
    },
    {
      id: "observe-carefully",
      label: "Step back and study the surroundings carefully",
      tone: "analytical",
      risk: "low",
    },
  ];
  return fallbackChoices.slice(0, 2);
}

function toStatePatch(input: LLMStatePatchInput): StatePatch {
  const setFlags: Record<string, PrimitiveFlagValue> = {};
  for (const entry of input.setFlags ?? []) {
    if (entry.key.trim()) {
      setFlags[entry.key.trim()] = normalizeFlagValue(entry.value);
    }
  }
  return {
    addInventory: (input.addInventory ?? []).filter(Boolean),
    removeInventory: (input.removeInventory ?? []).filter(Boolean),
    setFlags,
    relationshipDeltas: (input.relationshipDeltas ?? []).map((entry) => ({
      characterId: entry.characterId,
      delta: clampInt(entry.delta, -3, 3),
      note: entry.note?.trim() || undefined,
    })),
    statDeltas: {
      resolve: clampInt(input.statDeltas?.resolve ?? 0, -3, 3),
      insight: clampInt(input.statDeltas?.insight ?? 0, -3, 3),
      clout: clampInt(input.statDeltas?.clout ?? 0, -3, 3),
    },
  };
}

export interface GeneratedOpeningResult {
  characters: Record<string, CharacterProfile>;
  locations: Record<string, LocationProfile>;
  rootNode: StoryNode;
}

export async function generateOpening(
  input: OpeningPromptInput,
  modelConfig: ModelConfig,
  apiKeyOverride?: string,
  abortSignal?: AbortSignal
): Promise<GeneratedOpeningResult> {
  if (modelConfig.textProvider === "mock") {
    return buildMockOpening(input);
  }

  const model = resolveTextModel(
    modelConfig.textProvider,
    modelConfig.textModel,
    apiKeyOverride
  );

  const result = await generateText({
    model,
    system: NARRATIVE_SYSTEM_PROMPT,
    prompt: buildOpeningPrompt(input),
    output: Output.object({
      schema: OpeningBeatSchema,
    }),
    abortSignal,
  });

  const data = result.output;
  const characters: Record<string, CharacterProfile> = {};
  for (const c of data.characters) {
    characters[c.id] = {
      id: c.id,
      name: c.name,
      role: c.role,
      bio: c.bio,
      visualPrompt: c.visualPrompt,
      accentColor: normalizeHexColor(c.accentColor),
      portraits: {},
    };
  }

  const locations: Record<string, LocationProfile> = {
    [data.location.id]: {
      id: data.location.id,
      name: data.location.name,
      description: data.location.description,
      visualPrompt: data.location.visualPrompt,
      moodColor: normalizeHexColor(data.location.moodColor),
    },
  };

  const statePatch = toStatePatch(data.statePatch);
  const stateSnapshot = applyStatePatch(
    createInitialGameState(),
    statePatch,
    data.memorySummary,
    1
  );

  const firstCharId = data.characters[0]?.id ?? "narrator";
  const dialogue = data.dialogue.map((line) => ({
    ...line,
    speakerId: characters[line.speakerId] ? line.speakerId : firstCharId,
  }));

  const innerVoices = (data.innerVoices ?? [])
    .filter((v) => v.text.trim().length > 0)
    .slice(0, 2)
    .map((v) => ({ ...v, text: v.text.trim() }));

  const rootNode: StoryNode = {
    id: `node-${crypto.randomUUID().slice(0, 8)}`,
    parentNodeId: null,
    fromChoiceId: null,
    fromChoiceLabel: null,
    depth: 0,
    sceneTitle: data.sceneTitle,
    locationId: data.location.id,
    mood: data.mood,
    narration: data.narration,
    dialogue,
    innerVoices,
    choices: normalizeChoices(data.choices),
    statePatch,
    stateSnapshot,
    memorySummary: data.memorySummary,
    createdAt: new Date().toISOString(),
    generatedBy: `${modelConfig.textProvider}/${modelConfig.textModel}`,
  };

  return { characters, locations, rootNode };
}

export interface GeneratedBeatResult {
  node: StoryNode;
  newCharacters: Record<string, CharacterProfile>;
  newLocations: Record<string, LocationProfile>;
}

export async function generateBeat(
  story: Story,
  parentNode: StoryNode,
  choice: Choice,
  modelConfig: ModelConfig,
  apiKeyOverride?: string,
  abortSignal?: AbortSignal
): Promise<GeneratedBeatResult> {
  if (modelConfig.textProvider === "mock") {
    return buildMockContinuation(
      story,
      parentNode,
      choice,
      modelConfig.mockLatencyMs,
      abortSignal
    );
  }

  const model = resolveTextModel(
    modelConfig.textProvider,
    modelConfig.textModel,
    apiKeyOverride
  );

  const result = await generateText({
    model,
    system: NARRATIVE_SYSTEM_PROMPT,
    prompt: buildContinuationPrompt(story, parentNode, choice),
    output: Output.object({
      schema: NextBeatSchema,
    }),
    abortSignal,
  });

  const data = result.output;

  const newCharacters: Record<string, CharacterProfile> = {};
  for (const c of data.newCharacters ?? []) {
    if (!story.characters[c.id]) {
      newCharacters[c.id] = {
        id: c.id,
        name: c.name,
        role: c.role,
        bio: c.bio,
        visualPrompt: c.visualPrompt,
        accentColor: normalizeHexColor(c.accentColor),
        portraits: {},
      };
    }
  }

  const newLocations: Record<string, LocationProfile> = {};
  for (const loc of data.newLocations ?? []) {
    if (!story.locations[loc.id]) {
      newLocations[loc.id] = {
        id: loc.id,
        name: loc.name,
        description: loc.description,
        visualPrompt: loc.visualPrompt,
        moodColor: normalizeHexColor(loc.moodColor),
      };
    }
  }

  const knownCharacters = { ...story.characters, ...newCharacters };
  const knownLocations = { ...story.locations, ...newLocations };
  const fallbackCharId = Object.keys(knownCharacters)[0] ?? "narrator";
  const resolvedLocationId = knownLocations[data.locationId]
    ? data.locationId
    : parentNode.locationId;

  const dialogue = data.dialogue.map((line) => ({
    ...line,
    speakerId: knownCharacters[line.speakerId] ? line.speakerId : fallbackCharId,
  }));

  const statePatch = toStatePatch(data.statePatch);
  const nextDepth = parentNode.depth + 1;
  const stateSnapshot = applyStatePatch(
    parentNode.stateSnapshot,
    statePatch,
    data.memorySummary,
    nextDepth + 1
  );

  const innerVoices = (data.innerVoices ?? [])
    .filter((v) => v.text.trim().length > 0)
    .slice(0, 2)
    .map((v) => ({ ...v, text: v.text.trim() }));

  const node: StoryNode = {
    id: `node-${crypto.randomUUID().slice(0, 8)}`,
    parentNodeId: parentNode.id,
    fromChoiceId: choice.id,
    fromChoiceLabel: choice.label,
    depth: nextDepth,
    sceneTitle: data.sceneTitle,
    locationId: resolvedLocationId,
    mood: data.mood,
    narration: data.narration,
    dialogue,
    innerVoices,
    choices: normalizeChoices(data.choices),
    statePatch,
    stateSnapshot,
    memorySummary: data.memorySummary,
    createdAt: new Date().toISOString(),
    generatedBy: `${modelConfig.textProvider}/${modelConfig.textModel}`,
  };

  return { node, newCharacters, newLocations };
}
