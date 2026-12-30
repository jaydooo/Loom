import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { GenerateAssetSchema } from "@/lib/game/schema";
import {
  computeLoadoutSignature,
  resolveCharacterLoadout,
  resolveProtagonist,
} from "@/lib/game/protagonist";
import { resolveStoryVoices } from "@/lib/game/voices";
import { generateAndStoreAsset } from "@/lib/ai/image-generator";
import { formatZodIssues } from "@/lib/ai/json-repair";
import { MissingApiKeyError } from "@/lib/ai/providers";
import { estimateImageCostUsd } from "@/lib/ai/usage-pricing";
import { getStoryStore } from "@/lib/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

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

  const parsed = GenerateAssetSchema.safeParse(rawBody);
  if (!parsed.success) {
    const detail = formatZodIssues(parsed.error.issues);
    return NextResponse.json(
      {
        error: detail
          ? `Invalid asset request (${detail}).`
          : "Invalid asset request.",
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const { kind, targetId, expression = "neutral", nodeId, force } = parsed.data;
  const store = getStoryStore();
  const story = await store.getStory(id, auth.user.id);
  if (!story) {
    return NextResponse.json({ error: "Story not found." }, { status: 404 });
  }

  const modelConfig = parsed.data.modelConfig ?? story.modelConfig;
  const headerImageKey = request.headers.get("x-loom-image-key")?.trim() || undefined;
  const profile =
    modelConfig.imageProvider !== "mock" && !headerImageKey
      ? await store.getProfile(auth.user.id)
      : null;
  const imageKeyOverride =
    headerImageKey ||
    (modelConfig.imageProvider !== "mock"
      ? profile?.apiKeys[modelConfig.imageProvider]
      : undefined);

  const userId = auth.user.id;
  const recordAssetUsage = async (
    operation: string,
    u: {
      inputTokens?: number;
      outputTokens?: number;
      images: number;
      exactCostUsd?: number;
    }
  ) => {
    if (modelConfig.imageProvider === "mock") return;
    try {
      const { costUsd, costSource } = estimateImageCostUsd({
        provider: modelConfig.imageProvider,
        model: modelConfig.imageModel,
        images: u.images,
        outputTokens: u.outputTokens,
        exactCostUsd: u.exactCostUsd,
      });
      await store.recordUsageEvent({
        userId,
        storyId: story.id,
        kind: "image",
        operation,
        provider: modelConfig.imageProvider,
        model: modelConfig.imageModel,
        inputTokens: u.inputTokens ?? 0,
        outputTokens: u.outputTokens ?? 0,
        cachedInputTokens: 0,
        reasoningTokens: 0,
        characters: 0,
        images: u.images,
        costUsd,
        costSource,
      });
    } catch {
      // Telemetry failures must never block asset generation.
    }
  };

  if (kind === "location") {
    const location = story.locations[targetId];
    if (!location) {
      return NextResponse.json({ error: "Location not found." }, { status: 404 });
    }
    if (location.imageUrl && !force) {
      return NextResponse.json({ url: location.imageUrl, cached: true });
    }

    try {
      const currentNode = story.nodes[story.currentNodeId];
      let capturedUsage: {
        inputTokens?: number;
        outputTokens?: number;
        images: number;
        exactCostUsd?: number;
      } | null = null;
      const url = await generateAndStoreAsset({
        store,
        storyId: story.id,
        artStyle: story.artStyle,
        kind: "location",
        location,
        mood: currentNode?.mood ?? "mysterious",
        modelConfig,
        apiKeyOverride: imageKeyOverride,
        onUsage: (u) => {
          capturedUsage = u;
        },
      });
      await store.updateAssetUrl(
        story.id,
        { kind: "location", targetId },
        url,
        auth.user.id
      );
      if (capturedUsage) {
        await recordAssetUsage("location", capturedUsage);
      }
      return NextResponse.json({ url, cached: false });
    } catch (err) {
      if (err instanceof MissingApiKeyError) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      const message =
        err instanceof Error ? err.message : "Failed to generate location art.";
      console.error("[api/stories/[id]/generate-asset] location failed:", message);
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  if (kind === "protagonist") {
    const protagonist = resolveProtagonist(story);
    const targetNode =
      story.nodes[nodeId ?? story.currentNodeId] ??
      story.nodes[story.rootNodeId];
    if (!targetNode) {
      return NextResponse.json({ error: "Node not found." }, { status: 404 });
    }
    const loadout = resolveCharacterLoadout(story, targetNode.stateSnapshot);
    const signature = computeLoadoutSignature(
      protagonist,
      loadout.equipped,
      loadout.conditionNote
    );
    const cachedUrl = protagonist.portraitsBySignature?.[signature];
    if (cachedUrl && !force && modelConfig.imageProvider !== "mock") {
      return NextResponse.json({ url: cachedUrl, signature, cached: true });
    }
    try {
      let capturedUsage: {
        inputTokens?: number;
        outputTokens?: number;
        images: number;
        exactCostUsd?: number;
      } | null = null;
      const url = await generateAndStoreAsset({
        store,
        storyId: story.id,
        storyTitle: story.title,
        artStyle: story.artStyle,
        kind: "protagonist",
        protagonist,
        equipped: loadout.equipped,
        itemCatalog: loadout.itemCatalog,
        conditionNote: loadout.conditionNote,
        modelConfig,
        apiKeyOverride: imageKeyOverride,
        onUsage: (u) => {
          capturedUsage = u;
        },
      });
      await store.updateAssetUrl(
        story.id,
        { kind: "protagonist", targetId: "protagonist", signature },
        url,
        auth.user.id
      );
      if (capturedUsage) {
        await recordAssetUsage("protagonist", capturedUsage);
      }
      return NextResponse.json({ url, signature, cached: false });
    } catch (err) {
      if (err instanceof MissingApiKeyError) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      const message =
        err instanceof Error
          ? err.message
          : "Failed to generate protagonist portrait.";
      console.error("[api/stories/[id]/generate-asset] protagonist failed:", message);
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  if (kind === "voice") {
    const voices = resolveStoryVoices(story);
    const voice = voices.find((v) => v.id === targetId);
    if (!voice) {
      return NextResponse.json({ error: "Inner voice not found." }, { status: 404 });
    }
    if (voice.portraitUrl && !force && modelConfig.imageProvider !== "mock") {
      return NextResponse.json({ url: voice.portraitUrl, cached: true });
    }
    try {
      let capturedUsage: {
        inputTokens?: number;
        outputTokens?: number;
        images: number;
        exactCostUsd?: number;
      } | null = null;
      const url = await generateAndStoreAsset({
        store,
        storyId: story.id,
        storyTitle: story.title,
        storyGenre: story.genre,
        storyPremise: story.premise,
        artStyle: story.artStyle,
        kind: "voice",
        voice,
        modelConfig,
        apiKeyOverride: imageKeyOverride,
        onUsage: (u) => {
          capturedUsage = u;
        },
      });
      await store.updateAssetUrl(
        story.id,
        { kind: "voice", targetId: voice.id },
        url,
        auth.user.id
      );
      if (capturedUsage) {
        await recordAssetUsage("voice-portrait", capturedUsage);
      }
      return NextResponse.json({ url, cached: false });
    } catch (err) {
      if (err instanceof MissingApiKeyError) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      const message =
        err instanceof Error
          ? err.message
          : "Failed to generate inner voice portrait.";
      console.error("[api/stories/[id]/generate-asset] voice failed:", message);
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  const character = story.characters[targetId];
  if (!character) {
    return NextResponse.json({ error: "Character not found." }, { status: 404 });
  }
  const existing = character.portraits[expression];
  if (existing && !force) {
    return NextResponse.json({ url: existing, cached: true });
  }

  try {
    let capturedUsage: {
      inputTokens?: number;
      outputTokens?: number;
      images: number;
      exactCostUsd?: number;
    } | null = null;
    const url = await generateAndStoreAsset({
      store,
      storyId: story.id,
      artStyle: story.artStyle,
      kind: "portrait",
      character,
      expression,
      modelConfig,
      apiKeyOverride: imageKeyOverride,
      onUsage: (u) => {
        capturedUsage = u;
      },
    });
    await store.updateAssetUrl(
      story.id,
      { kind: "portrait", targetId, expression },
      url,
      auth.user.id
    );
    if (capturedUsage) {
      await recordAssetUsage("portrait", capturedUsage);
    }
    return NextResponse.json({ url, cached: false });
  } catch (err) {
    if (err instanceof MissingApiKeyError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    const message =
      err instanceof Error ? err.message : "Failed to generate portrait.";
    console.error("[api/stories/[id]/generate-asset] portrait failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
