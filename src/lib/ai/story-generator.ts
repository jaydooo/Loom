import crypto from "node:crypto";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { DIFFICULTY_TARGET, makeCheckKey } from "../game/checks";
import {
  buildDefaultProtagonist,
  computeLoadoutSignature,
} from "../game/protagonist";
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
import {
  CLASSIC_DEFAULT_VOICES,
  inferVoiceForTone,
  normalizeStoryVoices,
  resolveStoryVoices,
  slugifyVoiceId,
} from "../game/voices";
import type {
  CharacterProfile,
  CheckDifficultyLabel,
  CheckRollResult,
  Choice,
  ChoiceCheck,
  EquippedLoadout,
  EquippableItemMeta,
  InnerVoiceStat,
  LocationProfile,
  ModelConfig,
  PrimitiveFlagValue,
  ProtagonistProfile,
  StatePatch,
  Story,
  StoryNode,
  StoryVoice,
} from "../game/types";
import { buildMockContinuation, buildMockOpening } from "./mock-story";
import { MissingApiKeyError, resolveTextModel } from "./providers";

export function extractJsonObject(raw: string): unknown {
  let text = raw.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    text = fenced[1].trim();
  }

  const start = text.indexOf("{");
  if (start === -1) {
    throw new Error("Model response did not contain a JSON object.");
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }

  if (end === -1) {
    throw new Error("Model response contained an unclosed JSON object.");
  }

  return JSON.parse(text.slice(start, end + 1)) as unknown;
}

function isNonRetryableModelError(err: unknown, abortSignal?: AbortSignal): boolean {
  if (abortSignal?.aborted) return true;
  if (err instanceof MissingApiKeyError) return true;
  if (!(err instanceof Error)) return false;
  if (err.name === "AbortError") return true;
  const statusCode =
    (err as { statusCode?: number; status?: number }).statusCode ??
    (err as { statusCode?: number; status?: number }).status;
  if (statusCode === 401 || statusCode === 403) return true;
  return /\b(401|403|unauthorized|forbidden|invalid api key|incorrect api key|authentication)\b/i.test(
    err.message
  );
}

export interface TextUsageMetrics {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
  exactCostUsd?: number;
}

function extractTextUsage(result: {
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    cachedInputTokens?: number;
    reasoningTokens?: number;
    inputTokenDetails?: { cacheReadTokens?: number };
    outputTokenDetails?: { reasoningTokens?: number };
  };
  providerMetadata?: Record<string, unknown>;
}): TextUsageMetrics {
  const u = result.usage;
  const inputTokens =
    typeof u?.inputTokens === "number" && Number.isFinite(u.inputTokens)
      ? Math.max(0, Math.round(u.inputTokens))
      : 0;
  const outputTokens =
    typeof u?.outputTokens === "number" && Number.isFinite(u.outputTokens)
      ? Math.max(0, Math.round(u.outputTokens))
      : 0;
  const rawCached = u?.cachedInputTokens ?? u?.inputTokenDetails?.cacheReadTokens;
  const cachedInputTokens =
    typeof rawCached === "number" && Number.isFinite(rawCached)
      ? Math.max(0, Math.round(rawCached))
      : 0;
  const rawReasoning = u?.reasoningTokens ?? u?.outputTokenDetails?.reasoningTokens;
  const reasoningTokens =
    typeof rawReasoning === "number" && Number.isFinite(rawReasoning)
      ? Math.max(0, Math.round(rawReasoning))
      : 0;

  let exactCostUsd: number | undefined;
  const orMeta = result.providerMetadata?.openrouter as
    | { usage?: { cost?: number } }
    | undefined;
  if (typeof orMeta?.usage?.cost === "number" && Number.isFinite(orMeta.usage.cost)) {
    exactCostUsd = Math.max(0, orMeta.usage.cost);
  }

  return {
    inputTokens,
    outputTokens,
    cachedInputTokens,
    reasoningTokens,
    ...(exactCostUsd !== undefined ? { exactCostUsd } : {}),
  };
}

async function generateStructuredWithFallback<T extends z.ZodTypeAny>({
  model,
  system,
  prompt,
  schema,
  abortSignal,
}: {
  model: LanguageModel;
  system: string;
  prompt: string;
  schema: T;
  abortSignal?: AbortSignal;
}): Promise<{ data: z.infer<T>; usage: TextUsageMetrics }> {
  try {
    const result = await generateText({
      model,
      system,
      prompt,
      output: Output.object({
        schema,
      }),
      abortSignal,
    });
    return {
      data: schema.parse(result.output),
      usage: extractTextUsage(result),
    };
  } catch (primaryErr) {
    if (isNonRetryableModelError(primaryErr, abortSignal)) {
      throw primaryErr;
    }

    const jsonSchema = JSON.stringify(z.toJSONSchema(schema));
    const fallbackResult = await generateText({
      model,
      system: `${system}\n\nIMPORTANT: Return ONLY a single valid JSON object matching the requested JSON Schema. Do not wrap in commentary or markdown.`,
      prompt: `${prompt}\n\nRespond ONLY with a single raw JSON object conforming strictly to this JSON Schema:\n${jsonSchema}`,
      abortSignal,
    });

    const parsedJson = extractJsonObject(fallbackResult.text);
    return {
      data: schema.parse(parsedJson),
      usage: extractTextUsage(fallbackResult),
    };
  }
}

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
    checkKind: "none" | "white" | "red";
    checkStat: InnerVoiceStat | null;
    checkDifficulty: CheckDifficultyLabel | null;
  }>,
  enableSkillChecks: boolean,
  voices: StoryVoice[]
): Choice[] {
  const defaultVoiceId = voices[0]?.id ?? "insight";
  const secondVoiceId = voices[1]?.id ?? defaultVoiceId;
  const mapped: Choice[] = rawChoices
    .filter((c) => c.label.trim().length > 0)
    .slice(0, 4)
    .map((c, idx) => {
      const resolvedTone = c.tone.trim()
        ? inferVoiceForTone(c.tone, voices)
        : defaultVoiceId;
      let check: ChoiceCheck | undefined;
      if (enableSkillChecks && c.checkKind !== "none") {
        const diffLabel: CheckDifficultyLabel =
          c.checkDifficulty ?? (c.checkKind === "red" ? "Challenging" : "Medium");
        check = {
          kind: c.checkKind,
          stat: c.checkStat
            ? inferVoiceForTone(c.checkStat, voices)
            : resolvedTone,
          difficulty: DIFFICULTY_TARGET[diffLabel],
          difficultyLabel: diffLabel,
        };
      }
      return {
        id: c.id.trim() || `choice-${idx + 1}`,
        label: c.label.trim(),
        tone: resolvedTone,
        hint: c.hint?.trim() || undefined,
        risk: enableSkillChecks ? (c.risk ?? undefined) : undefined,
        check,
      };
    });

  if (mapped.length >= 2) return mapped;
  const fallbackChoices: Choice[] = [
    ...mapped,
    {
      id: "press-forward",
      label: "Press forward and confront what waits ahead",
      tone: secondVoiceId,
      risk: enableSkillChecks ? "medium" : undefined,
    },
    {
      id: "observe-carefully",
      label: "Step back and study the surroundings carefully",
      tone: defaultVoiceId,
      risk: enableSkillChecks ? "low" : undefined,
    },
  ];
  return fallbackChoices.slice(0, 2);
}

function toStatePatch(
  input: LLMStatePatchInput,
  voices: StoryVoice[]
): StatePatch {
  const setFlags: Record<string, PrimitiveFlagValue> = {};
  for (const entry of input.setFlags ?? []) {
    if (entry.key.trim()) {
      setFlags[entry.key.trim()] = normalizeFlagValue(entry.value);
    }
  }
  const equipChanges: Partial<EquippedLoadout> = {};
  for (const entry of input.equipChanges ?? []) {
    equipChanges[entry.slot] = entry.itemName?.trim() || null;
  }
  const itemDetails: EquippableItemMeta[] = (input.itemDetails ?? [])
    .filter((d) => d.name.trim().length > 0)
    .map((d) => ({
      name: d.name.trim(),
      slot: d.slot,
      description: d.description.trim(),
      visualDetail: d.visualDetail.trim(),
      ...(d.bonusStat && d.bonusDelta > 0
        ? {
            statBonuses: {
              [inferVoiceForTone(d.bonusStat, voices)]: clampInt(
                d.bonusDelta,
                0,
                1
              ),
            },
          }
        : {}),
    }));

  const statDeltas: Record<string, number> = {};
  if (Array.isArray(input.statDeltas)) {
    for (const entry of input.statDeltas) {
      if (!entry.stat?.trim()) continue;
      const resolvedId = inferVoiceForTone(entry.stat, voices);
      statDeltas[resolvedId] = clampInt(
        (statDeltas[resolvedId] ?? 0) + (entry.delta ?? 0),
        -3,
        3
      );
    }
  } else if (input.statDeltas && typeof input.statDeltas === "object") {
    for (const [k, val] of Object.entries(
      input.statDeltas as Record<string, number>
    )) {
      if (typeof val === "number" && val !== 0) {
        const resolvedId = inferVoiceForTone(k, voices);
        statDeltas[resolvedId] = clampInt(val, -3, 3);
      }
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
    statDeltas,
    ...(Object.keys(equipChanges).length > 0 ? { equipChanges } : {}),
    ...(itemDetails.length > 0 ? { itemDetails } : {}),
    ...(input.conditionNote?.trim()
      ? { conditionNote: input.conditionNote.trim() }
      : {}),
  };
}

export interface GeneratedOpeningResult {
  voices: StoryVoice[];
  protagonist: ProtagonistProfile;
  characters: Record<string, CharacterProfile>;
  locations: Record<string, LocationProfile>;
  rootNode: StoryNode;
  usage?: TextUsageMetrics;
}

export async function generateOpening(
  input: OpeningPromptInput,
  modelConfig: ModelConfig,
  apiKeyOverride?: string,
  abortSignal?: AbortSignal
): Promise<GeneratedOpeningResult> {
  if (modelConfig.textProvider === "mock") {
    return buildMockOpening(input, modelConfig.enableSkillChecks ?? true);
  }

  const model = resolveTextModel(
    modelConfig.textProvider,
    modelConfig.textModel,
    apiKeyOverride,
    modelConfig.customBaseUrl
  );

  const enableSkillChecks = modelConfig.enableSkillChecks ?? true;

  const { data, usage } = await generateStructuredWithFallback({
    model,
    system: NARRATIVE_SYSTEM_PROMPT,
    prompt: buildOpeningPrompt(input, enableSkillChecks),
    schema: OpeningBeatSchema,
    abortSignal,
  });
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

  const baseProtagonist = buildDefaultProtagonist(input.title, input.genre);
  const protagonist: ProtagonistProfile = {
    name: data.protagonist?.name?.trim() || baseProtagonist.name,
    archetype: data.protagonist?.archetype?.trim() || baseProtagonist.archetype,
    appearance:
      data.protagonist?.appearance?.trim() || baseProtagonist.appearance,
    visualPrompt:
      data.protagonist?.visualPrompt?.trim() ||
      data.protagonist?.appearance?.trim() ||
      baseProtagonist.visualPrompt,
  };

  const llmVoices = normalizeStoryVoices(data.voices ?? [], input.title);
  const voices: StoryVoice[] =
    input.customVoices && input.customVoices.length > 0
      ? normalizeStoryVoices(
          input.customVoices.map((cv, idx) => {
            const matched = llmVoices.find(
              (lv) =>
                lv.name.toLowerCase() === cv.name.trim().toLowerCase() ||
                lv.id === slugifyVoiceId(cv.name)
            );
            return {
              id: slugifyVoiceId(cv.name),
              name: cv.name,
              persona: cv.persona?.trim() || matched?.persona,
              color: cv.color?.trim() || matched?.color,
              startingLevel: cv.startingLevel ?? matched?.startingLevel ?? 5,
            };
          }),
          input.title
        )
      : llmVoices.length >= 2
        ? llmVoices
        : CLASSIC_DEFAULT_VOICES;

  const statePatch = toStatePatch(data.statePatch, voices);
  const startEquipChanges: Partial<EquippedLoadout> = {
    ...(statePatch.equipChanges ?? {}),
  };
  const startItemDetails: EquippableItemMeta[] = [
    ...(statePatch.itemDetails ?? []),
  ];
  const startInventory = new Set<string>(statePatch.addInventory ?? []);
  for (const eq of data.protagonist?.startingEquipped ?? []) {
    const cleanName = eq.itemName.trim();
    if (!cleanName) continue;
    startInventory.add(cleanName);
    startEquipChanges[eq.slot] = cleanName;
    startItemDetails.push({
      name: cleanName,
      slot: eq.slot,
      description: eq.description.trim(),
      visualDetail: eq.visualDetail.trim(),
      ...(eq.bonusStat && eq.bonusDelta > 0
        ? {
            statBonuses: {
              [inferVoiceForTone(eq.bonusStat, voices)]: clampInt(
                eq.bonusDelta,
                0,
                1
              ),
            },
          }
        : {}),
    });
  }
  const mergedOpeningPatch: StatePatch = {
    ...statePatch,
    addInventory: Array.from(startInventory),
    equipChanges: startEquipChanges,
    itemDetails: startItemDetails,
    conditionNote:
      data.protagonist?.conditionNote?.trim() || statePatch.conditionNote,
  };

  const stateSnapshot = applyStatePatch(
    createInitialGameState(voices),
    mergedOpeningPatch,
    data.memorySummary,
    1,
    undefined,
    voices
  );
  protagonist.bodyPortraitSignature = computeLoadoutSignature(
    protagonist,
    stateSnapshot.equipped ?? {},
    stateSnapshot.conditionNote
  );

  const firstCharId = data.characters[0]?.id ?? "narrator";
  const dialogue = data.dialogue.map((line) => ({
    ...line,
    speakerId: characters[line.speakerId] ? line.speakerId : firstCharId,
  }));

  const innerVoices = (data.innerVoices ?? [])
    .filter((v) => v.text.trim().length > 0)
    .slice(0, 2)
    .map((v) => ({
      ...v,
      stat: inferVoiceForTone(v.stat, voices),
      text: v.text.trim(),
    }));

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
    choices: normalizeChoices(data.choices, enableSkillChecks, voices),
    statePatch: mergedOpeningPatch,
    stateSnapshot,
    memorySummary: data.memorySummary,
    createdAt: new Date().toISOString(),
    generatedBy: `${modelConfig.textProvider}/${modelConfig.textModel}`,
  };

  return { voices, protagonist, characters, locations, rootNode, usage };
}

export interface GeneratedBeatResult {
  node: StoryNode;
  newCharacters: Record<string, CharacterProfile>;
  newLocations: Record<string, LocationProfile>;
  newVoices?: StoryVoice[];
  usage?: TextUsageMetrics;
}

export async function generateBeat(
  story: Story,
  parentNode: StoryNode,
  choice: Choice,
  modelConfig: ModelConfig,
  apiKeyOverride?: string,
  abortSignal?: AbortSignal,
  checkResult?: CheckRollResult
): Promise<GeneratedBeatResult> {
  const enableSkillChecks = modelConfig.enableSkillChecks ?? true;
  if (modelConfig.textProvider === "mock") {
    return buildMockContinuation(
      story,
      parentNode,
      choice,
      modelConfig.mockLatencyMs,
      abortSignal,
      checkResult,
      enableSkillChecks
    );
  }

  const model = resolveTextModel(
    modelConfig.textProvider,
    modelConfig.textModel,
    apiKeyOverride,
    modelConfig.customBaseUrl
  );

  const { data, usage } = await generateStructuredWithFallback({
    model,
    system: NARRATIVE_SYSTEM_PROMPT,
    prompt: buildContinuationPrompt(
      story,
      parentNode,
      choice,
      checkResult,
      enableSkillChecks
    ),
    schema: NextBeatSchema,
    abortSignal,
  });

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

  const existingVoices = resolveStoryVoices(story);
  const existingVoiceIds = new Set(existingVoices.map((v) => v.id));
  const rawNewVoices =
    existingVoices.length < 10
      ? normalizeStoryVoices(data.newVoices ?? [], story.title).filter(
          (v) => !existingVoiceIds.has(v.id)
        )
      : [];
  const newVoices = rawNewVoices.slice(0, Math.min(1, 10 - existingVoices.length));
  const allVoices = [...existingVoices, ...newVoices];

  const statePatch = toStatePatch(data.statePatch, allVoices);
  const nextDepth = parentNode.depth + 1;
  const checkOutcome = checkResult
    ? { checkKey: makeCheckKey(parentNode.id, choice.id), result: checkResult }
    : undefined;
  const stateSnapshot = applyStatePatch(
    parentNode.stateSnapshot,
    statePatch,
    data.memorySummary,
    nextDepth + 1,
    checkOutcome,
    allVoices
  );

  const innerVoices = (data.innerVoices ?? [])
    .filter((v) => v.text.trim().length > 0)
    .slice(0, 2)
    .map((v) => ({
      ...v,
      stat: inferVoiceForTone(v.stat, allVoices),
      text: v.text.trim(),
    }));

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
    choices: normalizeChoices(data.choices, enableSkillChecks, allVoices),
    checkResult,
    statePatch,
    stateSnapshot,
    memorySummary: data.memorySummary,
    createdAt: new Date().toISOString(),
    generatedBy: `${modelConfig.textProvider}/${modelConfig.textModel}`,
  };

  return {
    node,
    newCharacters,
    newLocations,
    ...(newVoices.length > 0 ? { newVoices } : {}),
    usage,
  };
}
