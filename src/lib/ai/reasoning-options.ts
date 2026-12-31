import type {
  ModelConfig,
  ReasoningEffort,
  TextProviderId,
} from "../game/types";

export const DEFAULT_CUSTOM_OPENAI_BASE_URL_FALLBACK =
  "https://api.refuseless.com/v1";

export const CANONICAL_EFFORT_ORDER: Array<
  Exclude<ReasoningEffort, "default">
> = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

export interface ReasoningEffortMeta {
  levels: ReasoningEffort[];
  supported: boolean;
  note: string;
}

export interface ReasoningOptionsContext {
  customBaseUrl?: string;
  supportedEfforts?: string[];
  defaultEffort?: string;
  promptCacheKey?: string;
}

export type TextProviderOptionsMap = Record<
  string,
  Record<string, unknown>
>;

/**
 * Normalizes a provider-supplied effort string list (mapping "off" -> "none"),
 * deduplicates, and sorts in ascending canonical order.
 */
export function normalizeSupportedEffortsList(
  rawEfforts: string[],
  options?: { refuselessOnly?: boolean }
): Array<Exclude<ReasoningEffort, "default">> {
  const seen = new Set<Exclude<ReasoningEffort, "default">>();
  for (const raw of rawEfforts) {
    if (typeof raw !== "string") continue;
    const normalized = raw.trim().toLowerCase();
    let mapped: Exclude<ReasoningEffort, "default"> | null = null;
    if (normalized === "off" || normalized === "none") mapped = "none";
    else if (normalized === "minimal") mapped = "minimal";
    else if (normalized === "low") mapped = "low";
    else if (normalized === "medium") mapped = "medium";
    else if (normalized === "high") mapped = "high";
    else if (normalized === "xhigh") mapped = "xhigh";
    else if (normalized === "max") mapped = "max";
    if (!mapped) continue;
    if (
      options?.refuselessOnly &&
      mapped !== "none" &&
      mapped !== "low" &&
      mapped !== "high" &&
      mapped !== "max"
    ) {
      continue;
    }
    seen.add(mapped);
  }
  return CANONICAL_EFFORT_ORDER.filter((level) => seen.has(level));
}

export function formatEffortSummary(
  levels: ReasoningEffort[],
  supported: boolean
): string {
  const active = levels.filter(
    (level): level is Exclude<ReasoningEffort, "default"> => level !== "default"
  );
  if (!supported || active.length === 0) {
    return "No reasoning controls";
  }
  return active
    .map((level) => (level === "none" ? "off" : level))
    .join(" · ");
}

/**
 * Pure, browser-safe check for Refuseless endpoints (including the default
 * custom OpenAI-compatible URL when customBaseUrl is blank).
 */
export function isRefuselessBaseUrl(customBaseUrl?: string): boolean {
  const trimmed = customBaseUrl?.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return host === "refuseless.com" || host.endsWith(".refuseless.com");
  } catch {
    return /(^|\/\/)([^/]+\.)?refuseless\.com(\/|$)/i.test(trimmed);
  }
}

export function refuselessSupportsOff(
  modelId: string,
  supportedEfforts?: string[]
): boolean {
  if (supportedEfforts !== undefined) {
    const normalized = supportedEfforts.map((e) => e.trim().toLowerCase());
    return normalized.includes("off") || normalized.includes("none");
  }
  return /deepseek-v4\.1|gemma-4-26b-storyteller/i.test(modelId.trim());
}

/**
 * Limits background lookahead fan-out on Refuseless to avoid excessive
 * simultaneous credit holds and cold-start rate limits. Other providers
 * retain full parallel lookahead.
 */
export function getLookaheadConcurrencyForConfig(
  config: Pick<ModelConfig, "textProvider" | "customBaseUrl">
): number {
  if (
    config.textProvider === "custom" &&
    isRefuselessBaseUrl(config.customBaseUrl)
  ) {
    return 2;
  }
  return Number.POSITIVE_INFINITY;
}

export function makeModelEffortKey(
  provider: TextProviderId,
  modelId: string
): string {
  return `${provider}:${modelId.trim()}`;
}

export function resolveEffectiveReasoningEffort(
  config: Pick<
    ModelConfig,
    "textProvider" | "textModel" | "reasoningEffort" | "modelReasoningEfforts"
  >
): ReasoningEffort {
  const key = makeModelEffortKey(config.textProvider, config.textModel);
  const perModel = config.modelReasoningEfforts?.[key];
  if (perModel) return perModel;
  return config.reasoningEffort ?? "default";
}

export function formatReasoningEffortLabel(effort: ReasoningEffort): string {
  switch (effort) {
    case "none":
      return "Off (None)";
    case "minimal":
      return "Minimal";
    case "low":
      return "Low";
    case "medium":
      return "Medium";
    case "high":
      return "High";
    case "xhigh":
      return "X-High";
    case "max":
      return "Max";
    default:
      return "Provider Default";
  }
}

interface InternalRuleResult extends ReasoningEffortMeta {
  known: boolean;
}

function makeRule(
  levels: ReasoningEffort[],
  note: string,
  known = true
): InternalRuleResult {
  const supported = levels.some((l) => l !== "default");
  return { levels, supported, note, known };
}

function getGoogleSdkRule(modelId: string): InternalRuleResult {
  const m = modelId.trim().toLowerCase();

  if (m.includes("gemini-2.0") || m.startsWith("gemma-")) {
    return makeRule(
      ["default"],
      "This model does not support reasoning effort controls."
    );
  }
  if (m.includes("gemini-2.5")) {
    if (m.includes("pro")) {
      return makeRule(
        ["default", "low", "medium", "high", "xhigh"],
        "Maps to Gemini 2.5 Pro thinkingBudget (128-token minimum; cannot disable thinking)."
      );
    }
    return makeRule(
      ["default", "none", "minimal", "low", "medium", "high", "xhigh"],
      "Maps to Gemini 2.5 thinkingBudget (0 disables thinking)."
    );
  }
  if (m.includes("gemini-helium")) {
    return makeRule(
      ["default", "minimal", "low", "medium", "high", "xhigh"],
      "Maps to Gemini thinkingLevel (gemini-helium supports minimal through xhigh)."
    );
  }
  if (m.includes("gemini-4-hydrogen") || m.includes("gemini-4-neon")) {
    return makeRule(
      ["default", "low", "medium", "high", "xhigh"],
      "Maps to Gemini thinkingLevel (supports low through xhigh)."
    );
  }
  if (m.includes("gemini-4-argon") || m.includes("gemini-4-carbon")) {
    return makeRule(
      ["default", "low", "medium", "high"],
      "Maps to Gemini thinkingLevel (supports low, medium, and high)."
    );
  }
  if (m.includes("gemini-3.1-flash-image")) {
    return makeRule(
      ["default", "minimal", "high"],
      "Maps to Gemini thinkingLevel (supports minimal and high)."
    );
  }
  if (
    m.includes("gemini-nano-banana-3") ||
    m.includes("gemini-nano-banana-2.1")
  ) {
    return makeRule(
      ["default", "minimal", "medium", "high"],
      "Maps to Gemini thinkingLevel (supports minimal, medium, and high)."
    );
  }
  if (
    m.includes("3.8-flash") ||
    m.includes("3.7-flash") ||
    m.includes("3.1-pro") ||
    m.includes("3-pro") ||
    m === "gemini-flash-latest"
  ) {
    return makeRule(
      ["default", "low", "medium", "high"],
      "Maps to Gemini thinkingLevel (supports low, medium, and high)."
    );
  }
  if (
    m.includes("3.6-flash") ||
    m.includes("3.5-flash") ||
    m.includes("3.1-flash-lite") ||
    m.includes("3-flash") ||
    m === "gemini-flash-lite-latest" ||
    m === "gemini-pro-latest"
  ) {
    return makeRule(
      ["default", "minimal", "low", "medium", "high"],
      "Maps to Gemini thinkingLevel (supports minimal through high)."
    );
  }
  return makeRule(
    ["default", "low", "medium", "high"],
    "Maps to Gemini thinkingLevel (safe fallback: low, medium, high).",
    false
  );
}

function getOpenAISdkRule(modelId: string): InternalRuleResult {
  const m = modelId.trim().toLowerCase();

  if (
    m.startsWith("gpt-4") ||
    m.startsWith("gpt-3.5") ||
    m === "gpt-5-chat-latest"
  ) {
    return makeRule(
      ["default"],
      "This model does not support reasoning effort controls."
    );
  }
  if (
    m.includes("gpt-6.3-astra") ||
    m.includes("gpt-6.2-astra") ||
    m.includes("gpt-6.2-sol") ||
    m.includes("gpt-6-astra") ||
    m.includes("gpt-6.1-sol")
  ) {
    return makeRule(
      ["default", "low", "medium", "high", "xhigh", "max"],
      "Maps to OpenAI reasoningEffort (supports low through max)."
    );
  }
  if (
    m.includes("gpt-6.1-terra") ||
    m.includes("gpt-6-luna") ||
    m.includes("gpt-6-sol") ||
    m.includes("gpt-5.6")
  ) {
    return makeRule(
      ["default", "none", "low", "medium", "high", "xhigh", "max"],
      "Maps to OpenAI reasoningEffort (supports none through max)."
    );
  }
  if (m.includes("gpt-5.4-pro") || m.includes("gpt-5.2-pro")) {
    return makeRule(
      ["default", "medium", "high", "xhigh"],
      "Maps to OpenAI reasoningEffort (supports medium, high, and xhigh)."
    );
  }
  if (
    m === "gpt-5.3-chat-latest" ||
    m === "gpt-5.2-chat-latest" ||
    m === "gpt-5.1-chat-latest"
  ) {
    return makeRule(
      ["default", "medium"],
      "Maps to OpenAI reasoningEffort (medium only)."
    );
  }
  if (m.includes("gpt-5.2-codex")) {
    return makeRule(
      ["default", "low", "medium", "high", "xhigh"],
      "Maps to OpenAI reasoningEffort (supports low through xhigh)."
    );
  }
  if (
    m.includes("gpt-5.5") ||
    m.includes("gpt-5.4") ||
    m.includes("gpt-5.2") ||
    m.includes("gpt-5.1-codex-max") ||
    m.includes("gpt-5.3-codex")
  ) {
    return makeRule(
      ["default", "none", "low", "medium", "high", "xhigh"],
      "Maps to OpenAI reasoningEffort (supports none through xhigh)."
    );
  }
  if (m.includes("gpt-5.1")) {
    return makeRule(
      ["default", "none", "low", "medium", "high"],
      "Maps to OpenAI reasoningEffort (supports none through high)."
    );
  }
  if (m.includes("gpt-5-pro")) {
    return makeRule(
      ["default", "high"],
      "Maps to OpenAI reasoningEffort (high only)."
    );
  }
  if (m.includes("gpt-5-codex")) {
    return makeRule(
      ["default", "low", "medium", "high"],
      "Maps to OpenAI reasoningEffort (supports low, medium, and high)."
    );
  }
  if (m.startsWith("gpt-5")) {
    return makeRule(
      ["default", "minimal", "low", "medium", "high"],
      "Maps to OpenAI reasoningEffort (supports minimal through high)."
    );
  }
  if (m.startsWith("o1") || m.startsWith("o3") || m.startsWith("o4")) {
    return makeRule(
      ["default", "low", "medium", "high"],
      "Maps to OpenAI reasoningEffort (supports low, medium, and high)."
    );
  }
  return makeRule(
    ["default", "low", "medium", "high"],
    "Sends OpenAI reasoningEffort (safe fallback: low, medium, high).",
    false
  );
}

function getAnthropicSdkRule(modelId: string): InternalRuleResult {
  const m = modelId.trim().toLowerCase().replace(/\./g, "-");

  if (
    m.includes("claude-opus-5") ||
    m.includes("claude-sonnet-5") ||
    m.includes("claude-haiku-5") ||
    m.includes("claude-fable-5") ||
    m.includes("claude-mythos-5") ||
    m.includes("claude-opus-4-8") ||
    m.includes("claude-opus-4-7")
  ) {
    return makeRule(
      ["default", "low", "medium", "high", "xhigh", "max"],
      "Sends Anthropic effort per request (supports low through max)."
    );
  }
  if (m.includes("claude-opus-4-6") || m.includes("claude-sonnet-4-6")) {
    return makeRule(
      ["default", "low", "medium", "high", "max"],
      "Sends Anthropic effort per request (supports low, medium, high, and max)."
    );
  }
  if (m.includes("claude-opus-4-5")) {
    return makeRule(
      ["default", "low", "medium", "high"],
      "Sends Anthropic effort per request (supports low, medium, and high)."
    );
  }
  if (
    m.includes("claude-haiku-4-5") ||
    m.includes("claude-sonnet-4-5") ||
    m.includes("claude-opus-4-1") ||
    m.includes("claude-opus-4-0") ||
    m.includes("claude-sonnet-4-0") ||
    m.includes("claude-3-")
  ) {
    return makeRule(
      ["default"],
      "This Claude model does not support reasoning effort controls."
    );
  }
  return makeRule(
    ["default", "low", "medium", "high"],
    "Sends Anthropic effort per request (safe fallback: low, medium, high).",
    false
  );
}

function parseRunwareAirModel(
  modelId: string
): { vendor: "google" | "anthropic" | "openai"; normalizedId: string } | null {
  const m = modelId.trim().toLowerCase();
  const googleMatch = m.match(/^google:([^@]+)@(.+)$/);
  if (googleMatch) {
    return {
      vendor: "google",
      normalizedId: `${googleMatch[1]}-${googleMatch[2]}`,
    };
  }
  const anthropicMatch = m.match(/^anthropic:([^@]+)@(.+)$/);
  if (anthropicMatch) {
    return {
      vendor: "anthropic",
      normalizedId: `${anthropicMatch[1]}-${anthropicMatch[2]}`.replace(
        /\./g,
        "-"
      ),
    };
  }
  const openaiMatch = m.match(/^openai:([^@]+)@(.+)$/);
  if (openaiMatch) {
    return {
      vendor: "openai",
      normalizedId: `${openaiMatch[1]}-${openaiMatch[2]}`,
    };
  }
  return null;
}

function deriveRefuselessLevels(
  modelId: string,
  supportedEfforts?: string[]
): ReasoningEffort[] {
  if (supportedEfforts !== undefined) {
    if (supportedEfforts.length === 0) return ["default"];
    const normalized = normalizeSupportedEffortsList(supportedEfforts, {
      refuselessOnly: true,
    });
    if (normalized.length > 0) return ["default", ...normalized];
    return ["default"];
  }

  return refuselessSupportsOff(modelId)
    ? ["default", "none", "low", "high", "max"]
    : ["default", "low", "high", "max"];
}

function getSdkRuleInternal(
  provider: TextProviderId,
  modelId: string,
  customBaseUrl?: string
): InternalRuleResult {
  const m = modelId.trim().toLowerCase();
  switch (provider) {
    case "mock":
      return makeRule(
        ["default"],
        "Demo engine runs instantaneously with no reasoning controls."
      );
    case "google":
      return getGoogleSdkRule(modelId);
    case "openai":
      return getOpenAISdkRule(modelId);
    case "anthropic":
      return getAnthropicSdkRule(modelId);
    case "openrouter": {
      if (m.startsWith("google/")) {
        return getGoogleSdkRule(modelId.slice("google/".length));
      }
      if (m.startsWith("openai/")) {
        return getOpenAISdkRule(modelId.slice("openai/".length));
      }
      if (m.startsWith("anthropic/")) {
        return getAnthropicSdkRule(modelId.slice("anthropic/".length));
      }
      if (m.startsWith("deepseek/deepseek-v4.1")) {
        return makeRule(
          ["default", "none", "low", "high", "max"],
          "Sends OpenRouter unified reasoning.effort (off, low, high, max)."
        );
      }
      return makeRule(
        ["default", "none", "low", "medium", "high"],
        "Sends OpenRouter unified reasoning.effort; refresh models to load exact supported efforts.",
        false
      );
    }
    case "runware": {
      const air = parseRunwareAirModel(modelId);
      if (air?.vendor === "google") return getGoogleSdkRule(air.normalizedId);
      if (air?.vendor === "anthropic") {
        return getAnthropicSdkRule(air.normalizedId);
      }
      if (air?.vendor === "openai") return getOpenAISdkRule(air.normalizedId);
      return makeRule(
        ["default", "low", "medium", "high"],
        "Sends OpenAI-compatible reasoningEffort (low/medium/high); auto-retries without it if unsupported.",
        false
      );
    }
    case "custom": {
      if (isRefuselessBaseUrl(customBaseUrl)) {
        const levels = deriveRefuselessLevels(modelId);
        const supportsOff = levels.includes("none");
        const known =
          /deepseek-v4\.1|gemma-4-26b-storyteller|glm-5\.3|kimi-k3\.1/i.test(m);
        return makeRule(
          levels,
          supportsOff
            ? "Refuseless supports off, low, high, and max on this model (minimal/medium map to low)."
            : "Refuseless supports low, high, and max on this model (cannot disable thinking; minimal/medium map to low).",
          known
        );
      }
      return makeRule(
        ["default", "none", "minimal", "low", "medium", "high"],
        "Sends OpenAI-compatible reasoningEffort; auto-retries without it if unsupported.",
        false
      );
    }
  }
}

/**
 * Returns true when Loom has an explicit SDK-verified effort rule for this
 * provider/model ID (as opposed to a generic fallback).
 */
export function hasKnownSdkEffortRule(
  provider: TextProviderId,
  modelId: string,
  customBaseUrl?: string
): boolean {
  return getSdkRuleInternal(provider, modelId, customBaseUrl).known;
}

export function getReasoningEffortOptionsForModel(
  provider: TextProviderId,
  modelId: string,
  options?: Pick<
    ReasoningOptionsContext,
    "customBaseUrl" | "supportedEfforts" | "defaultEffort"
  >
): ReasoningEffortMeta {
  if (provider === "mock") {
    return {
      levels: ["default"],
      supported: false,
      note: "Demo engine runs instantaneously with no reasoning controls.",
    };
  }

  const isRefuseless =
    provider === "custom" && isRefuselessBaseUrl(options?.customBaseUrl);

  // Respect live API-discovered supportedEfforts for ALL non-mock providers.
  if (options?.supportedEfforts !== undefined) {
    if (options.supportedEfforts.length === 0) {
      return {
        levels: ["default"],
        supported: false,
        note: "This model does not support reasoning effort controls.",
      };
    }
    const normalized = normalizeSupportedEffortsList(options.supportedEfforts, {
      refuselessOnly: isRefuseless,
    });
    if (normalized.length === 0) {
      return {
        levels: ["default"],
        supported: false,
        note: "This model does not support reasoning effort controls.",
      };
    }
    const levels: ReasoningEffort[] = ["default", ...normalized];
    const defaultHint = options.defaultEffort?.trim()
      ? ` (default: ${options.defaultEffort.trim()})`
      : "";
    if (isRefuseless) {
      const supportsOff = levels.includes("none");
      return {
        levels,
        supported: true,
        note: supportsOff
          ? `Refuseless supports ${formatEffortSummary(levels, true)} on this model${defaultHint}.`
          : `Refuseless supports ${formatEffortSummary(levels, true)} on this model${defaultHint} (cannot disable thinking).`,
      };
    }
    return {
      levels,
      supported: true,
      note: `Supported efforts: ${formatEffortSummary(levels, true)}${defaultHint}.`,
    };
  }

  const rule = getSdkRuleInternal(provider, modelId, options?.customBaseUrl);
  return {
    levels: rule.levels,
    supported: rule.supported,
    note: rule.note,
  };
}

export function normalizeReasoningEffortForModel(
  provider: TextProviderId,
  modelId: string,
  effort: ReasoningEffort | undefined,
  options?: Pick<
    ReasoningOptionsContext,
    "customBaseUrl" | "supportedEfforts" | "defaultEffort"
  >
): ReasoningEffort {
  const effective: ReasoningEffort = effort ?? "default";
  if (effective === "default") return "default";
  const { levels, supported } = getReasoningEffortOptionsForModel(
    provider,
    modelId,
    options
  );
  if (!supported) return "default";
  if (levels.includes(effective)) return effective;

  const fallbackOrder: Record<
    Exclude<ReasoningEffort, "default">,
    ReasoningEffort[]
  > = {
    none: ["minimal", "low", "default"],
    minimal: ["low", "none", "medium", "default"],
    low: ["minimal", "medium", "default"],
    medium: ["low", "high", "default"],
    high: ["max", "xhigh", "medium", "default"],
    xhigh: ["max", "high", "default"],
    max: ["xhigh", "high", "default"],
  };

  for (const candidate of fallbackOrder[effective]) {
    if (levels.includes(candidate)) return candidate;
  }
  return "default";
}

function mapRefuselessReasoningEffort(
  modelId: string,
  effort: Exclude<ReasoningEffort, "default">,
  supportedEfforts?: string[]
): "off" | "low" | "high" | "max" {
  switch (effort) {
    case "none":
      return refuselessSupportsOff(modelId, supportedEfforts) ? "off" : "low";
    case "minimal":
    case "low":
    case "medium":
      return "low";
    case "high":
      return "high";
    case "xhigh":
    case "max":
      return "max";
  }
}

export function buildTextProviderOptions(
  provider: TextProviderId,
  modelId: string,
  effort?: ReasoningEffort,
  options?: ReasoningOptionsContext
): TextProviderOptionsMap | undefined {
  if (provider === "mock") {
    return undefined;
  }

  const isRefuseless =
    provider === "custom" && isRefuselessBaseUrl(options?.customBaseUrl);
  const cleanCacheKey =
    isRefuseless && options?.promptCacheKey?.trim()
      ? options.promptCacheKey.trim().slice(0, 200)
      : undefined;

  if (!effort || effort === "default") {
    return cleanCacheKey
      ? { custom: { prompt_cache_key: cleanCacheKey } }
      : undefined;
  }

  const meta = getReasoningEffortOptionsForModel(provider, modelId, options);
  if (!meta.supported) {
    return cleanCacheKey
      ? { custom: { prompt_cache_key: cleanCacheKey } }
      : undefined;
  }

  const m = modelId.trim().toLowerCase();

  if (provider === "google") {
    if (/gemini-2\.5/i.test(m)) {
      const isPro = /pro/i.test(m);
      const budgetMap: Record<Exclude<ReasoningEffort, "default">, number> = {
        none: isPro ? 128 : 0,
        minimal: isPro ? 128 : 512,
        low: 1024,
        medium: 4096,
        high: 8192,
        xhigh: 16384,
        max: 16384,
      };
      return {
        google: {
          thinkingConfig: {
            thinkingBudget: budgetMap[effort],
          },
        },
      };
    }

    let thinkingLevel: "minimal" | "low" | "medium" | "high" | "xhigh" =
      effort === "none"
        ? "minimal"
        : effort === "max"
          ? "xhigh"
          : effort;

    if (
      thinkingLevel === "xhigh" &&
      !/(helium|4-hydrogen|4-neon)/i.test(m)
    ) {
      thinkingLevel = "high";
    }
    if (
      thinkingLevel === "minimal" &&
      /(3\.8-flash|3\.7-flash|3\.1-pro|3-pro|4-argon|4-carbon|4-hydrogen|4-neon)/i.test(
        m
      )
    ) {
      thinkingLevel = "low";
    }

    return {
      google: {
        thinkingConfig: {
          thinkingLevel,
        },
      },
    };
  }

  if (provider === "openai") {
    let mapped: Exclude<ReasoningEffort, "default"> = effort;
    if (m.includes("gpt-6-luna") && mapped === "minimal") {
      mapped = "low";
    } else if (
      m.includes("gpt-6.2-sol") &&
      (mapped === "none" || mapped === "minimal")
    ) {
      mapped = "low";
    }
    return {
      openai: {
        reasoningEffort: mapped,
      },
    };
  }

  if (provider === "anthropic") {
    const mapped: "low" | "medium" | "high" | "xhigh" | "max" =
      effort === "none" || effort === "minimal" ? "low" : effort;
    return {
      anthropic: {
        effort: mapped,
      },
    };
  }

  if (provider === "openrouter") {
    // Use OpenRouter's unified nested `reasoning.effort` object only.
    // Never send `reasoningEffort` alongside it or OpenRouter rejects with 400.
    return {
      openrouter: {
        reasoning: {
          effort,
        },
      },
    };
  }

  if (provider === "runware") {
    const mapped: "low" | "medium" | "high" =
      effort === "none" || effort === "minimal"
        ? "low"
        : effort === "xhigh" || effort === "max"
          ? "high"
          : effort;
    return {
      runware: {
        reasoningEffort: mapped,
      },
    };
  }

  // custom
  if (isRefuseless) {
    const mapped = mapRefuselessReasoningEffort(
      modelId,
      effort,
      options?.supportedEfforts
    );
    return {
      custom: {
        reasoningEffort: mapped,
        ...(cleanCacheKey ? { prompt_cache_key: cleanCacheKey } : {}),
      },
    };
  }

  const mapped: "none" | "minimal" | "low" | "medium" | "high" =
    effort === "xhigh" || effort === "max" ? "high" : effort;
  return {
    custom: {
      reasoningEffort: mapped,
    },
  };
}

export function resolveMaxOutputTokensForEffort(
  baseMax: number,
  effort?: ReasoningEffort
): number {
  if (effort === "xhigh" || effort === "max") return Math.max(baseMax, 16384);
  if (effort === "high") return Math.max(baseMax, 12288);
  return baseMax;
}

export function isUnsupportedReasoningParamError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const status =
    (err as { statusCode?: number; status?: number }).statusCode ??
    (err as { statusCode?: number; status?: number }).status;
  if (
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 404 ||
    status === 429
  ) {
    return false;
  }
  const msg = err.message || "";
  if (/content_policy_violation/i.test(msg)) return false;
  if (typeof status === "number" && status !== 400 && status !== 422) {
    return false;
  }
  return (
    /thinking_level|thinkingLevel|thinking_budget|thinkingBudget|thinkingConfig|reasoning_effort|reasoningEffort|reasoning\.effort|only one of.*reasoning|unsupported.*effort|invalid.*effort|unknown.*effort|must be one of.*(off|low|high|max)|does not support reasoning/i.test(
      msg
    )
  );
}
