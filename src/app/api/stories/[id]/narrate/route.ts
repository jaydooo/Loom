import fs from "node:fs/promises";
import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { MissingApiKeyError } from "@/lib/ai/providers";
import {
  getCastingPool,
  resolveCastVoiceForCharacter,
} from "@/lib/ai/voice-casting";
import {
  buildAudioCacheKey,
  resolveVoiceIdForRole,
  synthesizeSpeech,
} from "@/lib/ai/voice-synthesis";
import { estimateVoiceCostUsd } from "@/lib/ai/usage-pricing";
import { NarrateBeatSchema } from "@/lib/game/schema";
import {
  isNodeCommitted,
  resolveActiveWorld,
} from "@/lib/game/world-lineage";
import { getStoryStore } from "@/lib/storage";
import { getLocalAssetPath } from "@/lib/storage/file-store";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await getAuthContext();
  if (!auth.authenticated || !auth.user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = NarrateBeatSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid narration request.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const store = getStoryStore();
  const story = await store.getStory(id, auth.user.id);
  if (!story) {
    return NextResponse.json({ error: "Story not found." }, { status: 404 });
  }

  const targetNode = story.nodes[parsed.data.nodeId];
  if (!targetNode) {
    return NextResponse.json({ error: "Node not found." }, { status: 404 });
  }
  if (!isNodeCommitted(story, targetNode)) {
    return NextResponse.json(
      { error: "Cannot narrate an uncommitted branch." },
      { status: 409 }
    );
  }

  const effectiveConfig = parsed.data.modelConfig ?? story.modelConfig;
  if (effectiveConfig.voiceProvider === "off") {
    return NextResponse.json(
      { error: "Voice narration is disabled for this story." },
      { status: 400 }
    );
  }

  const provider = effectiveConfig.voiceProvider;
  const headerVoiceKey = request.headers.get("x-loom-voice-key")?.trim() || undefined;
  const profile = !headerVoiceKey ? await store.getProfile(auth.user.id) : null;
  const apiKeyOverride = headerVoiceKey || profile?.apiKeys[provider];

  let voiceId = "";
  let voiceLabel: string | undefined;

  const activeWorld = resolveActiveWorld(story, parsed.data.nodeId);
  if (
    parsed.data.speakerType === "dialogue" &&
    parsed.data.speakerId &&
    activeWorld.characters[parsed.data.speakerId]
  ) {
    const cast = resolveCastVoiceForCharacter({
      story: { characters: activeWorld.characters },
      characterId: parsed.data.speakerId,
      provider,
      model: effectiveConfig.voiceModel,
      narratorVoiceId: effectiveConfig.narratorVoiceId,
    });
    voiceId = cast.voiceId;
    voiceLabel = cast.voiceLabel;
    if (cast.newlyAssigned) {
      try {
        await store.updateCharacterState(
          story.id,
          {
            nodeId: parsed.data.nodeId,
            characterVoicePatch: {
              characterId: parsed.data.speakerId,
              provider,
              voiceId: cast.voiceId,
              voiceProfile: cast.profile,
            },
          },
          auth.user.id
        );
      } catch {
        // Non-fatal: never block audio playback if persistence fails.
      }
    }
  } else {
    voiceId = resolveVoiceIdForRole({
      provider,
      model: effectiveConfig.voiceModel,
      narratorVoiceId: effectiveConfig.narratorVoiceId,
      innerVoicesUseNarrator: effectiveConfig.innerVoicesUseNarrator ?? true,
      speakerType: parsed.data.speakerType,
      speakerId: parsed.data.speakerId,
      availableVoices: getCastingPool(provider, effectiveConfig.voiceModel),
    });
  }

  const hash = buildAudioCacheKey({
    nodeId: parsed.data.nodeId,
    beatKey: parsed.data.beatKey,
    provider,
    model: effectiveConfig.voiceModel || "",
    voiceId,
    text: parsed.data.text,
  });

  const defaultExt = provider === "google" ? "wav" : "mp3";
  const candidateKey = `audio_${hash}.${defaultExt}`;

  if (store.backend === "local") {
    const localPath = getLocalAssetPath(id, candidateKey);
    if (localPath) {
      const exists = await fs
        .access(localPath)
        .then(() => true)
        .catch(() => false);
      if (exists) {
        return NextResponse.json({
          url: `/api/assets/${id}/${candidateKey}`,
          voiceId,
          ...(voiceLabel ? { voiceLabel } : {}),
          model: effectiveConfig.voiceModel || "",
          cached: true,
        });
      }
    }
  }

  try {
    const { bytes, contentType, ext, modelUsed, usage } = await synthesizeSpeech({
      provider,
      model: effectiveConfig.voiceModel || "",
      voiceId,
      text: parsed.data.text,
      apiKey: apiKeyOverride,
      customBaseUrl: effectiveConfig.voiceBaseUrl,
      styleHint: parsed.data.styleHint,
    });

    const fileKey = `audio_${hash}.${ext}`;
    const url = await store.saveAsset(id, fileKey, bytes, contentType);
    const recordedModel = modelUsed || effectiveConfig.voiceModel || "";

    try {
      const { costUsd, costSource } = estimateVoiceCostUsd({
        provider,
        model: recordedModel,
        characters: parsed.data.text.length,
        inputTokens: usage?.inputTokens,
        outputTokens: usage?.outputTokens,
        cached: false,
      });
      await store.recordUsageEvent({
        userId: auth.user.id,
        storyId: story.id,
        kind: "voice",
        operation: parsed.data.speakerType,
        provider,
        model: recordedModel,
        inputTokens: usage?.inputTokens ?? 0,
        outputTokens: usage?.outputTokens ?? 0,
        cachedInputTokens: 0,
        reasoningTokens: 0,
        characters: parsed.data.text.length,
        images: 0,
        costUsd,
        costSource,
      });
    } catch {
      // Telemetry failures must never block audio playback.
    }

    return NextResponse.json({
      url,
      voiceId,
      ...(voiceLabel ? { voiceLabel } : {}),
      model: recordedModel,
      cached: false,
    });
  } catch (err) {
    if (err instanceof MissingApiKeyError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    const message =
      err instanceof Error ? err.message : "Voice synthesis failed.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
