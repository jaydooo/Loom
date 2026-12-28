import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createFal } from "@ai-sdk/fal";
import type { ImageProviderId, TextProviderId } from "../game/types";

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

export function getOpenRouterApiKey(override?: string): string {
  const key = override?.trim() || process.env.OPENROUTER_API_KEY?.trim();
  if (!key) throw new MissingApiKeyError("OpenRouter", "OPENROUTER_API_KEY");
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

export function resolveTextModel(
  provider: Exclude<TextProviderId, "mock">,
  modelId: string,
  apiKeyOverride?: string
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
        headers: {
          "X-Title": "Loom CYOA",
        },
      });
      return openrouter.chatModel(modelId);
    }
  }
}

export function resolveImageProvider(
  provider: Exclude<ImageProviderId, "mock">,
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
