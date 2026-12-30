import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import {
  isCachedBranchStaleForChecksMode,
  resolvePrefetchCheckRoll,
} from "@/lib/game/checks";
import { PrefetchSchema } from "@/lib/game/schema";
import { generateBeat } from "@/lib/ai/story-generator";
import { formatZodIssues } from "@/lib/ai/json-repair";
import { MissingApiKeyError } from "@/lib/ai/providers";
import { estimateTextCostUsd } from "@/lib/ai/usage-pricing";
import { autoCastRosterForProvider } from "@/lib/ai/voice-casting";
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

  const parsed = PrefetchSchema.safeParse(rawBody);
  if (!parsed.success) {
    const detail = formatZodIssues(parsed.error.issues);
    return NextResponse.json(
      {
        error: detail
          ? `Invalid prefetch payload (${detail}).`
          : "Invalid prefetch payload.",
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const { parentNodeId, choiceId, force = false } = parsed.data;
  const store = getStoryStore();
  const story = await store.getStory(id, auth.user.id);
  if (!story) {
    return NextResponse.json({ error: "Story not found." }, { status: 404 });
  }

  const parentNode = story.nodes[parentNodeId];
  if (!parentNode) {
    return NextResponse.json({ error: "Parent node not found." }, { status: 404 });
  }

  const choice = parentNode.choices.find((c) => c.id === choiceId);
  if (!choice) {
    return NextResponse.json({ error: "Choice not found on node." }, { status: 404 });
  }

  const modelConfig = parsed.data.modelConfig ?? story.modelConfig;
  const enableSkillChecks = modelConfig.enableSkillChecks ?? true;

  // Idempotent cache hit if this branch was already pre-generated (unless force-regenerating
  // or an unvisited draft still carries a dice roll while skill checks are disabled).
  let staleForChecksDisabled = false;
  if (!force) {
    const cached = Object.values(story.nodes).find(
      (n) => n.parentNodeId === parentNodeId && n.fromChoiceId === choiceId
    );
    if (cached) {
      if (
        isCachedBranchStaleForChecksMode(
          cached,
          story.visitedNodeIds,
          enableSkillChecks
        )
      ) {
        staleForChecksDisabled = true;
      } else {
        return NextResponse.json({ node: cached, cached: true });
      }
    }
  }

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

  const checkResult = resolvePrefetchCheckRoll(
    story,
    parentNode,
    choice,
    enableSkillChecks
  );

  try {
    const generated = await generateBeat(
      story,
      parentNode,
      choice,
      modelConfig,
      textKeyOverride,
      request.signal,
      checkResult
    );

    if (request.signal.aborted) {
      return new NextResponse(null, { status: 499 });
    }

    let nextCharacters = generated.newCharacters;
    if (
      modelConfig.voiceProvider !== "off" &&
      nextCharacters &&
      Object.keys(nextCharacters).length > 0
    ) {
      const merged = autoCastRosterForProvider({
        characters: { ...story.characters, ...nextCharacters },
        provider: modelConfig.voiceProvider,
        model: modelConfig.voiceModel,
        narratorVoiceId: modelConfig.narratorVoiceId,
        onlyCharacterIds: Object.keys(nextCharacters),
      });
      nextCharacters = {};
      for (const charId of Object.keys(generated.newCharacters)) {
        if (merged[charId]) nextCharacters[charId] = merged[charId];
      }
    }

    const storedNode = await store.upsertNodeAndRegistries(
      story.id,
      generated.node,
      nextCharacters,
      generated.newLocations,
      { replaceExisting: force || staleForChecksDisabled },
      auth.user.id,
      generated.newVoices
    );

    if (modelConfig.textProvider !== "mock" && generated.usage) {
      try {
        const { costUsd, costSource } = estimateTextCostUsd({
          provider: modelConfig.textProvider,
          model: modelConfig.textModel,
          inputTokens: generated.usage.inputTokens,
          outputTokens: generated.usage.outputTokens,
          cachedInputTokens: generated.usage.cachedInputTokens,
          exactCostUsd: generated.usage.exactCostUsd,
        });
        await store.recordUsageEvent({
          userId: auth.user.id,
          storyId: story.id,
          kind: "text",
          operation: "prefetch",
          provider: modelConfig.textProvider,
          model: modelConfig.textModel,
          inputTokens: generated.usage.inputTokens,
          outputTokens: generated.usage.outputTokens,
          cachedInputTokens: generated.usage.cachedInputTokens,
          reasoningTokens: generated.usage.reasoningTokens,
          characters: 0,
          images: 0,
          costUsd,
          costSource,
        });
      } catch {
        // Telemetry failures must never fail branch generation.
      }
    }

    return NextResponse.json({
      node: storedNode ?? generated.node,
      newCharacters: nextCharacters,
      newLocations: generated.newLocations,
      ...(generated.newVoices ? { newVoices: generated.newVoices } : {}),
      cached: false,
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
      err instanceof Error ? err.message : "Failed to generate branch.";
    console.error("[api/stories/[id]/prefetch] POST failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
