import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createFal } from "@ai-sdk/fal";
import type { ImageProviderId, TextProviderId } from "../game/types";
import { createProviderAwareFetch } from "./provider-errors";
import { isRefuselessBaseUrl } from "./reasoning-options";

export { isRefuselessBaseUrl };

function createUsageCostMetadataExtractor(providerName: string) {
  const readCost = (parsedBody: unknown) => {
    if (!parsedBody || typeof parsedBody !== "object") return undefined;
    const usage = (parsedBody as { usage?: unknown }).usage;
    if (!usage || typeof usage !== "object") return undefined;
    const cost = (usage as { cost?: unknown }).cost;
    if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) {
      return undefined;
    }
    return { [providerName]: { usage: { cost } } };
  };

  return {
    extractMetadata: async ({ parsedBody }: { parsedBody: unknown }) =>
      readCost(parsedBody),
    createStreamExtractor: () => {
      let cost: number | undefined;
      return {
        processChunk: (parsedChunk: unknown) => {
          if (!parsedChunk || typeof parsedChunk !== "object") return;
          const usage = (parsedChunk as { usage?: unknown }).usage;
          if (!usage || typeof usage !== "object") return;
          const rawCost = (usage as { cost?: unknown }).cost;
          if (typeof rawCost === "number" && Number.isFinite(rawCost) && rawCost >= 0) {
            cost = rawCost;
          }
        },
        buildMetadata: () =>
          cost !== undefined ? { [providerName]: { usage: { cost } } } : undefined,
      };
    },
  };
}

export class MissingApiKeyError extends Error {
  constructor(provider: string, envVar: string) {
    super(
      `Missing API key for ${provider}. Add ${envVar} in .env.local or paste a browser key in Settings.`
    );
    this.name = "MissingApiKeyError";
  }
}

export function getGoogleApiKey(override?: string): string {
  const key = override?.trim() || process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  if (!key) throw new MissingApiKeyError("Google Gemini", "GOOGLE_GENERATIVE_AI_API_KEY");
  return key;
}

export function getOpenAIApiKey(override?: string): string {
  const key = override?.trim() || process.env.OPENAI_API_KEY?.trim();
  if (!key) throw new MissingApiKeyError("OpenAI", "OPENAI_API_KEY");
  return key;
}

export function getAnthropicApiKey(override?: string): string {
  const key = override?.trim() || process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new MissingApiKeyError("Anthropic Claude", "ANTHROPIC_API_KEY");
  return key;
}

export const DEFAULT_CUSTOM_OPENAI_BASE_URL = "https://api.refuseless.com/v1";

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "[::1]" ||
    normalized === "::1"
  );
}

export function getCustomOpenAIBaseUrl(override?: string): string {
  const raw =
    override?.trim() ||
    process.env.CUSTOM_OPENAI_BASE_URL?.trim() ||
    DEFAULT_CUSTOM_OPENAI_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(
      `Invalid custom OpenAI-compatible Base URL: "${raw}". Provide a full URL such as https://api.refuseless.com/v1.`
    );
  }
  const protocol = parsed.protocol.toLowerCase();
  if (protocol === "https:") {
    return parsed.href.replace(/\/+$/, "");
  }
  if (protocol === "http:" && isLoopbackHostname(parsed.hostname)) {
    return parsed.href.replace(/\/+$/, "");
  }
  throw new Error(
    `Unsafe custom Base URL protocol (${parsed.protocol}) for "${parsed.hostname}". Use https:// or a loopback address (localhost, 127.0.0.1, [::1]).`
  );
}

export function getCustomOpenAIApiKey(
  override?: string,
  baseUrl?: string
): string {
  const key =
    override?.trim() ||
    process.env.CUSTOM_OPENAI_API_KEY?.trim() ||
    process.env.REFUSELESS_API_KEY?.trim();
  if (key) return key;

  if (baseUrl) {
    try {
      const parsed = new URL(baseUrl);
      if (isLoopbackHostname(parsed.hostname)) {
        return "local-no-key";
      }
    } catch {
      // Fall through to MissingApiKeyError below.
    }
  }

  throw new MissingApiKeyError(
    "Custom OpenAI-Compatible",
    "CUSTOM_OPENAI_API_KEY"
  );
}

export function getOpenRouterApiKey(override?: string): string {
  const key = override?.trim() || process.env.OPENROUTER_API_KEY?.trim();
  if (!key) throw new MissingApiKeyError("OpenRouter", "OPENROUTER_API_KEY");
  return key;
}

export const RUNWARE_API_URL = "https://api.runware.ai/v1";

export function getRunwareApiKey(override?: string): string {
  const key = override?.trim() || process.env.RUNWARE_API_KEY?.trim();
  if (!key) throw new MissingApiKeyError("Runware", "RUNWARE_API_KEY");
  return key;
}

export function getFalApiKey(override?: string): string {
  const key =
    override?.trim() ||
    process.env.FAL_KEY?.trim() ||
    process.env.FAL_API_KEY?.trim();
  if (!key) throw new MissingApiKeyError("fal.ai", "FAL_KEY");
  return key;
}

export function getElevenLabsApiKey(override?: string): string {
  const key = override?.trim() || process.env.ELEVENLABS_API_KEY?.trim();
  if (!key) throw new MissingApiKeyError("ElevenLabs", "ELEVENLABS_API_KEY");
  return key;
}

export function getFishAudioApiKey(override?: string): string {
  const key = override?.trim() || process.env.FISH_AUDIO_API_KEY?.trim();
  if (!key) throw new MissingApiKeyError("Fish Audio", "FISH_AUDIO_API_KEY");
  return key;
}

export function getDeepInfraApiKey(override?: string): string {
  const key = override?.trim() || process.env.DEEPINFRA_API_KEY?.trim();
  if (!key) throw new MissingApiKeyError("DeepInfra", "DEEPINFRA_API_KEY");
  return key;
}

export const DEFAULT_CUSTOM_VOICE_BASE_URL = "http://127.0.0.1:8880/v1";

export function getCustomVoiceBaseUrl(override?: string): string {
  const raw =
    override?.trim() ||
    process.env.CUSTOM_VOICE_BASE_URL?.trim() ||
    DEFAULT_CUSTOM_VOICE_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(
      `Invalid custom Voice Base URL: "${raw}". Provide a full URL such as http://127.0.0.1:8880/v1 or https://your-host/v1.`
    );
  }
  const protocol = parsed.protocol.toLowerCase();
  if (protocol === "https:") {
    return parsed.href.replace(/\/+$/, "");
  }
  if (protocol === "http:" && isLoopbackHostname(parsed.hostname)) {
    return parsed.href.replace(/\/+$/, "");
  }
  throw new Error(
    `Unsafe custom Voice Base URL protocol (${parsed.protocol}) for "${parsed.hostname}". Use https:// or a loopback address (localhost, 127.0.0.1, [::1]).`
  );
}

export function resolveTextModel(
  provider: Exclude<TextProviderId, "mock">,
  modelId: string,
  apiKeyOverride?: string,
  customBaseUrl?: string
) {
  switch (provider) {
    case "google": {
      const google = createGoogleGenerativeAI({
        apiKey: getGoogleApiKey(apiKeyOverride),
      });
      return google(modelId);
    }
    case "anthropic": {
      const anthropic = createAnthropic({
        apiKey: getAnthropicApiKey(apiKeyOverride),
      });
      return anthropic(modelId);
    }
    case "openai": {
      const openai = createOpenAI({
        apiKey: getOpenAIApiKey(apiKeyOverride),
      });
      return openai(modelId);
    }
    case "openrouter": {
      const openrouter = createOpenAICompatible({
        name: "openrouter",
        baseURL: "https://openrouter.ai/api/v1",
        apiKey: getOpenRouterApiKey(apiKeyOverride),
        supportsStructuredOutputs: true,
        headers: {
          "X-Title": "Loom CYOA",
        },
        fetch: createProviderAwareFetch({
          providerLabel: "OpenRouter",
          inspect200Errors: true,
        }),
        metadataExtractor: createUsageCostMetadataExtractor("openrouter"),
      });
      return openrouter.chatModel(modelId);
    }
    case "runware": {
      const runware = createOpenAICompatible({
        name: "runware",
        baseURL: RUNWARE_API_URL,
        apiKey: getRunwareApiKey(apiKeyOverride),
        fetch: createProviderAwareFetch({
          providerLabel: "Runware",
          inspect200Errors: true,
        }),
        metadataExtractor: createUsageCostMetadataExtractor("runware"),
      });
      return runware.chatModel(modelId);
    }
    case "custom": {
      const baseURL = getCustomOpenAIBaseUrl(customBaseUrl);
      const custom = createOpenAICompatible({
        name: "custom",
        baseURL,
        apiKey: getCustomOpenAIApiKey(apiKeyOverride, baseURL),
        fetch: createProviderAwareFetch({
          providerLabel: isRefuselessBaseUrl(baseURL) ? "Refuseless" : "Custom",
          inspect200Errors: true,
        }),
        metadataExtractor: createUsageCostMetadataExtractor("custom"),
      });
      return custom.chatModel(modelId);
    }
  }
}

export function resolveImageProvider(
  provider: Exclude<ImageProviderId, "mock" | "runware" | "openrouter" | "custom">,
  apiKeyOverride?: string
) {
  switch (provider) {
    case "google":
      return createGoogleGenerativeAI({
        apiKey: getGoogleApiKey(apiKeyOverride),
      });
    case "openai":
      return createOpenAI({
        apiKey: getOpenAIApiKey(apiKeyOverride),
      });
    case "fal":
      return createFal({
        apiKey: getFalApiKey(apiKeyOverride),
      });
  }
}
