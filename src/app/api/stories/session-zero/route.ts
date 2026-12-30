import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { generateSessionZeroTurn } from "@/lib/ai/story-generator";
import { formatZodIssues } from "@/lib/ai/json-repair";
import { MissingApiKeyError } from "@/lib/ai/providers";
import { estimateTextCostUsd } from "@/lib/ai/usage-pricing";
import { SessionZeroChatRequestSchema } from "@/lib/game/schema";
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

  const parsed = SessionZeroChatRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const detail = formatZodIssues(parsed.error.issues);
    return NextResponse.json(
      {
        error: detail
          ? `Invalid Session Zero request (${detail}).`
          : "Invalid Session Zero request.",
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const { modelConfig, ...sessionZeroInput } = parsed.data;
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
    const result = await generateSessionZeroTurn(
      sessionZeroInput,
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
          operation: "session-zero",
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
        // Telemetry errors must never block Session Zero chat.
      }
    }

    return NextResponse.json({
      gmReply: result.gmReply,
      quickReplies: result.quickReplies,
      patchSummary: result.patchSummary,
      titleSuggestion: result.titleSuggestion,
      genreSuggestion: result.genreSuggestion,
      premiseSuggestion: result.premiseSuggestion,
      blueprint: result.blueprint,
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
        : "Failed to run Session Zero GM turn.";
    console.error("[api/stories/session-zero] POST failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
