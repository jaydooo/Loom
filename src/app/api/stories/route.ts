import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { isRequestAuthorized } from "@/lib/auth";
import { CreateStorySchema } from "@/lib/game/schema";
import { computeLoadoutSignature } from "@/lib/game/protagonist";
import type { Story } from "@/lib/game/types";
import { generateOpening } from "@/lib/ai/story-generator";
import { generateAndStoreAsset } from "@/lib/ai/image-generator";
import { MissingApiKeyError } from "@/lib/ai/providers";
import { getStoryStore } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await isRequestAuthorized())) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const store = getStoryStore();
  const stories = await store.listStories();
  return NextResponse.json({ backend: store.backend, stories });
}

export async function POST(request: Request) {
  if (!(await isRequestAuthorized())) {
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
    return NextResponse.json(
      { error: "Invalid story request.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const { title, genre, premise, artStyle, modelConfig } = parsed.data;
  const textKeyOverride = request.headers.get("x-loom-text-key") ?? undefined;
  const imageKeyOverride = request.headers.get("x-loom-image-key") ?? undefined;

  try {
    const opening = await generateOpening(
      { title, genre, premise, artStyle },
      modelConfig,
      textKeyOverride,
      request.signal
    );

    const store = getStoryStore();
    const storyId = `story-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    const startLoc = opening.locations[opening.rootNode.locationId];
    const firstDialogue = opening.rootNode.dialogue[0];
    const firstChar = firstDialogue
      ? opening.characters[firstDialogue.speakerId]
      : Object.values(opening.characters)[0];
    const firstExpr = firstDialogue?.expression ?? "neutral";

    // Generate initial backdrop & speaker portrait in parallel (non-fatal if image provider fails).
    const assetTasks: Promise<void>[] = [];
    if (startLoc) {
      assetTasks.push(
        generateAndStoreAsset({
          store,
          storyId,
          artStyle,
          kind: "location",
          location: startLoc,
          mood: opening.rootNode.mood,
          modelConfig,
          apiKeyOverride: imageKeyOverride,
        })
          .then((url) => {
            startLoc.imageUrl = url;
          })
          .catch((err) => {
            console.warn("Opening location art skipped:", err);
          })
      );
    }

    if (firstChar) {
      assetTasks.push(
        generateAndStoreAsset({
          store,
          storyId,
          artStyle,
          kind: "portrait",
          character: firstChar,
          expression: firstExpr,
          modelConfig,
          apiKeyOverride: imageKeyOverride,
        })
          .then((url) => {
            firstChar.portraits[firstExpr] = url;
          })
          .catch((err) => {
            console.warn("Opening character portrait skipped:", err);
          })
      );
    }

    const startEquipped = opening.rootNode.stateSnapshot.equipped ?? {};
    const startCatalog = opening.rootNode.stateSnapshot.itemCatalog ?? {};
    const startCondition = opening.rootNode.stateSnapshot.conditionNote;
    const protagonistSig = computeLoadoutSignature(
      opening.protagonist,
      startEquipped,
      startCondition
    );
    assetTasks.push(
      generateAndStoreAsset({
        store,
        storyId,
        storyTitle: title,
        artStyle,
        kind: "protagonist",
        protagonist: opening.protagonist,
        equipped: startEquipped,
        itemCatalog: startCatalog,
        conditionNote: startCondition,
        modelConfig,
        apiKeyOverride: imageKeyOverride,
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
          console.warn("Opening protagonist portrait skipped:", err);
        })
    );

    await Promise.all(assetTasks);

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
      protagonist: opening.protagonist,
      characters: opening.characters,
      locations: opening.locations,
      nodes: {
        [opening.rootNode.id]: opening.rootNode,
      },
      visitedNodeIds: [opening.rootNode.id],
    };

    const created = await store.createStory(story);
    return NextResponse.json({ story: created }, { status: 201 });
  } catch (err) {
    if (err instanceof MissingApiKeyError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    const message =
      err instanceof Error ? err.message : "Failed to create story.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
