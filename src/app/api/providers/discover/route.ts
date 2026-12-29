import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { discoverProviderModels } from "@/lib/ai/model-discovery";
import { getCustomOpenAIBaseUrl } from "@/lib/ai/providers";
import { KEY_PROVIDER_CONNECTIONS } from "@/lib/game/model-catalog";
import { DiscoverModelsSchema } from "@/lib/game/schema";
import type { ApiKeyProvider, ProviderDiscoveryResult } from "@/lib/game/types";
import { getStoryStore } from "@/lib/storage";

export const dynamic = "force-dynamic";

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "[::1]" ||
      host === "::1"
    );
  } catch {
    return false;
  }
}

function getEnvApiKey(provider: ApiKeyProvider): string | undefined {
  switch (provider) {
    case "google":
      return process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() || undefined;
    case "anthropic":
      return process.env.ANTHROPIC_API_KEY?.trim() || undefined;
    case "openai":
      return process.env.OPENAI_API_KEY?.trim() || undefined;
    case "openrouter":
      return process.env.OPENROUTER_API_KEY?.trim() || undefined;
    case "custom":
      return (
        process.env.CUSTOM_OPENAI_API_KEY?.trim() ||
        process.env.REFUSELESS_API_KEY?.trim() ||
        undefined
      );
    case "fal":
      return (
        process.env.FAL_KEY?.trim() ||
        process.env.FAL_API_KEY?.trim() ||
        undefined
      );
    case "runware":
      return process.env.RUNWARE_API_KEY?.trim() || undefined;
    case "elevenlabs":
      return process.env.ELEVENLABS_API_KEY?.trim() || undefined;
    case "fish":
      return process.env.FISH_AUDIO_API_KEY?.trim() || undefined;
    case "deepinfra":
      return process.env.DEEPINFRA_API_KEY?.trim() || undefined;
  }
}

export async function POST(request: Request) {
  const auth = await getAuthContext();
  if (!auth.authenticated || !auth.user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let rawBody: unknown = {};
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = DiscoverModelsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid discovery request.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const { providers, keyOverrides, customBaseUrl, search } = parsed.data;
  const store = getStoryStore();
  const profile = await store.getProfile(auth.user.id);

  let validatedCustomBaseUrl: string | undefined;
  if (customBaseUrl?.trim()) {
    try {
      validatedCustomBaseUrl = getCustomOpenAIBaseUrl(customBaseUrl);
    } catch (err) {
      validatedCustomBaseUrl = undefined;
      if (providers?.length === 1 && providers[0] === "custom") {
        const result: ProviderDiscoveryResult = {
          provider: "custom",
          ok: false,
          textModels: [],
          imageModels: [],
          error: err instanceof Error ? err.message : "Invalid custom Base URL.",
          fetchedAt: new Date().toISOString(),
        };
        return NextResponse.json({ results: { custom: result } });
      }
    }
  } else {
    try {
      validatedCustomBaseUrl = getCustomOpenAIBaseUrl(
        profile?.defaultModelConfig?.customBaseUrl
      );
    } catch {
      validatedCustomBaseUrl = undefined;
    }
  }

  const resolveKey = (provider: ApiKeyProvider): string | undefined => {
    const direct =
      keyOverrides?.[provider]?.trim() ||
      profile?.apiKeys[provider]?.trim() ||
      getEnvApiKey(provider);
    if (direct) return direct;
    if (
      provider === "custom" &&
      validatedCustomBaseUrl &&
      isLoopbackUrl(validatedCustomBaseUrl)
    ) {
      return "local-no-key";
    }
    return undefined;
  };

  const targetProviders: ApiKeyProvider[] =
    providers && providers.length > 0
      ? Array.from(new Set(providers))
      : KEY_PROVIDER_CONNECTIONS.map((c) => c.id).filter((id) =>
          Boolean(resolveKey(id))
        );

  const entries = await Promise.all(
    targetProviders.map(async (provider): Promise<[ApiKeyProvider, ProviderDiscoveryResult]> => {
      const apiKey = resolveKey(provider);
      if (!apiKey) {
        return [
          provider,
          {
            provider,
            ok: false,
            textModels: [],
            imageModels: [],
            error: "No API key configured for this provider.",
            fetchedAt: new Date().toISOString(),
          },
        ];
      }
      const result = await discoverProviderModels(provider, apiKey, {
        customBaseUrl: validatedCustomBaseUrl,
        search,
      });
      return [provider, result];
    })
  );

  const results: Partial<Record<ApiKeyProvider, ProviderDiscoveryResult>> = {};
  for (const [provider, result] of entries) {
    results[provider] = result;
  }

  return NextResponse.json({ results });
}
