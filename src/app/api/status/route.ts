import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { maskApiKeyBag } from "@/lib/crypto/vault";
import { getStoryStore } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET() {
  const store = getStoryStore();
  const auth = await getAuthContext();

  let profile = null;
  if (auth.authenticated && auth.user) {
    try {
      profile = await store.getProfile(auth.user.id);
    } catch {
      profile = null;
    }
  }

  const user = auth.user
    ? {
        ...auth.user,
        displayName: profile?.displayName || auth.user.displayName,
      }
    : null;

  return NextResponse.json({
    backend: store.backend,
    authMode: auth.mode,
    authRequired: auth.authRequired,
    authenticated: auth.authenticated,
    user,
    configuredProviders: {
      google: Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()),
      anthropic: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
      openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
      openrouter: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
      custom: Boolean(
        process.env.CUSTOM_OPENAI_API_KEY?.trim() ||
          process.env.REFUSELESS_API_KEY?.trim()
      ),
      fal: Boolean(process.env.FAL_KEY?.trim() || process.env.FAL_API_KEY?.trim()),
      runware: Boolean(process.env.RUNWARE_API_KEY?.trim()),
      elevenlabs: Boolean(process.env.ELEVENLABS_API_KEY?.trim()),
      fish: Boolean(process.env.FISH_AUDIO_API_KEY?.trim()),
      deepinfra: Boolean(process.env.DEEPINFRA_API_KEY?.trim()),
    },
    profileKeys: maskApiKeyBag(profile?.apiKeys ?? {}),
    defaultModelConfig: profile?.defaultModelConfig ?? null,
  });
}
