import crypto from "node:crypto";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import {
  DIFFICULTY_TARGET,
  buildFailedWhiteCheckRecord,
  getCheckKey,
  getEffectiveCheck,
  reflectionVoice,
} from "../game/checks";
import {
  DEFAULT_ITEM_CATALOG,
  buildDefaultProtagonist,
  computeLoadoutSignature,
  inferItemMeta,
  resolveCharacterLoadout,
} from "../game/protagonist";
import {
  normalizeClueTags,
  resolveOpeningLoadout,
} from "../game/inventory";
import {
  LLMArtVibesReplySchema,
  LLMBlueprintSchema,
  LLMCharacterPitchReplySchema,
  LLMSessionZeroReplySchema,
  LLMWorldPitchReplySchema,
  NextBeatSchema,
  FailedCheckBeatSchema,
  OpeningBeatSchema,
  type LLMStatePatchInput,
} from "../game/schema";
import {
  DEFAULT_WORLD_TONE_DIALS,
  NARRATIVE_SYSTEM_PROMPT,
  applyStatePatch,
  buildArtVibesPrompt,
  buildBlueprintPrompt,
  buildCharacterPitchPrompt,
  buildContinuationPrompt,
  readFailureReflection,
  buildOpeningPrompt,
  buildSessionZeroPrompt,
  buildWorldPitchPrompt,
  createInitialGameState,
  formatToneDialsDirective,
  relationshipToStartingScore,
  type ArtVibesInput,
  type BlueprintPromptInput,
  type CharacterPitchInput,
  type OpeningPromptInput,
  type SessionZeroChatInput,
  type WorldPitchInput,
} from "../game/state-engine";
import {
  CLASSIC_DEFAULT_VOICES,
  VOICE_PALETTE,
  inferVoiceForTone,
  normalizeStoryVoices,
  slugifyVoiceId,
} from "../game/voices";
import { resolveActiveWorld } from "../game/world-lineage";
import type {
  ArtVibeCandidate,
  BranchDiscoveries,
  CharacterConceptOption,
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
  ReasoningEffort,
  StatePatch,
  Story,
  StoryBlueprint,
  StoryNode,
  StoryVoice,
  TextProviderId,
  WorldSeedOption,
} from "../game/types";
import {
  coerceJsonForSchema,
  extractJsonObject,
  hasMeaningfulContent,
} from "./json-repair";
import {
  buildMockArtVibes,
  buildMockBlueprint,
  buildMockCharacterPitch,
  buildMockContinuation,
  buildMockOpening,
  buildMockSessionZeroTurn,
  buildMockWorldPitch,
} from "./mock-story";
import { MissingApiKeyError, resolveTextModel } from "./providers";
import { formatProviderError } from "./provider-errors";
import {
  buildTextProviderOptions,
  isRefuselessBaseUrl,
  isUnsupportedReasoningParamError,
  refuselessSupportsOff,
  resolveEffectiveReasoningEffort,
  resolveMaxOutputTokensForEffort,
} from "./reasoning-options";
import { buildVoicePerformanceDirective } from "./voice-markup";

export { extractJsonObject };

function clampText(
  str: string | undefined | null,
  max: number,
  fallback = ""
): string {
  const clean = (str ?? "").trim();
  const value = clean || fallback;
  return value.length > max ? value.slice(0, max).trimEnd() : value;
}

function isNonRetryableModelError(err: unknown, abortSignal?: AbortSignal): boolean {
  if (abortSignal?.aborted) return true;
  if (err instanceof MissingApiKeyError) return true;
  if (!(err instanceof Error)) return false;
  if (err.name === "AbortError") return true;
  return formatProviderError(err).isNonRetryable;
}

function defaultSleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error
        ? signal.reason
        : Object.assign(new Error("Aborted"), { name: "AbortError" })
    );
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(
        signal?.reason instanceof Error
          ? signal.reason
          : Object.assign(new Error("Aborted"), { name: "AbortError" })
      );
    };
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function runWithTransientRetry<T>(
  fn: () => Promise<T>,
  abortSignal?: AbortSignal,
  sleepFn: (ms: number, signal?: AbortSignal) => Promise<void> = defaultSleepWithAbort,
  maxRetries = 2
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (abortSignal?.aborted || (err instanceof Error && err.name === "AbortError")) {
        throw err;
      }
      const info = formatProviderError(err);
      if (!info.isTransientRetryable || attempt >= maxRetries) {
        throw err;
      }
      const defaultDelayMs = attempt === 0 ? 1500 : 3500;
      const delayMs =
        info.retryAfterSeconds !== undefined
          ? Math.min(8000, Math.max(500, Math.round(info.retryAfterSeconds * 1000)))
          : defaultDelayMs;
      attempt += 1;
      await sleepFn(delayMs, abortSignal);
    }
  }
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
  const meta = result.providerMetadata;
  for (const key of ["openrouter", "custom", "runware"]) {
    const entry = meta?.[key] as { usage?: { cost?: number } } | undefined;
    if (typeof entry?.usage?.cost === "number" && Number.isFinite(entry.usage.cost)) {
      exactCostUsd = Math.max(0, entry.usage.cost);
      break;
    }
  }

  return {
    inputTokens,
    outputTokens,
    cachedInputTokens,
    reasoningTokens,
    ...(exactCostUsd !== undefined ? { exactCostUsd } : {}),
  };
}

const DEFAULT_MAX_OUTPUT_TOKENS = 8192;

function extractErrorText(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;
  const candidate = (err as { text?: unknown }).text;
  return typeof candidate === "string" && candidate.trim().length > 0
    ? candidate
    : null;
}

function extractErrorUsage(err: unknown): TextUsageMetrics | null {
  if (!err || typeof err !== "object") return null;
  const usage = (err as { usage?: unknown }).usage;
  if (!usage || typeof usage !== "object") return null;
  return extractTextUsage({
    usage: usage as Parameters<typeof extractTextUsage>[0]["usage"],
    providerMetadata: (
      err as { providerMetadata?: Record<string, unknown> }
    ).providerMetadata,
  });
}

export async function generateStructuredWithFallback<T extends z.ZodTypeAny>({
  model,
  provider,
  modelId,
  reasoningEffort,
  customBaseUrl,
  promptCacheKey,
  system,
  prompt,
  schema,
  abortSignal,
  maxOutputTokens = DEFAULT_MAX_OUTPUT_TOKENS,
  sleepFn = defaultSleepWithAbort,
}: {
  model: LanguageModel;
  provider?: TextProviderId;
  modelId?: string;
  reasoningEffort?: ReasoningEffort;
  customBaseUrl?: string;
  promptCacheKey?: string;
  system: string;
  prompt: string;
  schema: T;
  abortSignal?: AbortSignal;
  maxOutputTokens?: number;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
}): Promise<{ data: z.infer<T>; usage: TextUsageMetrics }> {
  const tryRecoverFromText = (rawText: string): z.infer<T> => {
    const parsedJson = extractJsonObject(rawText);
    const coerced = coerceJsonForSchema(parsedJson, schema);
    if (!hasMeaningfulContent(coerced)) {
      throw new Error("Model response returned empty structured content.");
    }
    return coerced;
  };

  const jsonSchema = JSON.stringify(z.toJSONSchema(schema));
  const schemaSystem = `${system}\n\nIMPORTANT: Return ONLY a single valid JSON object matching the requested JSON Schema. Do not wrap in commentary, thinking tags, or markdown.`;
  const schemaPrompt = `${prompt}\n\nRespond ONLY with a single raw JSON object conforming strictly to this JSON Schema:\n${jsonSchema}`;

  const effectiveMaxOutputTokens = resolveMaxOutputTokensForEffort(
    maxOutputTokens,
    reasoningEffort
  );
  const reasoningCtx = { customBaseUrl, promptCacheKey };
  const rawProviderOptions =
    provider && modelId
      ? buildTextProviderOptions(provider, modelId, reasoningEffort, reasoningCtx)
      : undefined;
  const providerOptions = rawProviderOptions as
    | Parameters<typeof generateText>[0]["providerOptions"]
    | undefined;

  const isRefuseless =
    provider === "custom" && isRefuselessBaseUrl(customBaseUrl);
  const canDisableRefuselessThinking =
    Boolean(isRefuseless && modelId && refuselessSupportsOff(modelId));
  const lowHoldProviderOptions = (
    provider && canDisableRefuselessThinking && modelId
      ? buildTextProviderOptions(provider, modelId, "none", reasoningCtx)
      : undefined
  ) as Parameters<typeof generateText>[0]["providerOptions"] | undefined;
  const cacheOnlyProviderOptions = (
    provider && isRefuseless && modelId && promptCacheKey
      ? buildTextProviderOptions(provider, modelId, "default", reasoningCtx)
      : undefined
  ) as Parameters<typeof generateText>[0]["providerOptions"] | undefined;

  const useJsonModeFirst = provider === "custom" || provider === "runware";
  let attemptedCreditHoldRetry = false;

  const callGenerate = (params: Parameters<typeof generateText>[0]) =>
    runWithTransientRetry(
      () => generateText({ maxRetries: 0, ...params }),
      abortSignal,
      sleepFn
    );

  if (useJsonModeFirst) {
    let sawLengthTruncation = false;
    try {
      const result = await callGenerate({
        model,
        system: schemaSystem,
        prompt: schemaPrompt,
        output: Output.json(),
        maxOutputTokens: effectiveMaxOutputTokens,
        ...(providerOptions ? { providerOptions } : {}),
        abortSignal,
      });
      if (result.finishReason === "length") {
        sawLengthTruncation = true;
      }
      const recovered = tryRecoverFromText(result.text);
      return {
        data: recovered,
        usage: extractTextUsage(result),
      };
    } catch (primaryErr) {
      if (abortSignal?.aborted || (primaryErr instanceof Error && primaryErr.name === "AbortError")) {
        throw primaryErr;
      }
      const errFinishReason =
        primaryErr && typeof primaryErr === "object"
          ? (primaryErr as { finishReason?: unknown }).finishReason
          : undefined;
      if (
        errFinishReason === "length" ||
        (errFinishReason &&
          typeof errFinishReason === "object" &&
          (errFinishReason as { unified?: unknown }).unified === "length")
      ) {
        sawLengthTruncation = true;
      }
      const primaryInfo = formatProviderError(primaryErr);

      if (
        primaryInfo.isCreditHoldError &&
        !attemptedCreditHoldRetry &&
        effectiveMaxOutputTokens > 4096
      ) {
        attemptedCreditHoldRetry = true;
        console.warn(
          `[llm] ${provider}/${modelId} credit hold too large at ${effectiveMaxOutputTokens} tokens; retrying once at 4096.`
        );
        const holdRetryOptions = lowHoldProviderOptions ?? cacheOnlyProviderOptions;
        const holdRetryResult = await callGenerate({
          model,
          system: schemaSystem,
          prompt: schemaPrompt,
          output: Output.json(),
          maxOutputTokens: 4096,
          ...(holdRetryOptions ? { providerOptions: holdRetryOptions } : {}),
          abortSignal,
        });
        return {
          data: tryRecoverFromText(holdRetryResult.text),
          usage: extractTextUsage(holdRetryResult),
        };
      }

      if (isNonRetryableModelError(primaryErr, abortSignal)) {
        throw primaryErr;
      }
      if (providerOptions && isUnsupportedReasoningParamError(primaryErr)) {
        console.warn(
          `[llm] ${provider}/${modelId} rejected reasoning effort "${reasoningEffort}"; retrying without it.`
        );
        try {
          const retryResult = await callGenerate({
            model,
            system: schemaSystem,
            prompt: schemaPrompt,
            output: Output.json(),
            maxOutputTokens,
            ...(cacheOnlyProviderOptions
              ? { providerOptions: cacheOnlyProviderOptions }
              : {}),
            abortSignal,
          });
          return {
            data: tryRecoverFromText(retryResult.text),
            usage: extractTextUsage(retryResult),
          };
        } catch (retryErr) {
          if (isNonRetryableModelError(retryErr, abortSignal)) {
            throw retryErr;
          }
          // Fall through to recovery / plain JSON retry.
        }
      }
      const errText = extractErrorText(primaryErr);
      if (errText) {
        try {
          const recovered = tryRecoverFromText(errText);
          return {
            data: recovered,
            usage: extractErrorUsage(primaryErr) ?? {
              inputTokens: 0,
              outputTokens: 0,
              cachedInputTokens: 0,
              reasoningTokens: 0,
            },
          };
        } catch {
          // Fall through to plain JSON retry.
        }
      }

      const fallbackProviderOptions =
        sawLengthTruncation && canDisableRefuselessThinking && reasoningEffort !== "none"
          ? lowHoldProviderOptions
          : cacheOnlyProviderOptions;
      const fallbackResult = await callGenerate({
        model,
        system: schemaSystem,
        prompt: `${schemaPrompt}\n\nEnsure valid minified JSON with double-quoted keys, exact camelCase property names, and no trailing commas or truncation.`,
        maxOutputTokens,
        ...(fallbackProviderOptions ? { providerOptions: fallbackProviderOptions } : {}),
        abortSignal,
      });
      return {
        data: tryRecoverFromText(fallbackResult.text),
        usage: extractTextUsage(fallbackResult),
      };
    }
  }

  try {
    const result = await callGenerate({
      model,
      system,
      prompt,
      output: Output.object({
        schema,
      }),
      maxOutputTokens: effectiveMaxOutputTokens,
      ...(providerOptions ? { providerOptions } : {}),
      abortSignal,
    });
    return {
      data: schema.parse(result.output),
      usage: extractTextUsage(result),
    };
  } catch (primaryErr) {
    if (abortSignal?.aborted || (primaryErr instanceof Error && primaryErr.name === "AbortError")) {
      throw primaryErr;
    }
    const primaryInfo = formatProviderError(primaryErr);

    if (
      primaryInfo.isCreditHoldError &&
      !attemptedCreditHoldRetry &&
      effectiveMaxOutputTokens > 4096
    ) {
      attemptedCreditHoldRetry = true;
      console.warn(
        `[llm] ${provider}/${modelId} credit hold too large at ${effectiveMaxOutputTokens} tokens; retrying once at 4096.`
      );
      const holdRetryResult = await callGenerate({
        model,
        system,
        prompt,
        output: Output.object({ schema }),
        maxOutputTokens: 4096,
        abortSignal,
      });
      return {
        data: schema.parse(holdRetryResult.output),
        usage: extractTextUsage(holdRetryResult),
      };
    }

    if (isNonRetryableModelError(primaryErr, abortSignal)) {
      throw primaryErr;
    }

    if (providerOptions && isUnsupportedReasoningParamError(primaryErr)) {
      console.warn(
        `[llm] ${provider}/${modelId} rejected reasoning effort "${reasoningEffort}"; retrying without it.`
      );
      try {
        const retryResult = await callGenerate({
          model,
          system,
          prompt,
          output: Output.object({ schema }),
          maxOutputTokens,
          abortSignal,
        });
        return {
          data: schema.parse(retryResult.output),
          usage: extractTextUsage(retryResult),
        };
      } catch (retryErr) {
        if (isNonRetryableModelError(retryErr, abortSignal)) {
          throw retryErr;
        }
        // Fall through to recovery / plain JSON retry.
      }
    }

    const errText = extractErrorText(primaryErr);
    if (errText) {
      try {
        const recovered = tryRecoverFromText(errText);
        return {
          data: recovered,
          usage: extractErrorUsage(primaryErr) ?? {
            inputTokens: 0,
            outputTokens: 0,
            cachedInputTokens: 0,
            reasoningTokens: 0,
          },
        };
      } catch {
        // Fall through to plain JSON retry.
      }
    }

    const fallbackResult = await callGenerate({
      model,
      system: schemaSystem,
      prompt: `${schemaPrompt}\n\nEnsure valid JSON with exact camelCase property names and no trailing commas or truncation.`,
      maxOutputTokens,
      abortSignal,
    });

    return {
      data: tryRecoverFromText(fallbackResult.text),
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

export function normalizeChoices(
  rawChoices: Array<{
    id: string;
    label: string;
    tone: string;
    hint: string | null;
    risk: "low" | "medium" | "high" | null;
    checkKind: "none" | "white" | "red";
    checkStat: InnerVoiceStat | null;
    checkDifficulty: CheckDifficultyLabel | null;
    obstacleId?: string | null;
    targetCharacterId?: string | null;
    relevantClueTags?: string[] | null;
  }>,
  enableSkillChecks: boolean,
  voices: StoryVoice[]
): Choice[] {
  const defaultVoiceId = voices[0]?.id ?? "insight";
  const secondVoiceId = voices[1]?.id ?? defaultVoiceId;
  const seenIds = new Set<string>();
  const allocateChoiceId = (rawId: string, fallback: string): string => {
    const base = rawId.trim() || fallback;
    let candidate = base;
    let suffix = 2;
    while (seenIds.has(candidate)) {
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }
    seenIds.add(candidate);
    return candidate;
  };
  const mapped: Choice[] = rawChoices
    .filter((c) => c.label.trim().length > 0)
    .slice(0, 4)
    .map((c, idx) => {
      const resolvedTone = c.tone.trim()
        ? inferVoiceForTone(c.tone, voices)
        : defaultVoiceId;
      let check: ChoiceCheck | null = null;
      if (enableSkillChecks && c.checkKind !== "none") {
        const diffLabel: CheckDifficultyLabel =
          c.checkDifficulty ?? (c.checkKind === "red" ? "Challenging" : "Medium");
        const cleanCheckStat = c.checkStat?.trim();
        const hasExplicitStat =
          Boolean(cleanCheckStat) &&
          !/^(null|none|n\/a)$/i.test(cleanCheckStat!);
        const cleanObstacleId = c.obstacleId?.trim();
        const hasObstacleId =
          Boolean(cleanObstacleId) &&
          !/^(null|none|n\/a)$/i.test(cleanObstacleId!);
        const cleanTarget =
          c.targetCharacterId === undefined
            ? undefined
            : c.targetCharacterId === null ||
                /^(null|none|n\/a)$/i.test(c.targetCharacterId.trim())
              ? null
              : c.targetCharacterId.trim() || null;
        const clueTags = normalizeClueTags(c.relevantClueTags ?? undefined);
        check = {
          kind: c.checkKind,
          stat: hasExplicitStat
            ? inferVoiceForTone(cleanCheckStat!, voices)
            : resolvedTone,
          difficulty: DIFFICULTY_TARGET[diffLabel],
          difficultyLabel: diffLabel,
          ...(hasObstacleId ? { obstacleId: slugifyVoiceId(cleanObstacleId!) } : {}),
          ...(cleanTarget !== undefined ? { targetCharacterId: cleanTarget } : {}),
          ...(clueTags.length > 0 ? { relevantClueTags: clueTags } : {}),
        };
      }
      return {
        id: allocateChoiceId(c.id, `choice-${idx + 1}`),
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
      id: allocateChoiceId("press-forward", "press-forward"),
      label: "Press forward and confront what waits ahead",
      tone: secondVoiceId,
      risk: enableSkillChecks ? "medium" : undefined,
      check: null,
    },
    {
      id: allocateChoiceId("observe-carefully", "observe-carefully"),
      label: "Step back and study the surroundings carefully",
      tone: defaultVoiceId,
      risk: enableSkillChecks ? "low" : undefined,
      check: null,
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
    .map((d) => {
      const clueTags = normalizeClueTags(
        (d as { clueTags?: string[] }).clueTags
      );
      return {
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
        ...(clueTags.length > 0 ? { clueTags } : {}),
      };
    });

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

export async function generateStoryBlueprint(
  input: BlueprintPromptInput,
  modelConfig: ModelConfig,
  apiKeyOverride?: string,
  abortSignal?: AbortSignal
): Promise<{ blueprint: StoryBlueprint; usage?: TextUsageMetrics }> {
  if (modelConfig.textProvider === "mock") {
    return { blueprint: buildMockBlueprint(input) };
  }

  const model = resolveTextModel(
    modelConfig.textProvider,
    modelConfig.textModel,
    apiKeyOverride,
    modelConfig.customBaseUrl
  );

  const { data, usage } = await generateStructuredWithFallback({
    model,
    provider: modelConfig.textProvider,
    modelId: modelConfig.textModel,
    reasoningEffort: resolveEffectiveReasoningEffort(modelConfig),
    customBaseUrl: modelConfig.customBaseUrl,
    promptCacheKey: "loom-session-zero",
    system:
      "You are the Session Zero Story Architect for Loom, a literary CYOA / semi-visual novel inspired by Disco Elysium. Draft vivid, grounded, cohesive characters, hooks, and bespoke inner voices — never generic RPG filler.",
    prompt: buildBlueprintPrompt(input),
    schema: LLMBlueprintSchema,
    abortSignal,
  });

  const baseVoices = normalizeStoryVoices(
    input.customVoices && input.customVoices.length > 0
      ? input.customVoices.map((cv) => ({
          id: slugifyVoiceId(cv.name),
          name: cv.name,
          persona: cv.persona,
          color: cv.color,
          startingLevel: cv.startingLevel ?? 5,
          visualPrompt: cv.visualPrompt,
          portraitUrl: cv.portraitUrl,
        }))
      : data.voices,
    input.title
  );

  const normalizedDraft: StoryBlueprint = {
    openingHook: clampText(
      input.openingHook || data.openingHook,
      1550,
      clampText(input.premise, 1550, "A tense opening moment breaks the silence.")
    ),
    ...(input.directorNotes?.trim()
      ? { directorNotes: clampText(input.directorNotes, 1950) }
      : {}),
    location: {
      id: slugifyVoiceId(data.location.id || data.location.name || "start-loc"),
      name: clampText(data.location.name, 150, "Starting Location"),
      description: clampText(
        data.location.description,
        950,
        clampText(input.premise, 180, "An atmospheric opening room.")
      ),
      visualPrompt: clampText(
        data.location.visualPrompt,
        1150,
        `${data.location.name}. ${data.location.description}`
      ),
      moodColor: normalizeHexColor(data.location.moodColor),
    },
    protagonist: {
      name: clampText(
        input.protagonistSeed?.name || data.protagonist.name,
        115,
        "The Drifter"
      ),
      archetype: clampText(
        input.protagonistSeed?.archetype || data.protagonist.archetype,
        150,
        "Investigator"
      ),
      appearance: clampText(
        input.protagonistSeed?.appearance || data.protagonist.appearance,
        1150,
        "Weathered bearing and sharp, watchful eyes."
      ),
      visualPrompt: clampText(
        input.protagonistSeed?.visualPrompt ||
          data.protagonist.visualPrompt ||
          data.protagonist.appearance,
        1150,
        "Expressive impasto oil-painted full-body portrait"
      ),
      conditionNote: clampText(
        data.protagonist.conditionNote,
        480,
        "Steady, alert, and watchful."
      ),
      ...(input.protagonistSeed?.goalOrSecret?.trim() ||
      data.protagonist.goalOrSecret?.trim()
        ? {
            goalOrSecret: clampText(
              input.protagonistSeed?.goalOrSecret || data.protagonist.goalOrSecret,
              750
            ),
          }
        : {}),
      startingGear:
        input.protagonistSeed?.startingGear &&
        input.protagonistSeed.startingGear.length > 0
          ? input.protagonistSeed.startingGear
              .map((g) => clampText(g, 150))
              .filter(Boolean)
              .slice(0, 6)
          : data.protagonist.startingGear
              .map((g) => clampText(g, 150))
              .filter(Boolean)
              .slice(0, 6),
    },
    cast: data.cast.slice(0, 4).map((c, idx) => ({
      id: slugifyVoiceId(c.id || c.name || `npc-${idx + 1}`),
      name: clampText(c.name, 115, `Contact ${idx + 1}`),
      role: clampText(c.role, 150, "Witness"),
      bio: clampText(c.bio, 760, "Keeps their real motives close."),
      visualPrompt: clampText(
        c.visualPrompt,
        950,
        `${c.name}, ${c.role}. Impasto oil-painted bust portrait`
      ),
      accentColor: normalizeHexColor(
        c.accentColor || VOICE_PALETTE[idx % VOICE_PALETTE.length]
      ),
      relationship: c.relationship,
    })),
    voices: baseVoices.length >= 2 ? baseVoices : CLASSIC_DEFAULT_VOICES,
    gmQuestions: data.gmQuestions
      .filter((q) => q.question.trim() && q.suggestion.trim())
      .slice(0, 3)
      .map((q) => ({
        question: clampText(q.question, 380),
        suggestion: clampText(q.suggestion, 380),
      })),
  };

  // Preserve untouched sections when player requested a partial re-roll.
  const prev = input.existingBlueprint;
  const section = input.rerollSection;
  if (prev && section && section !== "all") {
    return {
      blueprint: {
        ...prev,
        ...(section === "hook"
          ? {
              openingHook: normalizedDraft.openingHook,
              location: normalizedDraft.location,
            }
          : {}),
        ...(section === "protagonist"
          ? { protagonist: normalizedDraft.protagonist }
          : {}),
        ...(section === "cast" ? { cast: normalizedDraft.cast } : {}),
        ...(section === "voices" ? { voices: normalizedDraft.voices } : {}),
        gmQuestions:
          normalizedDraft.gmQuestions.length > 0
            ? normalizedDraft.gmQuestions
            : prev.gmQuestions,
      },
      usage,
    };
  }

  return { blueprint: normalizedDraft, usage };
}

export interface GeneratedArtVibesResult {
  gmReply: string;
  candidates: ArtVibeCandidate[];
  usage?: TextUsageMetrics;
}

export async function generateArtVibes(
  input: ArtVibesInput,
  modelConfig: ModelConfig,
  apiKeyOverride?: string,
  abortSignal?: AbortSignal
): Promise<GeneratedArtVibesResult> {
  if (modelConfig.textProvider === "mock") {
    return buildMockArtVibes(input);
  }

  const model = resolveTextModel(
    modelConfig.textProvider,
    modelConfig.textModel,
    apiKeyOverride,
    modelConfig.customBaseUrl
  );

  const { data, usage } = await generateStructuredWithFallback({
    model,
    provider: modelConfig.textProvider,
    modelId: modelConfig.textModel,
    reasoningEffort: resolveEffectiveReasoningEffort(modelConfig),
    customBaseUrl: modelConfig.customBaseUrl,
    promptCacheKey: "loom-session-zero",
    system:
      "You are the Art Director for Loom, a literary CYOA / semi-visual novel. Craft cohesive, concrete, strikingly distinct visual art directions ready for image generation models.",
    prompt: buildArtVibesPrompt(input),
    schema: LLMArtVibesReplySchema,
    abortSignal,
  });

  const demoKeys = ["harbor", "lantern", "causeway", "title"];
  const seen = new Set<string>();
  const candidates: ArtVibeCandidate[] = data.candidates
    .slice(0, 3)
    .map((c, idx) => {
      const base = slugifyVoiceId(c.id || c.name || `vibe-${idx + 1}`);
      let id = base;
      let n = 2;
      while (seen.has(id)) {
        id = `${base}-${n}`;
        n += 1;
      }
      seen.add(id);
      const palette = c.palette
        .slice(0, 4)
        .map((hex, pi) =>
          normalizeHexColor(hex, VOICE_PALETTE[(idx + pi) % VOICE_PALETTE.length])
        );
      while (palette.length < 4) {
        palette.push(VOICE_PALETTE[(idx + palette.length) % VOICE_PALETTE.length]);
      }
      return {
        id,
        name: clampText(c.name, 120, `Visual Direction ${idx + 1}`),
        tagline: clampText(c.tagline, 400, "Distinct painterly visual direction."),
        artStyle: clampText(c.artStyle, 900, "Atmospheric painted literary illustration."),
        palette,
        demoArtKey: demoKeys[idx % demoKeys.length],
      };
    });

  if (candidates.length < 3) {
    const fb = buildMockArtVibes(input).candidates;
    for (const item of fb) {
      if (candidates.length >= 3) break;
      if (!seen.has(item.id)) {
        seen.add(item.id);
        candidates.push(item);
      }
    }
  }

  return {
    gmReply: data.gmReply.trim(),
    candidates,
    usage,
  };
}

export interface GeneratedWorldPitchResult {
  gmReply: string;
  quickReplies: string[];
  selectedSeedId: string | null;
  seeds: WorldSeedOption[];
  usage?: TextUsageMetrics;
}

export async function generateWorldPitch(
  input: WorldPitchInput,
  modelConfig: ModelConfig,
  apiKeyOverride?: string,
  abortSignal?: AbortSignal
): Promise<GeneratedWorldPitchResult> {
  if (modelConfig.textProvider === "mock") {
    return buildMockWorldPitch(input);
  }

  const model = resolveTextModel(
    modelConfig.textProvider,
    modelConfig.textModel,
    apiKeyOverride,
    modelConfig.customBaseUrl
  );

  const { data, usage } = await generateStructuredWithFallback({
    model,
    provider: modelConfig.textProvider,
    modelId: modelConfig.textModel,
    reasoningEffort: resolveEffectiveReasoningEffort(modelConfig),
    customBaseUrl: modelConfig.customBaseUrl,
    promptCacheKey: "loom-session-zero",
    system:
      "You are the imaginative tabletop Game Master opening Session Zero for Loom, a literary CYOA / semi-visual novel inspired by Disco Elysium. Pitch 5 sharply distinct, atmospheric worlds with zero cliché filler.",
    prompt: buildWorldPitchPrompt(input),
    schema: LLMWorldPitchReplySchema,
    abortSignal,
  });

  const seenIds = new Set<string>();
  const seeds: WorldSeedOption[] = data.seeds.slice(0, 5).map((s, idx) => {
    const baseId = slugifyVoiceId(s.id || s.title || `world-${idx + 1}`);
    let uniqueId = baseId;
    let n = 2;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${baseId}-${n}`;
      n += 1;
    }
    seenIds.add(uniqueId);
    const trimmedNotes = clampText(s.directorNotes, 1800);
    return {
      id: uniqueId,
      title: clampText(s.title, 140, `World ${idx + 1}`),
      genre: clampText(s.genre, 120, "Literary Fiction"),
      pitch: clampText(
        s.pitch || s.openingHook,
        1200,
        "A tense story waiting to unfold."
      ),
      openingHook: clampText(
        s.openingHook || s.pitch,
        1400,
        "An uneasy silence breaks."
      ),
      locationName: clampText(s.locationName, 140, "Opening Location"),
      locationDescription: clampText(
        s.locationDescription,
        800,
        clampText(s.pitch, 180, "An atmospheric opening setting.")
      ),
      locationVisualPrompt: clampText(
        s.locationVisualPrompt,
        1000,
        `${clampText(s.locationName, 120)}. Expressive impasto oil painting`
      ),
      moodColor: normalizeHexColor(
        s.moodColor || VOICE_PALETTE[idx % VOICE_PALETTE.length]
      ),
      artStyle: clampText(
        s.artStyle,
        900,
        "Expressive impasto oil-on-canvas painting, heavy palette-knife brushwork, rich atmospheric lighting, painterly character portraits"
      ),
      toneDials: {
        pacing: s.pacing,
        darkness: s.darkness,
        proseStyle: s.proseStyle,
        openingStyle: s.openingStyle,
      },
      ...(trimmedNotes ? { directorNotes: trimmedNotes } : {}),
    };
  });

  // Pad safely only if a model ever returns fewer than 5 items
  if (seeds.length < 5) {
    const fallbacks = buildMockWorldPitch({ ...input, surpriseMe: true, currentSeeds: undefined }).seeds;
    for (const fb of fallbacks) {
      if (seeds.length >= 5) break;
      if (!seenIds.has(fb.id)) {
        seenIds.add(fb.id);
        seeds.push(fb);
      }
    }
  }

  return {
    gmReply: data.gmReply.trim(),
    quickReplies: data.quickReplies
      .map((q) => q.trim())
      .filter(Boolean)
      .slice(0, 3),
    selectedSeedId:
      data.selectedSeedId && seeds.some((s) => s.id === data.selectedSeedId)
        ? data.selectedSeedId
        : null,
    seeds,
    usage,
  };
}

export interface GeneratedCharacterPitchResult {
  gmReply: string;
  quickReplies: string[];
  selectedCharacterId: string | null;
  characters: CharacterConceptOption[];
  usage?: TextUsageMetrics;
}

function capVoiceLevelsToBudget(voices: StoryVoice[], budget = 24): StoryVoice[] {
  const out = voices.map((v) => ({
    ...v,
    startingLevel: Math.max(1, Math.min(8, Math.round(v.startingLevel))),
  }));
  let total = out.reduce((sum, v) => sum + v.startingLevel, 0);
  let safety = 0;
  while (total > budget && safety < 40) {
    safety += 1;
    let highestIdx = -1;
    let highestVal = 1;
    for (let i = 0; i < out.length; i++) {
      if (out[i].startingLevel > highestVal) {
        highestVal = out[i].startingLevel;
        highestIdx = i;
      }
    }
    if (highestIdx === -1) break;
    out[highestIdx].startingLevel -= 1;
    total -= 1;
  }
  return out;
}

export async function generateCharacterPitch(
  input: CharacterPitchInput,
  modelConfig: ModelConfig,
  apiKeyOverride?: string,
  abortSignal?: AbortSignal
): Promise<GeneratedCharacterPitchResult> {
  if (modelConfig.textProvider === "mock") {
    return buildMockCharacterPitch(input);
  }

  const model = resolveTextModel(
    modelConfig.textProvider,
    modelConfig.textModel,
    apiKeyOverride,
    modelConfig.customBaseUrl
  );

  const { data, usage } = await generateStructuredWithFallback({
    model,
    provider: modelConfig.textProvider,
    modelId: modelConfig.textModel,
    reasoningEffort: resolveEffectiveReasoningEffort(modelConfig),
    customBaseUrl: modelConfig.customBaseUrl,
    promptCacheKey: "loom-session-zero",
    system:
      "You are the collaborative tabletop Game Master in Act 2 of Session Zero for Loom, a literary CYOA inspired by Disco Elysium. Pitch 5 flawed, vivid, deeply playable protagonists native to the chosen world.",
    prompt: buildCharacterPitchPrompt(input),
    schema: LLMCharacterPitchReplySchema,
    abortSignal,
  });

  const seenIds = new Set<string>();
  const characters: CharacterConceptOption[] = data.characters
    .slice(0, 5)
    .map((c, idx) => {
      const baseId = slugifyVoiceId(c.id || c.name || `char-${idx + 1}`);
      let uniqueId = baseId;
      let n = 2;
      while (seenIds.has(uniqueId)) {
        uniqueId = `${baseId}-${n}`;
        n += 1;
      }
      seenIds.add(uniqueId);
      const equipped: Partial<EquippedLoadout> = {};
      for (const entry of c.startingEquipped ?? []) {
        equipped[entry.slot] = clampText(entry.itemName, 140);
      }
      const normVoices = normalizeStoryVoices(
        c.voices.length > 0 ? c.voices : CLASSIC_DEFAULT_VOICES,
        c.name
      ).slice(0, 4);

      return {
        id: uniqueId,
        name: clampText(c.name, 100, `Protagonist ${idx + 1}`),
        archetype: clampText(c.archetype, 140, "Investigator"),
        flaw: clampText(c.flaw, 200, "Haunted Past"),
        appearance: clampText(
          c.appearance,
          1000,
          "Weathered bearing and sharp, watchful eyes."
        ),
        visualPrompt: clampText(
          c.visualPrompt || c.appearance,
          1000,
          "Full-body impasto oil-painted portrait"
        ),
        conditionNote: clampText(
          c.conditionNote,
          450,
          "Steady, alert, and watchful."
        ),
        goalOrSecret: clampText(
          c.goalOrSecret,
          700,
          "Carries something nobody else can know."
        ),
        startingEquipped: equipped,
        voices: capVoiceLevelsToBudget(
          normVoices.length >= 2 ? normVoices : CLASSIC_DEFAULT_VOICES,
          24
        ),
      };
    });

  if (characters.length < 5) {
    const fallbacks = buildMockCharacterPitch({
      ...input,
      surpriseMe: true,
      currentCharacters: undefined,
    }).characters;
    for (const fb of fallbacks) {
      if (characters.length >= 5) break;
      if (!seenIds.has(fb.id)) {
        seenIds.add(fb.id);
        characters.push(fb);
      }
    }
  }

  return {
    gmReply: data.gmReply.trim(),
    quickReplies: data.quickReplies
      .map((q) => q.trim())
      .filter(Boolean)
      .slice(0, 3),
    selectedCharacterId:
      data.selectedCharacterId &&
      characters.some((c) => c.id === data.selectedCharacterId)
        ? data.selectedCharacterId
        : null,
    characters,
    usage,
  };
}

export interface GeneratedSessionZeroResult {
  gmReply: string;
  quickReplies: string[];
  patchSummary: string;
  titleSuggestion: string | null;
  genreSuggestion: string | null;
  premiseSuggestion: string | null;
  blueprint: StoryBlueprint;
  usage?: TextUsageMetrics;
}

export async function generateSessionZeroTurn(
  input: SessionZeroChatInput,
  modelConfig: ModelConfig,
  apiKeyOverride?: string,
  abortSignal?: AbortSignal
): Promise<GeneratedSessionZeroResult> {
  if (modelConfig.textProvider === "mock") {
    return buildMockSessionZeroTurn(input);
  }

  const model = resolveTextModel(
    modelConfig.textProvider,
    modelConfig.textModel,
    apiKeyOverride,
    modelConfig.customBaseUrl
  );

  const { data, usage } = await generateStructuredWithFallback({
    model,
    provider: modelConfig.textProvider,
    modelId: modelConfig.textModel,
    reasoningEffort: resolveEffectiveReasoningEffort(modelConfig),
    customBaseUrl: modelConfig.customBaseUrl,
    promptCacheKey: "loom-session-zero",
    system:
      "You are the collaborative tabletop Game Master running Session Zero for Loom, a literary CYOA / semi-visual novel inspired by Disco Elysium. Reply sharply and naturally while updating the structured story folio JSON.",
    prompt: buildSessionZeroPrompt(input),
    schema: LLMSessionZeroReplySchema,
    abortSignal,
  });

  const prev = input.existingBlueprint;
  const castMode = input.castMode ?? prev?.castMode ?? "gm-auto";
  const toneDials = input.toneDials ?? prev?.toneDials ?? DEFAULT_WORLD_TONE_DIALS;

  const equipped: Partial<EquippedLoadout> = {};
  for (const entry of data.protagonist.startingEquipped ?? []) {
    equipped[entry.slot] = clampText(entry.itemName, 140);
  }
  const startingGear = Object.values(equipped)
    .map((v) => clampText(v, 140))
    .filter(Boolean)
    .slice(0, 8);

  const normalizedVoices = normalizeStoryVoices(
    data.voices.length > 0
      ? data.voices.map((dv) => {
          const prevMatch = prev?.voices.find(
            (pv) =>
              pv.id === dv.id ||
              pv.name.trim().toLowerCase() === dv.name.trim().toLowerCase()
          );
          return {
            ...dv,
            visualPrompt: dv.visualPrompt?.trim() || prevMatch?.visualPrompt,
            portraitUrl: prevMatch?.portraitUrl,
          };
        })
      : prev?.voices ?? CLASSIC_DEFAULT_VOICES,
    input.title || data.titleSuggestion || "Loom Story"
  );

  const normalizedCast: StoryBlueprint["cast"] =
    castMode === "gm-auto" && data.cast.length === 0
      ? []
      : data.cast.slice(0, 6).map((c, idx) => ({
          id: slugifyVoiceId(c.id || c.name || `npc-${idx + 1}`),
          name: clampText(c.name, 115, `Contact ${idx + 1}`),
          role: clampText(c.role, 150, "Witness"),
          bio: clampText(c.bio, 760, "Keeps their real motives close."),
          visualPrompt: clampText(
            c.visualPrompt,
            950,
            `${c.name}, ${c.role}. Impasto oil-painted bust portrait`
          ),
          accentColor: normalizeHexColor(
            c.accentColor || VOICE_PALETTE[idx % VOICE_PALETTE.length]
          ),
          relationship: c.relationship,
        }));

  const blueprint: StoryBlueprint = {
    openingHook: clampText(
      data.openingHook || prev?.openingHook || input.openingHook || input.premise,
      1550,
      "A tense opening moment breaks the silence."
    ),
    ...(input.directorNotes?.trim() || prev?.directorNotes
      ? {
          directorNotes: clampText(
            input.directorNotes || prev?.directorNotes,
            1950
          ),
        }
      : {}),
    toneDials,
    castMode,
    location: {
      id: slugifyVoiceId(data.location.id || data.location.name || "start-loc"),
      name: clampText(
        data.location.name || prev?.location.name,
        150,
        "Starting Location"
      ),
      description: clampText(
        data.location.description || prev?.location.description,
        950,
        "An atmospheric opening room."
      ),
      visualPrompt: clampText(
        data.location.visualPrompt || prev?.location.visualPrompt,
        1150,
        `${data.location.name}. Impasto oil painting`
      ),
      moodColor: normalizeHexColor(data.location.moodColor),
    },
    protagonist: {
      name: clampText(
        data.protagonist.name || prev?.protagonist.name,
        115,
        "The Drifter"
      ),
      archetype: clampText(
        data.protagonist.archetype || prev?.protagonist.archetype,
        150,
        "Investigator"
      ),
      ...(data.protagonist.flaw.trim() || prev?.protagonist.flaw
        ? {
            flaw: clampText(data.protagonist.flaw || prev?.protagonist.flaw, 220),
          }
        : {}),
      appearance: clampText(
        data.protagonist.appearance || prev?.protagonist.appearance,
        1150,
        "Weathered bearing and watchful eyes."
      ),
      visualPrompt: clampText(
        data.protagonist.visualPrompt ||
          prev?.protagonist.visualPrompt ||
          data.protagonist.appearance,
        1150,
        "Full-body impasto oil-painted portrait"
      ),
      conditionNote: clampText(
        data.protagonist.conditionNote || prev?.protagonist.conditionNote,
        480,
        "Steady and watchful."
      ),
      ...(data.protagonist.goalOrSecret.trim() || prev?.protagonist.goalOrSecret
        ? {
            goalOrSecret: clampText(
              data.protagonist.goalOrSecret || prev?.protagonist.goalOrSecret,
              750
            ),
          }
        : {}),
      startingGear:
        startingGear.length > 0
          ? startingGear
          : prev?.protagonist.startingGear ?? [],
      startingEquipped:
        Object.keys(equipped).length > 0
          ? equipped
          : prev?.protagonist.startingEquipped,
    },
    cast: normalizedCast,
    voices:
      normalizedVoices.length >= 1 ? normalizedVoices : CLASSIC_DEFAULT_VOICES,
    gmQuestions: data.quickReplies
      .filter((q) => q.trim())
      .slice(0, 3)
      .map((suggestion) => ({
        question: "Continue shaping",
        suggestion: clampText(suggestion, 380),
      })),
    ...(prev?.previewProtagonistUrl
      ? { previewProtagonistUrl: prev.previewProtagonistUrl }
      : {}),
    ...(prev?.previewLocationUrl
      ? { previewLocationUrl: prev.previewLocationUrl }
      : {}),
  };

  return {
    gmReply: data.gmReply.trim(),
    quickReplies: data.quickReplies
      .map((r) => r.trim())
      .filter(Boolean)
      .slice(0, 3),
    patchSummary: data.patchSummary.trim() || "Updated story folio",
    titleSuggestion: data.titleSuggestion?.trim() || null,
    genreSuggestion: data.genreSuggestion?.trim() || null,
    premiseSuggestion: data.premiseSuggestion?.trim() || null,
    blueprint,
    usage,
  };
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
  const narrativeSystem = [
    NARRATIVE_SYSTEM_PROMPT,
    buildVoicePerformanceDirective(modelConfig),
  ]
    .filter(Boolean)
    .join("\n\n");

  const { data, usage } = await generateStructuredWithFallback({
    model,
    provider: modelConfig.textProvider,
    modelId: modelConfig.textModel,
    reasoningEffort: resolveEffectiveReasoningEffort(modelConfig),
    customBaseUrl: modelConfig.customBaseUrl,
    promptCacheKey: "loom-opening",
    system: narrativeSystem,
    prompt: buildOpeningPrompt(input, enableSkillChecks),
    schema: OpeningBeatSchema,
    abortSignal,
  });
  const bp = input.blueprint;
  const characters: Record<string, CharacterProfile> = {};
  if (bp && bp.cast.length > 0) {
    for (const c of bp.cast) {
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
  }
  for (const c of data.characters) {
    const voiceProfile = {
      gender: c.voiceGender,
      age: c.voiceAge,
      timbre: clampText(c.voiceTimbre, 120, "clear measured"),
    };
    if (!bp || bp.cast.length === 0 || !characters[c.id]) {
      characters[c.id] = {
        id: c.id,
        name: c.name,
        role: c.role,
        bio: c.bio,
        visualPrompt: c.visualPrompt,
        accentColor: normalizeHexColor(c.accentColor),
        portraits: {},
        voiceProfile,
      };
    } else if (!characters[c.id].voiceProfile) {
      characters[c.id] = {
        ...characters[c.id],
        voiceProfile,
      };
    }
  }

  const startLocationId = bp?.location.id || data.location.id;
  const locations: Record<string, LocationProfile> = bp
    ? {
        [bp.location.id]: {
          id: bp.location.id,
          name: bp.location.name,
          description: bp.location.description,
          visualPrompt: bp.location.visualPrompt,
          moodColor: normalizeHexColor(bp.location.moodColor),
        },
      }
    : {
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
    name:
      bp?.protagonist.name?.trim() ||
      input.protagonistSeed?.name?.trim() ||
      data.protagonist?.name?.trim() ||
      baseProtagonist.name,
    archetype:
      bp?.protagonist.archetype?.trim() ||
      input.protagonistSeed?.archetype?.trim() ||
      data.protagonist?.archetype?.trim() ||
      baseProtagonist.archetype,
    appearance:
      bp?.protagonist.appearance?.trim() ||
      input.protagonistSeed?.appearance?.trim() ||
      data.protagonist?.appearance?.trim() ||
      baseProtagonist.appearance,
    visualPrompt:
      bp?.protagonist.visualPrompt?.trim() ||
      input.protagonistSeed?.visualPrompt?.trim() ||
      data.protagonist?.visualPrompt?.trim() ||
      data.protagonist?.appearance?.trim() ||
      baseProtagonist.visualPrompt,
    ...(bp?.protagonist.traits ?? input.protagonistSeed?.traits
      ? { traits: bp?.protagonist.traits ?? input.protagonistSeed?.traits }
      : {}),
  };

  const llmVoices = normalizeStoryVoices(data.voices ?? [], input.title);
  const voices: StoryVoice[] =
    bp?.voices && bp.voices.length > 0
      ? normalizeStoryVoices(bp.voices, input.title)
      : input.customVoices && input.customVoices.length > 0
        ? normalizeStoryVoices(
            input.customVoices.map((cv) => {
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
                visualPrompt: cv.visualPrompt?.trim() || matched?.visualPrompt,
                portraitUrl: cv.portraitUrl?.trim() || matched?.portraitUrl,
              };
            }),
            input.title
          )
        : llmVoices.length >= 2
          ? llmVoices
          : CLASSIC_DEFAULT_VOICES;

  const statePatch = toStatePatch(data.statePatch, voices);
  const explicitEquipped =
    bp?.protagonist.startingEquipped ?? input.protagonistSeed?.startingEquipped;
  const generatedEquipped = (data.protagonist?.startingEquipped ?? [])
    .filter((eq) => eq.itemName.trim().length > 0)
    .map((eq) => {
      const clueTags = normalizeClueTags(
        (eq as { clueTags?: string[] }).clueTags
      );
      return {
        slot: eq.slot,
        itemName: eq.itemName.trim(),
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
        ...(clueTags.length > 0 ? { clueTags } : {}),
      };
    });
  const openingLoadout = resolveOpeningLoadout({
    explicitEquipped,
    explicitStartingGear:
      bp?.protagonist.startingGear ?? input.protagonistSeed?.startingGear,
    generatedEquipped,
    statePatch,
    voices,
    defaultCatalog: DEFAULT_ITEM_CATALOG,
    inferMeta: inferItemMeta,
  });
  const mergedRelationshipDeltas = [
    ...(statePatch.relationshipDeltas ?? []),
  ];
  if (bp) {
    for (const c of bp.cast) {
      if (!mergedRelationshipDeltas.some((d) => d.characterId === c.id)) {
        const delta = relationshipToStartingScore(c.relationship);
        if (delta !== 0) {
          mergedRelationshipDeltas.push({
            characterId: c.id,
            delta,
            note: `Starting stance: ${c.relationship}`,
          });
        }
      }
    }
  }

  const mergedOpeningPatch: StatePatch = {
    ...statePatch,
    addInventory: openingLoadout.inventory,
    equipChanges: openingLoadout.equipped,
    itemDetails: Object.values(openingLoadout.itemCatalog),
    relationshipDeltas: mergedRelationshipDeltas,
    conditionNote:
      bp?.protagonist.conditionNote?.trim() ||
      input.protagonistSeed?.conditionNote?.trim() ||
      data.protagonist?.conditionNote?.trim() ||
      statePatch.conditionNote,
  };

  // Seed initial state directly from `resolveOpeningLoadout` so opening echoes are never double-added.
  const baseInitial = createInitialGameState(voices);
  const openingState = applyStatePatch(
    {
      ...baseInitial,
      items: openingLoadout.items,
      inventory: openingLoadout.inventory,
      equippedItemIds: openingLoadout.equippedItemIds,
      equipped: openingLoadout.equipped,
      itemCatalog: openingLoadout.itemCatalog,
    },
    {
      setFlags: statePatch.setFlags,
      relationshipDeltas: mergedRelationshipDeltas,
      statDeltas: statePatch.statDeltas,
      conditionNote: mergedOpeningPatch.conditionNote,
    },
    data.memorySummary,
    1,
    undefined,
    voices
  );
  const stateSnapshot = openingState;
  const effectiveToneDials = bp?.toneDials ?? input.toneDials;
  const effectiveDirectorNotes =
    bp?.directorNotes?.trim() || input.directorNotes?.trim();
  const pinnedNotes: string[] = [];
  if (effectiveToneDials) {
    pinnedNotes.push(`TONE: ${formatToneDialsDirective(effectiveToneDials)}`);
  }
  if (effectiveDirectorNotes) {
    pinnedNotes.push(`DIRECTOR: ${effectiveDirectorNotes}`);
  }
  if (pinnedNotes.length > 0) {
    stateSnapshot.arcNotes = [...pinnedNotes, ...stateSnapshot.arcNotes].slice(-10);
  }
  if (bp?.protagonist.goalOrSecret?.trim()) {
    stateSnapshot.flags = {
      ...stateSnapshot.flags,
      protagonist_secret: bp.protagonist.goalOrSecret.trim(),
    };
  }
  const effectiveFlaw = bp?.protagonist.flaw?.trim() || input.protagonistSeed?.flaw?.trim();
  const effectiveTraits = bp?.protagonist.traits ?? input.protagonistSeed?.traits;
  if (effectiveFlaw) {
    stateSnapshot.flags = {
      ...stateSnapshot.flags,
      protagonist_flaw: effectiveFlaw,
    };
  }
  if (effectiveTraits?.background?.trim()) {
    stateSnapshot.flags = {
      ...stateSnapshot.flags,
      protagonist_background: effectiveTraits.background.trim(),
    };
  }
  if (effectiveTraits?.vice?.trim()) {
    stateSnapshot.flags = {
      ...stateSnapshot.flags,
      protagonist_vice: effectiveTraits.vice.trim(),
    };
  }
  if (effectiveTraits?.pronouns?.trim()) {
    stateSnapshot.flags = {
      ...stateSnapshot.flags,
      protagonist_pronouns: effectiveTraits.pronouns.trim(),
    };
  }
  const createdAt = new Date().toISOString();
  const openingEquippedItems = resolveCharacterLoadout(
    {
      id: "opening-sig",
      title: input.title,
      genre: input.genre,
      premise: input.premise,
      artStyle: input.artStyle,
      createdAt,
      updatedAt: createdAt,
      currentNodeId: "root",
      rootNodeId: "root",
      modelConfig,
      protagonist,
      characters,
      locations,
      nodes: {},
      visitedNodeIds: [],
    },
    stateSnapshot
  ).equippedItems;
  protagonist.bodyPortraitSignature = computeLoadoutSignature(
    protagonist,
    stateSnapshot.equipped ?? {},
    stateSnapshot.conditionNote,
    openingEquippedItems
  );

  const firstCharId =
    Object.keys(characters)[0] ?? data.characters[0]?.id ?? "narrator";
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
    locationId: startLocationId,
    mood: data.mood,
    narration: data.narration,
    dialogue,
    innerVoices,
    choices: normalizeChoices(data.choices, enableSkillChecks, voices),
    statePatch: mergedOpeningPatch,
    stateSnapshot,
    memorySummary: data.memorySummary,
    createdAt,
    generatedBy: `${modelConfig.textProvider}/${modelConfig.textModel}`,
    isDraft: false,
    committedAt: createdAt,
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

export interface RawDiscoveryCharacter {
  id: string;
  name: string;
  role: string;
  bio: string;
  visualPrompt: string;
  accentColor: string;
  voiceGender: "female" | "male" | "androgynous";
  voiceAge: "young" | "adult" | "middle" | "older";
  voiceTimbre: string;
}

export interface RawDiscoveryLocation {
  id: string;
  name: string;
  description: string;
  visualPrompt: string;
  moodColor: string;
}

export function sanitizeBranchDiscoveries(
  parentWorld: {
    characters: Record<string, CharacterProfile>;
    locations: Record<string, LocationProfile>;
  },
  rawCharacters: RawDiscoveryCharacter[] = [],
  rawLocations: RawDiscoveryLocation[] = []
): {
  newCharacters: Record<string, CharacterProfile>;
  newLocations: Record<string, LocationProfile>;
} {
  const newCharacters: Record<string, CharacterProfile> = {};
  for (const c of rawCharacters) {
    const trimmedId = (c.id ?? "").trim();
    const trimmedName = (c.name ?? "").trim();
    const cleanId =
      trimmedId || (trimmedName ? slugifyVoiceId(trimmedName) : "");
    if (!cleanId) continue;
    if (parentWorld.characters[cleanId] || newCharacters[cleanId]) continue;

    newCharacters[cleanId] = {
      id: cleanId,
      name: clampText(trimmedName, 120, cleanId),
      role: clampText(c.role, 160, "Contact"),
      bio: clampText(c.bio, 800, ""),
      visualPrompt: clampText(c.visualPrompt, 1200, trimmedName || cleanId),
      accentColor: normalizeHexColor(c.accentColor),
      portraits: {},
      voiceProfile: {
        gender: c.voiceGender,
        age: c.voiceAge,
        timbre: clampText(c.voiceTimbre, 120, "clear measured"),
      },
    };
  }

  const newLocations: Record<string, LocationProfile> = {};
  for (const loc of rawLocations) {
    const trimmedId = (loc.id ?? "").trim();
    const trimmedName = (loc.name ?? "").trim();
    const cleanId =
      trimmedId || (trimmedName ? slugifyVoiceId(trimmedName) : "");
    if (!cleanId) continue;
    if (parentWorld.locations[cleanId] || newLocations[cleanId]) continue;

    newLocations[cleanId] = {
      id: cleanId,
      name: clampText(trimmedName, 120, cleanId),
      description: clampText(loc.description, 1000, ""),
      visualPrompt: clampText(loc.visualPrompt, 1200, trimmedName || cleanId),
      moodColor: normalizeHexColor(loc.moodColor),
    };
  }

  return { newCharacters, newLocations };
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
      enableSkillChecks,
      modelConfig.enableInnerVoices
    );
  }

  const model = resolveTextModel(
    modelConfig.textProvider,
    modelConfig.textModel,
    apiKeyOverride,
    modelConfig.customBaseUrl
  );

  const narrativeSystem = [
    NARRATIVE_SYSTEM_PROMPT,
    buildVoicePerformanceDirective(modelConfig),
  ]
    .filter(Boolean)
    .join("\n\n");

  const needsReflection = enableSkillChecks && checkResult?.kind === "white" && !checkResult.passed;
  const speaker = reflectionVoice(parentNode.id, choice.id, checkResult, modelConfig.enableInnerVoices);
  const { data, usage } = await generateStructuredWithFallback({
    model,
    provider: modelConfig.textProvider,
    modelId: modelConfig.textModel,
    reasoningEffort: resolveEffectiveReasoningEffort(modelConfig),
    customBaseUrl: modelConfig.customBaseUrl,
    promptCacheKey: `loom-story-${story.id}`,
    system: narrativeSystem,
    prompt: buildContinuationPrompt(
      story,
      parentNode,
      choice,
      checkResult,
      enableSkillChecks,
      speaker
    ),
    schema: needsReflection ? FailedCheckBeatSchema : NextBeatSchema,
    abortSignal,
  });

  const parentWorld = resolveActiveWorld(story, parentNode.id);

  const { newCharacters, newLocations } = sanitizeBranchDiscoveries(
    parentWorld,
    data.newCharacters ?? [],
    data.newLocations ?? []
  );

  const knownCharacters = { ...parentWorld.characters, ...newCharacters };
  const knownLocations = { ...parentWorld.locations, ...newLocations };
  const fallbackCharId = Object.keys(knownCharacters)[0] ?? "narrator";
  const requestedLocId = (data.locationId ?? "").trim();
  const resolvedLocationId = knownLocations[requestedLocId]
    ? requestedLocId
    : parentNode.locationId;

  const dialogue = data.dialogue.map((line) => {
    const speakerId = (line.speakerId ?? "").trim();
    return {
      ...line,
      speakerId: knownCharacters[speakerId] ? speakerId : fallbackCharId,
    };
  });

  const existingVoices = parentWorld.voices;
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
  const checkKey = getCheckKey(parentNode.id, choice);
  const effectiveCheck = getEffectiveCheck(choice, allVoices, enableSkillChecks);
  const checkOutcome = checkResult
    ? {
        checkKey,
        result: checkResult,
        ...(checkResult.kind === "white" && !checkResult.passed && effectiveCheck
          ? {
              failedWhiteRecord: buildFailedWhiteCheckRecord(
                {
                  ...story,
                  characters: knownCharacters,
                  locations: knownLocations,
                  voices: allVoices,
                },
                parentNode,
                choice,
                effectiveCheck,
                nextDepth + 1,
                allVoices,
                "failureReflection" in data
                  ? readFailureReflection(data.failureReflection, speaker)
                  : undefined
              ),
            }
          : {}),
      }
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

  const discoveries: BranchDiscoveries = {};
  if (Object.keys(newCharacters).length > 0) {
    discoveries.characters = newCharacters;
  }
  if (Object.keys(newLocations).length > 0) {
    discoveries.locations = newLocations;
  }
  if (newVoices.length > 0) {
    discoveries.voices = newVoices;
  }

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
    isDraft: true,
    committedAt: null,
    ...(Object.keys(discoveries).length > 0 ? { discoveries } : {}),
  };

  return {
    node,
    newCharacters,
    newLocations,
    ...(newVoices.length > 0 ? { newVoices } : {}),
    usage,
  };
}
