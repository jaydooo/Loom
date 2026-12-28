import { NextResponse } from "next/server";
import { isRequestAuthorized } from "@/lib/auth";
import { GenerateAssetSchema } from "@/lib/game/schema";
import { generateAndStoreAsset } from "@/lib/ai/image-generator";
import { MissingApiKeyError } from "@/lib/ai/providers";
import { getStoryStore } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isRequestAuthorized())) {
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
    return NextResponse.json(
      { error: "Invalid asset request.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const { kind, targetId, expression = "neutral", force } = parsed.data;
  const store = getStoryStore();
  const story = await store.getStory(id);
  if (!story) {
    return NextResponse.json({ error: "Story not found." }, { status: 404 });
  }

  const modelConfig = parsed.data.modelConfig ?? story.modelConfig;
  const imageKeyOverride = request.headers.get("x-loom-image-key") ?? undefined;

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
      const url = await generateAndStoreAsset({
        store,
        storyId: story.id,
        artStyle: story.artStyle,
        kind: "location",
        location,
        mood: currentNode?.mood ?? "mysterious",
        modelConfig,
        apiKeyOverride: imageKeyOverride,
      });
      await store.updateAssetUrl(
        story.id,
        { kind: "location", targetId },
        url
      );
      return NextResponse.json({ url, cached: false });
    } catch (err) {
      if (err instanceof MissingApiKeyError) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      const message =
        err instanceof Error ? err.message : "Failed to generate location art.";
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
    const url = await generateAndStoreAsset({
      store,
      storyId: story.id,
      artStyle: story.artStyle,
      kind: "portrait",
      character,
      expression,
      modelConfig,
      apiKeyOverride: imageKeyOverride,
    });
    await store.updateAssetUrl(
      story.id,
      { kind: "portrait", targetId, expression },
      url
    );
    return NextResponse.json({ url, cached: false });
  } catch (err) {
    if (err instanceof MissingApiKeyError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    const message =
      err instanceof Error ? err.message : "Failed to generate portrait.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
