import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import {
  evaluateChoiceAction,
  resolvePrefetchCheckRoll,
} from "@/lib/game/checks";
import { PrefetchSchema } from "@/lib/game/schema";
import {
  computeDraftRevisionKey,
  resolveActiveWorld,
  resolvePrefetchDecision,
} from "@/lib/game/world-lineage";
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

  const { parentNodeId, choiceId, force = false, expectedParentRevision } = parsed.data;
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
  const liveParentRevision = computeDraftRevisionKey(
    story,
    parentNode,
    modelConfig
  );

  if (expectedParentRevision && expectedParentRevision !== liveParentRevision) {
    return NextResponse.json(
      {
        error: "Your gear or stats changed while preparing this option. Refreshing choices.",
        code: "stale_draft_revision",
        parentStateRevision: liveParentRevision,
      },
      { status: 409 }
    );
  }

  const decision = resolvePrefetchDecision(
    story,
    parentNodeId,
    choiceId,
    enableSkillChecks,
    force,
    liveParentRevision
  );
  if (decision.kind === "not_found") {
    return NextResponse.json({ error: decision.error }, { status: 404 });
  }
  if (decision.kind === "uncommitted_parent") {
    return NextResponse.json(
      { error: "Cannot prefetch branches from an uncommitted draft." },
      { status: 409 }
    );
  }
  if (decision.kind === "reuse") {
    return NextResponse.json({
      nodeId: decision.node.id,
      parentNodeId,
      choiceId,
      cached: true,
      parentStateRevision: decision.node.parentStateRevision ?? liveParentRevision,
      checkResult: decision.node.checkResult,
    });
  }

  const parentWorld = resolveActiveWorld(story, parentNode.id);
  const parentStoryView = {
    ...story,
    characters: parentWorld.characters,
    locations: parentWorld.locations,
    voices: parentWorld.voices,
  };

  const gate = evaluateChoiceAction(
    parentStoryView,
    parentNode,
    choiceId,
    enableSkillChecks
  );
  if (!gate.allowed && !gate.isRevisit) {
    return NextResponse.json(
      {
        error:
          gate.blockReason === "spent_red_check"
            ? "This one-attempt check has already been spent."
            : "This check is locked until you find a relevant clue or improve the stat.",
        code: gate.blockReason ?? "check_unavailable",
      },
      { status: 409 }
    );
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
    parentStoryView,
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
        characters: { ...parentWorld.characters, ...nextCharacters },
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

    const draftNode = {
      ...(nextCharacters && Object.keys(nextCharacters).length > 0
        ? {
            ...generated.node,
            discoveries: {
              ...(generated.node.discoveries ?? {}),
              characters: nextCharacters,
            },
          }
        : generated.node),
      parentStateRevision: liveParentRevision,
    };

    const storedNode = await store.saveDraftNode(
      story.id,
      draftNode,
      {
        replaceExisting: decision.replaceExisting,
        expectedParentRevision: liveParentRevision,
      },
      auth.user.id
    );

    if (!storedNode) {
      return NextResponse.json(
        {
          error: "Your gear or stats changed while preparing this option. Refreshing choices.",
          code: "stale_draft_revision",
          parentStateRevision: liveParentRevision,
        },
        { status: 409 }
      );
    }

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

    const saved = storedNode;
    return NextResponse.json({
      nodeId: saved.id,
      parentNodeId,
      choiceId,
      cached: false,
      parentStateRevision: saved.parentStateRevision ?? liveParentRevision,
      checkResult: saved.checkResult,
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
