import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { CreateStorySchema } from "@/lib/game/schema";
import {
  computeLoadoutSignature,
  resolveCharacterLoadout,
} from "@/lib/game/protagonist";
import {
  computeVisualPromptHash,
  computeVoicePromptHash,
} from "@/lib/game/world-lineage";
import type { Story, StoryArtCache } from "@/lib/game/types";
import { generateOpening } from "@/lib/ai/story-generator";
import { generateAndStoreAsset } from "@/lib/ai/image-generator";
import { formatZodIssues } from "@/lib/ai/json-repair";
import { toProviderApiErrorResponse } from "@/lib/ai/provider-errors";
import { isRefuselessBaseUrl } from "@/lib/ai/providers";
import {
  estimateImageCostUsd,
  estimateTextCostUsd,
} from "@/lib/ai/usage-pricing";
import { autoCastRosterForProvider } from "@/lib/ai/voice-casting";
import {
  encodeNdjsonLine,
  wantsNdjsonStream,
  type StreamProgressPayload,
} from "@/lib/stream-progress";
import { getStoryStore } from "@/lib/storage";
import type { StoryStore } from "@/lib/storage/types";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

function isSafeAssetUrl(url?: string): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  return (
    trimmed.startsWith("/demo-art/") ||
    trimmed.startsWith("/api/assets/") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("data:image/")
  );
}

export async function GET() {
  const auth = await getAuthContext();
  if (!auth.authenticated || !auth.user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const store = getStoryStore();
  const stories = await store.listStories(auth.user.id);
  return NextResponse.json({ backend: store.backend, stories });
}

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

  const parsed = CreateStorySchema.safeParse(rawBody);
  if (!parsed.success) {
    const detail = formatZodIssues(parsed.error.issues);
    return NextResponse.json(
      {
        error: detail
          ? `Invalid story request (${detail}).`
          : "Invalid story request.",
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const {
    title,
    genre,
    premise,
    artStyle,
    modelConfig,
    customVoices,
    openingHook,
    directorNotes,
    toneDials,
    castMode,
    protagonistSeed,
    castSeeds,
    blueprint,
  } = parsed.data;
  const store = getStoryStore();
  const headerTextKey = request.headers.get("x-loom-text-key")?.trim() || undefined;
  const headerImageKey = request.headers.get("x-loom-image-key")?.trim() || undefined;
  const profile =
    (modelConfig.textProvider !== "mock" && !headerTextKey) ||
    (modelConfig.imageProvider !== "mock" && !headerImageKey)
      ? await store.getProfile(auth.user.id)
      : null;
  const textKeyOverride =
    headerTextKey ||
    (modelConfig.textProvider !== "mock"
      ? profile?.apiKeys[modelConfig.textProvider]
      : undefined);
  const imageKeyOverride =
    headerImageKey ||
    (modelConfig.imageProvider !== "mock"
      ? profile?.apiKeys[modelConfig.imageProvider]
      : undefined);

  // A stopped response reader can cancel the stream independently of the request.
  const streamAbort = new AbortController();
  const signal = AbortSignal.any([request.signal, streamAbort.signal]);
  const runCreateStory = async (
    onProgress?: (event: StreamProgressPayload) => void
  ): Promise<Story> => {
    signal.throwIfAborted();
    onProgress?.({
      step: "opening",
      percent: 12,
      label: "Writing Turn 1 opening scene…",
    });

    const opening = await generateOpening(
      {
        title,
        genre,
        premise,
        artStyle,
        customVoices,
        openingHook,
        directorNotes,
        toneDials: toneDials ?? blueprint?.toneDials,
        castMode: castMode ?? blueprint?.castMode,
        protagonistSeed,
        castSeeds,
        blueprint,
      },
      modelConfig,
      textKeyOverride,
      signal
    );
    signal.throwIfAborted();

    const storyId = `story-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    const startLoc = opening.locations[opening.rootNode.locationId];
    const firstDialogue = opening.rootNode.dialogue[0];
    const firstChar = firstDialogue
      ? opening.characters[firstDialogue.speakerId]
      : Object.values(opening.characters)[0];
    const firstExpr = firstDialogue?.expression ?? "neutral";

    // Collect image usage until after createStory so the story_id FK exists.
    const pendingImageUsage: Array<{
      operation: string;
      inputTokens?: number;
      outputTokens?: number;
      images: number;
      exactCostUsd?: number;
    }> = [];

    // Track only uploads made by this opening, never reused previews or demo art.
    const uploadedKeys: string[] = [];
    const openingStore: Pick<StoryStore, "saveAsset"> = {
      async saveAsset(id, key, bytes, contentType) {
        const url = await store.saveAsset(id, key, bytes, contentType);
        if (!url.startsWith("data:")) uploadedKeys.push(key);
        return url;
      },
    };

    // Generate initial backdrop & speaker portrait in parallel (non-fatal if image provider fails).
    // Reuse pre-painted creator preview URLs verbatim so the user never pays twice.
    const rawAssetTasks: Array<() => Promise<void>> = [];
    if (startLoc) {
      if (isSafeAssetUrl(blueprint?.previewLocationUrl)) {
        startLoc.imageUrl = blueprint.previewLocationUrl.trim();
      } else {
        rawAssetTasks.push(() =>
          generateAndStoreAsset({
            signal,
            store: openingStore,
            storyId,
            artStyle,
            kind: "location",
            location: startLoc,
            mood: opening.rootNode.mood,
            modelConfig,
            apiKeyOverride: imageKeyOverride,
            onUsage: (u) => {
              pendingImageUsage.push({ operation: "opening-location", ...u });
            },
          })
            .then((url) => {
              startLoc.imageUrl = url;
            })
            .catch((err) => {
              if (signal.aborted) return;
              console.warn("Opening location art skipped:", err);
            })
        );
      }
    }

    if (firstChar) {
      rawAssetTasks.push(() =>
        generateAndStoreAsset({
          signal,
          store: openingStore,
          storyId,
          artStyle,
          kind: "portrait",
          character: firstChar,
          expression: firstExpr,
          modelConfig,
          apiKeyOverride: imageKeyOverride,
          onUsage: (u) => {
            pendingImageUsage.push({ operation: "opening-portrait", ...u });
          },
        })
          .then((url) => {
            firstChar.portraits[firstExpr] = url;
          })
          .catch((err) => {
            if (signal.aborted) return;
            console.warn("Opening character portrait skipped:", err);
          })
      );
    }

    const openingLoadoutView = resolveCharacterLoadout(
      {
        id: storyId,
        title,
        genre,
        premise,
        artStyle,
        createdAt: now,
        updatedAt: now,
        currentNodeId: opening.rootNode.id,
        rootNodeId: opening.rootNode.id,
        modelConfig,
        voices: opening.voices,
        protagonist: opening.protagonist,
        characters: opening.characters,
        locations: opening.locations,
        nodes: { [opening.rootNode.id]: opening.rootNode },
        visitedNodeIds: [opening.rootNode.id],
      },
      opening.rootNode.stateSnapshot
    );
    const startEquipped = openingLoadoutView.equipped;
    const startEquippedItems = openingLoadoutView.equippedItems;
    const startCatalog = openingLoadoutView.itemCatalog;
    const startCondition = openingLoadoutView.conditionNote;
    const protagonistSig = computeLoadoutSignature(
      opening.protagonist,
      startEquipped,
      startCondition,
      startEquippedItems
    );
    if (isSafeAssetUrl(blueprint?.previewProtagonistUrl)) {
      const reusedUrl = blueprint.previewProtagonistUrl.trim();
      opening.protagonist.bodyPortraitUrl = reusedUrl;
      opening.protagonist.bodyPortraitSignature = protagonistSig;
      opening.protagonist.portraitsBySignature = {
        ...(opening.protagonist.portraitsBySignature ?? {}),
        [protagonistSig]: reusedUrl,
      };
    } else {
      rawAssetTasks.push(() =>
        generateAndStoreAsset({
          signal,
          store: openingStore,
          storyId,
          storyTitle: title,
          artStyle,
          kind: "protagonist",
          protagonist: opening.protagonist,
          equipped: startEquipped,
          equippedItems: startEquippedItems,
          itemCatalog: startCatalog,
          conditionNote: startCondition,
          modelConfig,
          apiKeyOverride: imageKeyOverride,
          onUsage: (u) => {
            pendingImageUsage.push({ operation: "opening-protagonist", ...u });
          },
        })
          .then((url) => {
            opening.protagonist.bodyPortraitUrl = url;
            opening.protagonist.bodyPortraitSignature = protagonistSig;
            opening.protagonist.portraitsBySignature = {
              ...(opening.protagonist.portraitsBySignature ?? {}),
              [protagonistSig]: url,
            };
          })
          .catch((err) => {
            if (signal.aborted) return;
            console.warn("Opening protagonist portrait skipped:", err);
          })
      );
    }

    // Carry safe pre-painted inner voice portraits straight from Atelier blueprint.
    if (blueprint?.voices && blueprint.voices.length > 0) {
      opening.voices = opening.voices.map((v) => {
        const match = blueprint.voices.find(
          (bv) =>
            bv.id === v.id ||
            bv.name.trim().toLowerCase() === v.name.trim().toLowerCase()
        );
        if (match?.portraitUrl && isSafeAssetUrl(match.portraitUrl)) {
          return {
            ...v,
            portraitUrl: match.portraitUrl.trim(),
            ...(match.visualPrompt?.trim() && !v.visualPrompt?.trim()
              ? { visualPrompt: match.visualPrompt.trim() }
              : {}),
          };
        }
        return match?.visualPrompt?.trim() && !v.visualPrompt?.trim()
          ? { ...v, visualPrompt: match.visualPrompt.trim() }
          : v;
      });
    }

    // Also paint portraits for any inner voices speaking on Turn 1 that lack one.
    const speakingVoiceIds = new Set(
      (opening.rootNode.innerVoices ?? []).map((iv) => iv.stat)
    );
    for (const voice of opening.voices) {
      if (!speakingVoiceIds.has(voice.id) || voice.portraitUrl) continue;
      rawAssetTasks.push(() =>
        generateAndStoreAsset({
          signal,
          store: openingStore,
          storyId,
          storyTitle: title,
          storyGenre: genre,
          storyPremise: premise,
          artStyle,
          kind: "voice",
          voice,
          modelConfig,
          apiKeyOverride: imageKeyOverride,
          onUsage: (u) => {
            pendingImageUsage.push({ operation: "opening-voice", ...u });
          },
        })
          .then((url) => {
            voice.portraitUrl = url;
          })
          .catch((err) => {
            if (signal.aborted) return;
            console.warn(`Opening voice portrait skipped (${voice.id}):`, err);
          })
      );
    }

    const totalAssets = rawAssetTasks.length;
    if (totalAssets > 0) {
      let completedAssets = 0;
      onProgress?.({
        step: "art",
        percent: 45,
        completed: 0,
        total: totalAssets,
        label: `Painting opening scene & portraits (0 of ${totalAssets})…`,
      });
      await Promise.all(
        rawAssetTasks.map((runTask) =>
          runTask().finally(() => {
            completedAssets += 1;
            const artPercent =
              45 + Math.round((completedAssets / totalAssets) * 43);
            onProgress?.({
              step: "art",
              percent: artPercent,
              completed: completedAssets,
              total: totalAssets,
              label: `Painting opening scene & portraits (${completedAssets} of ${totalAssets})…`,
            });
          })
        )
      );
    } else {
      onProgress?.({
        step: "art",
        percent: 85,
        label: "Reusing your painted preview art…",
      });
    }

    const castCharacters =
      modelConfig.voiceProvider !== "off"
        ? autoCastRosterForProvider({
            characters: opening.characters,
            provider: modelConfig.voiceProvider,
            model: modelConfig.voiceModel,
            narratorVoiceId: modelConfig.narratorVoiceId,
          })
        : opening.characters;

    const artCache: StoryArtCache = {};
    if (startLoc?.imageUrl) {
      artCache.locations = {
        [startLoc.id]: {
          url: startLoc.imageUrl,
          promptHash: computeVisualPromptHash(startLoc.visualPrompt),
        },
      };
    }
    if (firstChar && firstChar.portraits[firstExpr]) {
      artCache.portraits = {
        [firstChar.id]: {
          [firstExpr]: {
            url: firstChar.portraits[firstExpr]!,
            promptHash: computeVisualPromptHash(firstChar.visualPrompt),
          },
        },
      };
    }
    for (const voice of opening.voices) {
      if (!voice.portraitUrl) continue;
      artCache.voices = {
        ...(artCache.voices ?? {}),
        [voice.id]: {
          url: voice.portraitUrl,
          promptHash: computeVoicePromptHash(voice),
        },
      };
    }

    const story: Story = {
      id: storyId,
      title,
      genre,
      premise,
      artStyle,
      createdAt: now,
      updatedAt: now,
      currentNodeId: opening.rootNode.id,
      rootNodeId: opening.rootNode.id,
      modelConfig,
      voices: opening.voices,
      protagonist: opening.protagonist,
      characters: castCharacters,
      locations: opening.locations,
      nodes: {
        [opening.rootNode.id]: {
          ...opening.rootNode,
          isDraft: false,
          committedAt: now,
        },
      },
      visitedNodeIds: [opening.rootNode.id],
      branchProvenanceVersion: 2,
      artCache,
    };

    onProgress?.({
      step: "saving",
      percent: 92,
      label: "Saving your story…",
    });

    // All painting jobs have settled. Only clean up this attempt's uploads
    // if cancellation arrived before the save began.
    const created = signal.aborted ? null : await store.createStory(story, auth.user!.id);
    if (!created && uploadedKeys.length) {
      await store.discardOpeningAssets(storyId, uploadedKeys).catch(() => {
        console.warn("Could not discard all artwork for a cancelled opening.");
      });
    }

    // Completed work can still be billable when there is no saved story.
    try {
      const telemetryTasks: Promise<void>[] = [];
      if (modelConfig.textProvider !== "mock" && opening.usage) {
        const { costUsd, costSource } = estimateTextCostUsd({
          provider: modelConfig.textProvider,
          model: modelConfig.textModel,
          inputTokens: opening.usage.inputTokens,
          outputTokens: opening.usage.outputTokens,
          cachedInputTokens: opening.usage.cachedInputTokens,
          exactCostUsd: opening.usage.exactCostUsd,
        });
        telemetryTasks.push(
          store.recordUsageEvent({
            userId: auth.user!.id,
            storyId: created?.id ?? null,
            kind: "text",
            operation: "opening",
            provider: modelConfig.textProvider,
            model: modelConfig.textModel,
            inputTokens: opening.usage.inputTokens,
            outputTokens: opening.usage.outputTokens,
            cachedInputTokens: opening.usage.cachedInputTokens,
            reasoningTokens: opening.usage.reasoningTokens,
            characters: 0,
            images: 0,
            costUsd,
            costSource,
          })
        );
      }
      if (modelConfig.imageProvider !== "mock") {
        for (const imgUsage of pendingImageUsage) {
          const { costUsd, costSource } = estimateImageCostUsd({
            provider: modelConfig.imageProvider,
            model: modelConfig.imageModel,
            images: imgUsage.images,
            outputTokens: imgUsage.outputTokens,
            exactCostUsd: imgUsage.exactCostUsd,
          });
          telemetryTasks.push(
            store.recordUsageEvent({
              userId: auth.user!.id,
              storyId: created?.id ?? null,
              kind: "image",
              operation: imgUsage.operation,
              provider: modelConfig.imageProvider,
              model: modelConfig.imageModel,
              inputTokens: imgUsage.inputTokens ?? 0,
              outputTokens: imgUsage.outputTokens ?? 0,
              cachedInputTokens: 0,
              reasoningTokens: 0,
              characters: 0,
              images: imgUsage.images,
              costUsd,
              costSource,
            })
          );
        }
      }
      if (telemetryTasks.length > 0) {
        await Promise.allSettled(telemetryTasks);
      }
    } catch {
      // Telemetry failures must never block story creation.
    }

    if (!created) throw signal.reason;
    return created;
  };

  if (wantsNdjsonStream(request)) {
    const providerLabel =
      modelConfig.textProvider === "custom" &&
      isRefuselessBaseUrl(modelConfig.customBaseUrl)
        ? "Refuseless"
        : undefined;

    let finished: Promise<void>;
    const stream = new ReadableStream<Uint8Array>({
      cancel() {
        streamAbort.abort();
        return finished;
      },
      start(controller) {
        let closed = false;
        const safeEnqueue = (chunk: Uint8Array) => {
          if (closed || signal.aborted) return;
          try {
            controller.enqueue(chunk);
          } catch {
            closed = true;
            streamAbort.abort();
          }
        };
        const safeClose = () => {
          if (closed) return;
          closed = true;
          try {
            controller.close();
          } catch {
            // Stream already closed or cancelled by client.
          }
        };

        finished = runCreateStory((progress) => {
          safeEnqueue(encodeNdjsonLine({ type: "progress", ...progress }));
        }).then((created) => {
          safeEnqueue(
            encodeNdjsonLine({ type: "done", data: { story: created } })
          );
        }).catch(async (err) => {
          if (signal.aborted) return;
          const errorResp = toProviderApiErrorResponse(err, {
            fallbackMessage: "Failed to create story.",
            logTag: "api/stories POST",
            providerLabel,
            requestSignal: request.signal,
          });
          const body = (await errorResp.json().catch(() => ({}))) as {
            error?: string;
          };
          safeEnqueue(
            encodeNdjsonLine({
              type: "error",
              error: body.error || "Failed to create story.",
              status: errorResp.status,
            })
          );
        }).finally(safeClose);
        return finished;
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  }

  try {
    const created = await runCreateStory();
    return NextResponse.json({ story: created }, { status: 201 });
  } catch (err) {
    return toProviderApiErrorResponse(err, {
      fallbackMessage: "Failed to create story.",
      logTag: "api/stories POST",
      providerLabel:
        modelConfig.textProvider === "custom" &&
        isRefuselessBaseUrl(modelConfig.customBaseUrl)
          ? "Refuseless"
          : undefined,
      requestSignal: request.signal,
    });
  }
}
