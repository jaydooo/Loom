import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { generateArtVibes } from "@/lib/ai/story-generator";
import { formatZodIssues } from "@/lib/ai/json-repair";
import { toProviderApiErrorResponse } from "@/lib/ai/provider-errors";
import { isRefuselessBaseUrl } from "@/lib/ai/providers";
import { estimateTextCostUsd } from "@/lib/ai/usage-pricing";
import { ArtVibesRequestSchema } from "@/lib/game/schema";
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

  const parsed = ArtVibesRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const detail = formatZodIssues(parsed.error.issues);
    return NextResponse.json(
      {
        error: detail
          ? `Invalid art vibes request (${detail}).`
          : "Invalid art vibes request.",
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const { modelConfig, ...vibesInput } = parsed.data;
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
    const result = await generateArtVibes(
      vibesInput,
      modelConfig,
      textKeyOverride,
      request.signal
    );

    if (modelConfig.textProvider !== "mock" && result.usage) {
      try {
        const { costUsd, costSource } = estimateTextCostUsd({
          provider: modelConfig.textProvider,
          model: modelConfig.textModel,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          cachedInputTokens: result.usage.cachedInputTokens,
          exactCostUsd: result.usage.exactCostUsd,
        });
        await store.recordUsageEvent({
          userId: auth.user.id,
          storyId: null,
          kind: "text",
          operation: "session-zero-art-vibes",
          provider: modelConfig.textProvider,
          model: modelConfig.textModel,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          cachedInputTokens: result.usage.cachedInputTokens,
          reasoningTokens: result.usage.reasoningTokens,
          characters: 0,
          images: 0,
          costUsd,
          costSource,
        });
      } catch {
        // Telemetry failures must never block visual vibe exploration.
      }
    }

    return NextResponse.json({
      gmReply: result.gmReply,
      candidates: result.candidates,
    });
  } catch (err) {
    return toProviderApiErrorResponse(err, {
      fallbackMessage: "Failed to generate art vibe directions.",
      logTag: "api/stories/session-zero/art-vibes POST",
      providerLabel:
        modelConfig.textProvider === "custom" &&
        isRefuselessBaseUrl(modelConfig.customBaseUrl)
          ? "Refuseless"
          : undefined,
      requestSignal: request.signal,
    });
  }
}
