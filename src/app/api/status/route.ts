import { NextResponse } from "next/server";
import { isAuthRequired, isRequestAuthorized } from "@/lib/auth";
import { getStoryStore } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET() {
  const store = getStoryStore();
  const authRequired = isAuthRequired();
  const authenticated = await isRequestAuthorized();

  return NextResponse.json({
    backend: store.backend,
    authRequired,
    authenticated,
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
    },
  });
}
