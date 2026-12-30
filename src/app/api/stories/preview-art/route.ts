import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { generateAndStoreAsset } from "@/lib/ai/image-generator";
import { formatZodIssues } from "@/lib/ai/json-repair";
import { MissingApiKeyError } from "@/lib/ai/providers";
import { estimateImageCostUsd } from "@/lib/ai/usage-pricing";
import { composeAppearanceFromTraits, inferItemMeta } from "@/lib/game/protagonist";
import { PreviewArtRequestSchema } from "@/lib/game/schema";
import type {
  EquippedLoadout,
  EquippableItemMeta,
  LocationProfile,
  ProtagonistProfile,
} from "@/lib/game/types";
import { getStoryStore } from "@/lib/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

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

  const parsed = PreviewArtRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const detail = formatZodIssues(parsed.error.issues);
    return NextResponse.json(
      {
        error: detail
          ? `Invalid preview art request (${detail}).`
          : "Invalid preview art request.",
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const {
    kind,
    title,
    genre,
    premise,
    artStyle,
    demoArtHint,
    protagonist,
    location,
    voice,
    modelConfig,
  } = parsed.data;

  const store = getStoryStore();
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

  const previewBucketId = `preview-${crypto
    .createHash("sha256")
    .update(auth.user.id)
    .digest("hex")
    .slice(0, 10)}`;

  const capturedUsage: Array<{
    inputTokens?: number;
    outputTokens?: number;
    images: number;
    exactCostUsd?: number;
  }> = [];

  try {
    let url: string;
    if (kind === "protagonist") {
      const composed = protagonist?.traits
        ? composeAppearanceFromTraits(
            protagonist.traits,
            protagonist.appearance
          )
        : null;
      const protProfile: ProtagonistProfile = {
        name: protagonist?.name.trim() || "The Drifter",
        archetype: protagonist?.archetype.trim() || "Investigator",
        appearance:
          composed?.appearance ||
          protagonist?.appearance.trim() ||
          "Weathered bearing, sharp watchful eyes, worn dark travel attire.",
        visualPrompt:
          protagonist?.visualPrompt?.trim() ||
          composed?.visualPrompt ||
          protagonist?.appearance.trim() ||
          `Expressive portrait of a ${protagonist?.archetype || genre || "noir"} protagonist`,
        ...(protagonist?.traits ? { traits: protagonist.traits } : {}),
      };
      const equipped: EquippedLoadout = {};
      const itemCatalog: Record<string, EquippableItemMeta> = {};
      if (protagonist?.equipped) {
        for (const [slotKey, rawVal] of Object.entries(
          protagonist.equipped
        ) as Array<[keyof EquippedLoadout, string | null | undefined]>) {
          const clean = rawVal?.trim();
          if (clean) {
            equipped[slotKey] = clean;
            itemCatalog[clean] = inferItemMeta(clean);
          }
        }
      }
      url = await generateAndStoreAsset({
        store,
        storyId: previewBucketId,
        storyTitle: title || genre,
        artStyle,
        kind: "protagonist",
        protagonist: protProfile,
        equipped,
        itemCatalog,
        conditionNote: protagonist?.conditionNote?.trim() || undefined,
        demoArtHint,
        modelConfig,
        apiKeyOverride: imageKeyOverride,
        onUsage: (u) => {
          capturedUsage.push(u);
        },
      });
    } else if (kind === "voice") {
      if (!voice) {
        return NextResponse.json(
          { error: "Missing voice payload for voice preview." },
          { status: 400 }
        );
      }
      url = await generateAndStoreAsset({
        store,
        storyId: previewBucketId,
        storyTitle: title || genre,
        storyGenre: genre,
        storyPremise: premise,
        artStyle,
        kind: "voice",
        voice: {
          id: voice.id,
          name: voice.name,
          persona: voice.persona,
          color: voice.color,
          startingLevel: 5,
          ...(voice.visualPrompt?.trim()
            ? { visualPrompt: voice.visualPrompt.trim() }
            : {}),
        },
        modelConfig,
        apiKeyOverride: imageKeyOverride,
        onUsage: (u) => {
          capturedUsage.push(u);
        },
      });
    } else {
      const locProfile: LocationProfile = {
        id: location?.id.trim() || "opening-scene",
        name: location?.name.trim() || title || "Opening Scene",
        description:
          location?.description.trim() ||
          "An atmospheric opening setting framed for a literary story.",
        visualPrompt:
          location?.visualPrompt?.trim() ||
          location?.description.trim() ||
          `${title || genre || "Moody literary noir"} opening backdrop`,
        moodColor: location?.moodColor?.trim() || "#d9a952",
      };
      url = await generateAndStoreAsset({
        store,
        storyId: previewBucketId,
        storyTitle: title || genre,
        artStyle,
        kind: "location",
        location: locProfile,
        mood: location?.mood ?? "mysterious",
        demoArtHint,
        modelConfig,
        apiKeyOverride: imageKeyOverride,
        onUsage: (u) => {
          capturedUsage.push(u);
        },
      });
    }

    if (modelConfig.imageProvider !== "mock" && capturedUsage.length > 0) {
      try {
        const userId = auth.user.id;
        await Promise.allSettled(
          capturedUsage.map((imgUsage) => {
            const { costUsd, costSource } = estimateImageCostUsd({
              provider: modelConfig.imageProvider,
              model: modelConfig.imageModel,
              images: imgUsage.images,
              outputTokens: imgUsage.outputTokens,
              exactCostUsd: imgUsage.exactCostUsd,
            });
            return store.recordUsageEvent({
              userId,
              storyId: null,
              kind: "image",
              operation:
                kind === "protagonist"
                  ? "preview-protagonist"
                  : kind === "voice"
                    ? "preview-voice"
                    : "preview-location",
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
            });
          })
        );
      } catch {
        // Telemetry errors must never block artwork previewing.
      }
    }

    return NextResponse.json({ url, kind });
  } catch (err) {
    if (err instanceof MissingApiKeyError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    const message =
      err instanceof Error ? err.message : "Failed to paint preview artwork.";
    console.error("[api/stories/preview-art] POST failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
