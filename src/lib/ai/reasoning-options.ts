import type {
  ModelConfig,
  ReasoningEffort,
  TextProviderId,
} from "../game/types";

export interface ReasoningEffortMeta {
  levels: ReasoningEffort[];
  note: string;
}

export type TextProviderOptionsMap = Record<
  string,
  Record<string, unknown>
>;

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
    default:
      return "Provider Default";
  }
}

export function getReasoningEffortOptionsForModel(
  provider: TextProviderId,
  modelId: string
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
        return {
          levels: ["default", "none", "minimal", "low", "medium", "high", "xhigh"],
          note: "Maps to Gemini 2.5 thinkingBudget (2.5 Pro enforces a 128-token minimum).",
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
    case "openai":
      return {
        levels: ["default", "none", "minimal", "low", "medium", "high", "xhigh"],
        note: "Sends OpenAI reasoningEffort per request; remembered separately for this model.",
      };
    case "anthropic":
      return {
        levels: ["default", "low", "medium", "high", "xhigh"],
        note: "Sends Anthropic effort per request; remembered separately for this model.",
      };
    case "openrouter":
    case "runware":
    case "custom":
      return {
        levels: ["default", "none", "minimal", "low", "medium", "high"],
        note: "Sends OpenAI-compatible reasoningEffort; auto-retries without it if unsupported.",
      };
  }
}

export function buildTextProviderOptions(
  provider: TextProviderId,
  modelId: string,
  effort?: ReasoningEffort
): TextProviderOptionsMap | undefined {
  if (!effort || effort === "default" || provider === "mock") {
    return undefined;
  }

  const m = modelId.trim().toLowerCase();

  if (provider === "google") {
    if (/gemini-2\.5/i.test(m)) {
      const budgetMap: Record<Exclude<ReasoningEffort, "default">, number> = {
        none: /pro/i.test(m) ? 128 : 0,
        minimal: 512,
        low: 1024,
        medium: 4096,
        high: 8192,
        xhigh: 16384,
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
      effort === "none" ? "minimal" : effort;

    if (
      thinkingLevel === "xhigh" &&
      !/(helium|argon|carbon|hydrogen|neon|gemini-4)/i.test(m)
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
    return {
      openai: {
        reasoningEffort: effort,
      },
    };
  }

  if (provider === "anthropic") {
    const mapped: "low" | "medium" | "high" | "xhigh" =
      effort === "none" || effort === "minimal" ? "low" : effort;
    return {
      anthropic: {
        effort: mapped,
      },
    };
  }

  // openrouter, runware, custom
  const mapped: "none" | "minimal" | "low" | "medium" | "high" =
    effort === "xhigh" ? "high" : effort;
  return {
    [provider]: {
      reasoningEffort: mapped,
    },
  };
}

export function resolveMaxOutputTokensForEffort(
  baseMax: number,
  effort?: ReasoningEffort
): number {
  if (effort === "xhigh") return Math.max(baseMax, 16384);
  if (effort === "high") return Math.max(baseMax, 12288);
  return baseMax;
}

export function isUnsupportedReasoningParamError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const status =
    (err as { statusCode?: number; status?: number }).statusCode ??
    (err as { statusCode?: number; status?: number }).status;
  if (status === 401 || status === 403 || status === 429) return false;
  const msg = err.message || "";
  if (typeof status === "number" && status !== 400 && status !== 422) {
    return false;
  }
  return (
    /thinking_level|thinkingLevel|thinking_budget|thinkingBudget|thinkingConfig|reasoning_effort|reasoningEffort/i.test(
      msg
    ) || /unsupported.*effort|invalid.*effort|unknown.*effort/i.test(msg)
  );
}
