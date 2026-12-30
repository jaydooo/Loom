import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import {
  generateCharacterPitch,
  generateWorldPitch,
} from "@/lib/ai/story-generator";
import { formatZodIssues } from "@/lib/ai/json-repair";
import { MissingApiKeyError } from "@/lib/ai/providers";
import { estimateTextCostUsd } from "@/lib/ai/usage-pricing";
import { SessionZeroPitchRequestSchema } from "@/lib/game/schema";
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

  const parsed = SessionZeroPitchRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const detail = formatZodIssues(parsed.error.issues);
    return NextResponse.json(
      {
        error: detail
          ? `Invalid Session Zero pitch request (${detail}).`
          : "Invalid Session Zero pitch request.",
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const { modelConfig } = parsed.data;
  const store = getStoryStore();
  const headerTextKey = request.headers.get("x-loom-text-key")?.trim() || undefined;
  const profile =
    modelConfig.textProvider !== "mock" && !headerTextKey
      ? await store.getProfile(auth.user.id)
      : null;
  const textKeyOverride =
    headerTextKey ||
    (modelConfig.textProvider !== "mock"
      ? profile?.apiKeys[modelConfig.textProvider]
      : undefined);

  try {
    const recordUsage = async (
      operation: string,
      usage?: {
        inputTokens: number;
        outputTokens: number;
        cachedInputTokens: number;
        reasoningTokens: number;
        exactCostUsd?: number;
      }
    ) => {
      if (modelConfig.textProvider === "mock" || !usage) return;
      try {
        const { costUsd, costSource } = estimateTextCostUsd({
          provider: modelConfig.textProvider,
          model: modelConfig.textModel,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cachedInputTokens: usage.cachedInputTokens,
          exactCostUsd: usage.exactCostUsd,
        });
        await store.recordUsageEvent({
          userId: auth.user!.id,
          storyId: null,
          kind: "text",
          operation,
          provider: modelConfig.textProvider,
          model: modelConfig.textModel,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cachedInputTokens: usage.cachedInputTokens,
          reasoningTokens: usage.reasoningTokens,
          characters: 0,
          images: 0,
          costUsd,
          costSource,
        });
      } catch {
        // Telemetry failures must never block Session Zero pitching.
      }
    };

    if (parsed.data.stage === "world") {
      const result = await generateWorldPitch(
        {
          prompt: parsed.data.prompt,
          surpriseMe: parsed.data.surpriseMe,
          messages: parsed.data.messages,
          currentSeeds: parsed.data.currentSeeds,
          selectedSeedId: parsed.data.selectedSeedId,
        },
        modelConfig,
        textKeyOverride,
        request.signal
      );
      await recordUsage("session-zero-worlds", result.usage);
      return NextResponse.json({
        gmReply: result.gmReply,
        quickReplies: result.quickReplies,
        selectedSeedId: result.selectedSeedId,
        seeds: result.seeds,
      });
    }

    const result = await generateCharacterPitch(
      {
        selectedWorld: parsed.data.selectedWorld,
        prompt: parsed.data.prompt,
        surpriseMe: parsed.data.surpriseMe,
        messages: parsed.data.messages,
        currentCharacters: parsed.data.currentCharacters,
        selectedCharacterId: parsed.data.selectedCharacterId,
      },
      modelConfig,
      textKeyOverride,
      request.signal
    );
    await recordUsage("session-zero-characters", result.usage);
    return NextResponse.json({
      gmReply: result.gmReply,
      quickReplies: result.quickReplies,
      selectedCharacterId: result.selectedCharacterId,
      characters: result.characters,
    });
  } catch (err) {
    if (
      request.signal.aborted ||
      (err instanceof Error && err.name === "AbortError")
    ) {
      return new NextResponse(null, { status: 499 });
    }
    if (err instanceof MissingApiKeyError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    const message =
      err instanceof Error
        ? err.message
        : "Failed to run Session Zero pitch.";
    console.error("[api/stories/session-zero/pitch] POST failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
