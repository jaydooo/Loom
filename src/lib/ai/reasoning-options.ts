import type {
  ModelConfig,
  ReasoningEffort,
  TextProviderId,
} from "../game/types";

export const DEFAULT_CUSTOM_OPENAI_BASE_URL_FALLBACK =
  "https://api.refuseless.com/v1";

export interface ReasoningEffortMeta {
  levels: ReasoningEffort[];
  note: string;
}

export interface ReasoningOptionsContext {
  customBaseUrl?: string;
  supportedEfforts?: string[];
  promptCacheKey?: string;
}

export type TextProviderOptionsMap = Record<
  string,
  Record<string, unknown>
>;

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
  if (supportedEfforts && supportedEfforts.length > 0) {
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

function deriveRefuselessLevels(
  modelId: string,
  supportedEfforts?: string[]
): ReasoningEffort[] {
  if (supportedEfforts && supportedEfforts.length > 0) {
    const out: ReasoningEffort[] = ["default"];
    for (const raw of supportedEfforts) {
      const normalized = raw.trim().toLowerCase();
      let mapped: ReasoningEffort | null = null;
      if (normalized === "off" || normalized === "none") mapped = "none";
      else if (normalized === "low") mapped = "low";
      else if (normalized === "high") mapped = "high";
      else if (normalized === "max") mapped = "max";
      if (mapped && !out.includes(mapped)) {
        out.push(mapped);
      }
    }
    if (out.length > 1) return out;
  }

  return refuselessSupportsOff(modelId)
    ? ["default", "none", "low", "high", "max"]
    : ["default", "low", "high", "max"];
}

export function getReasoningEffortOptionsForModel(
  provider: TextProviderId,
  modelId: string,
  options?: Pick<ReasoningOptionsContext, "customBaseUrl" | "supportedEfforts">
): ReasoningEffortMeta {
  const m = modelId.trim().toLowerCase();

  switch (provider) {
    case "mock":
      return {
        levels: ["default"],
        note: "Demo engine runs instantaneously with no reasoning controls.",
      };
    case "google": {
      if (m.includes("gemini-2.5")) {
        if (m.includes("pro")) {
          return {
            levels: ["default", "low", "medium", "high", "xhigh"],
            note: "Maps to Gemini 2.5 Pro thinkingBudget (128-token minimum; cannot disable thinking).",
          };
        }
        return {
          levels: ["default", "none", "minimal", "low", "medium", "high", "xhigh"],
          note: "Maps to Gemini 2.5 thinkingBudget.",
        };
      }
      if (
        m.includes("helium") ||
        m.includes("gemini-4") ||
        m.includes("argon") ||
        m.includes("carbon") ||
        m.includes("hydrogen") ||
        m.includes("neon") ||
        m.includes("pro-latest")
      ) {
        return {
          levels: ["default", "minimal", "low", "medium", "high", "xhigh"],
          note: "Maps to Gemini thinkingLevel (gemini-helium defaults to High).",
        };
      }
      if (m.includes("3.8-flash") || m.includes("3.1-pro")) {
        return {
          levels: ["default", "low", "medium", "high"],
          note: "Maps to Gemini thinkingLevel (gemini-3.8-flash defaults to Medium).",
        };
      }
      return {
        levels: ["default", "minimal", "low", "medium", "high"],
        note: "Maps to Gemini thinkingLevel (Flash-Lite models default to Minimal).",
      };
    }
    case "openai": {
      if (m.includes("gpt-6-luna")) {
        return {
          levels: ["default", "none", "low", "medium", "high", "xhigh", "max"],
          note: "Maps to OpenAI gpt-6-luna reasoningEffort (supports none through max).",
        };
      }
      if (m.includes("gpt-6.2-sol")) {
        return {
          levels: ["default", "low", "medium", "high", "xhigh", "max"],
          note: "Maps to OpenAI gpt-6.2-sol reasoningEffort (supports low through max).",
        };
      }
      return {
        levels: ["default", "none", "minimal", "low", "medium", "high", "xhigh", "max"],
        note: "Sends OpenAI reasoningEffort per request; remembered separately for this model.",
      };
    }
    case "anthropic":
      return {
        levels: ["default", "low", "medium", "high", "xhigh", "max"],
        note: "Sends Anthropic effort per request (supports low through max).",
      };
    case "openrouter":
      return {
        levels: ["default", "none", "minimal", "low", "medium", "high", "xhigh", "max"],
        note: "Sends OpenRouter unified reasoning.effort (avoids conflicting reasoning_effort field).",
      };
    case "runware":
      return {
        levels: ["default", "low", "medium", "high"],
        note: "Sends OpenAI-compatible reasoningEffort (low/medium/high); auto-retries without it if unsupported.",
      };
    case "custom": {
      if (isRefuselessBaseUrl(options?.customBaseUrl)) {
        const levels = deriveRefuselessLevels(
          modelId,
          options?.supportedEfforts
        );
        const supportsOff = levels.includes("none");
        return {
          levels,
          note: supportsOff
            ? "Refuseless supports off, low, high, and max on this model (minimal/medium map to low)."
            : "Refuseless supports low, high, and max on this model (cannot disable thinking; minimal/medium map to low).",
        };
      }
      return {
        levels: ["default", "none", "minimal", "low", "medium", "high"],
        note: "Sends OpenAI-compatible reasoningEffort; auto-retries without it if unsupported.",
      };
    }
  }
}

export function normalizeReasoningEffortForModel(
  provider: TextProviderId,
  modelId: string,
  effort: ReasoningEffort | undefined,
  options?: Pick<ReasoningOptionsContext, "customBaseUrl" | "supportedEfforts">
): ReasoningEffort {
  const effective: ReasoningEffort = effort ?? "default";
  if (effective === "default") return "default";
  const { levels } = getReasoningEffortOptionsForModel(
    provider,
    modelId,
    options
  );
  if (levels.includes(effective)) return effective;

  const fallbackOrder: Record<Exclude<ReasoningEffort, "default">, ReasoningEffort[]> = {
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
      !/(helium|argon|carbon|hydrogen|neon|gemini-4|pro-latest)/i.test(m)
    ) {
      thinkingLevel = "high";
    }
    if (
      thinkingLevel === "minimal" &&
      /(3\.8-flash|3\.1-pro)/i.test(m)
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
