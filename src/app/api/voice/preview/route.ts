import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { MissingApiKeyError } from "@/lib/ai/providers";
import { estimateVoiceCostUsd } from "@/lib/ai/usage-pricing";
import { synthesizeSpeech } from "@/lib/ai/voice-synthesis";
import { getVoiceProviderMeta } from "@/lib/game/model-catalog";
import { VoicePreviewRequestSchema } from "@/lib/game/schema";
import { getStoryStore } from "@/lib/storage";

export const dynamic = "force-dynamic";

const DEFAULT_PREVIEW_LINE =
  "Rain taps the harbor glass. The brass receiver hums to life on channel three.";

export async function POST(request: Request) {
  const auth = await getAuthContext();
  if (!auth.authenticated || !auth.user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = VoicePreviewRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid voice preview request.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const provider = parsed.data.voiceProvider;
  const store = getStoryStore();
  const headerVoiceKey =
    request.headers.get("x-loom-voice-key")?.trim() || undefined;
  const profile = !headerVoiceKey ? await store.getProfile(auth.user.id) : null;
  const apiKeyOverride = headerVoiceKey || profile?.apiKeys[provider];

  const meta = getVoiceProviderMeta(provider);
  const effectiveModel =
    parsed.data.voiceModel?.trim() || meta.models[0]?.id || "";
  const sampleText = parsed.data.text?.trim() || DEFAULT_PREVIEW_LINE;

  try {
    const { bytes, contentType, modelUsed, usage } = await synthesizeSpeech({
      provider,
      model: effectiveModel,
      voiceId: parsed.data.voiceId?.trim() ?? "",
      text: sampleText,
      apiKey: apiKeyOverride,
      customBaseUrl: parsed.data.voiceBaseUrl,
    });
    const recordedModel = modelUsed || effectiveModel;

    try {
      const { costUsd, costSource } = estimateVoiceCostUsd({
        provider,
        model: recordedModel,
        characters: sampleText.length,
        inputTokens: usage?.inputTokens,
        outputTokens: usage?.outputTokens,
        cached: false,
      });
      await store.recordUsageEvent({
        userId: auth.user.id,
        storyId: null,
        kind: "voice",
        operation: "preview",
        provider,
        model: recordedModel,
        inputTokens: usage?.inputTokens ?? 0,
        outputTokens: usage?.outputTokens ?? 0,
        cachedInputTokens: 0,
        reasoningTokens: 0,
        characters: sampleText.length,
        images: 0,
        costUsd,
        costSource,
      });
    } catch {
      // Telemetry failures must never block preview playback.
    }

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "no-store",
        "x-loom-voice-model": recordedModel,
      },
    });
  } catch (err) {
    if (err instanceof MissingApiKeyError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    const message =
      err instanceof Error ? err.message : "Voice preview failed.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
