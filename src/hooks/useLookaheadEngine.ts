"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { buildProviderKeyHeaders } from "@/lib/client-keys";
import { isCachedBranchStaleForChecksMode } from "@/lib/game/checks";
import type {
  CharacterProfile,
  LocationProfile,
  ModelConfig,
  Story,
  StoryNode,
  StoryVoice,
} from "@/lib/game/types";

export type BranchStatus = "idle" | "generating" | "ready" | "error";

export interface BranchState {
  status: BranchStatus;
  node?: StoryNode;
  newCharacters?: Record<string, CharacterProfile>;
  newLocations?: Record<string, LocationProfile>;
  newVoices?: StoryVoice[];
  error?: string;
  durationMs?: number;
  cached?: boolean;
}

interface PrefetchPayload {
  node: StoryNode;
  newCharacters?: Record<string, CharacterProfile>;
  newLocations?: Record<string, LocationProfile>;
  newVoices?: StoryVoice[];
  cached?: boolean;
  error?: string;
}

interface UseLookaheadEngineOptions {
  story: Story | null;
  currentNode: StoryNode | null;
  modelConfig: ModelConfig | null;
  onAdvance: (
    nextNode: StoryNode,
    newCharacters?: Record<string, CharacterProfile>,
    newLocations?: Record<string, LocationProfile>,
    newVoices?: StoryVoice[]
  ) => void;
}

function findCachedChild(
  story: Story,
  parentNodeId: string,
  choiceId: string,
  enableSkillChecks: boolean
): StoryNode | undefined {
  const existing = Object.values(story.nodes).find(
    (node) =>
      node.parentNodeId === parentNodeId && node.fromChoiceId === choiceId
  );
  if (!existing) return undefined;
  if (
    isCachedBranchStaleForChecksMode(
      existing,
      story.visitedNodeIds,
      enableSkillChecks
    )
  ) {
    return undefined;
  }
  return existing;
}

export function useLookaheadEngine({
  story,
  currentNode,
  modelConfig,
  onAdvance,
}: UseLookaheadEngineOptions) {
  const [branchMap, setBranchMap] = useState<Record<string, BranchState>>({});
  const [pendingChoiceId, setPendingChoiceId] = useState<string | null>(null);
  const [abortedCount, setAbortedCount] = useState<number>(0);

  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const promisesRef = useRef<Map<string, Promise<PrefetchPayload | null>>>(
    new Map()
  );
  const pendingChoiceRef = useRef<string | null>(null);
  const activeNodeIdRef = useRef<string | null>(null);
  const branchMapRef = useRef<Record<string, BranchState>>({});

  branchMapRef.current = branchMap;
  pendingChoiceRef.current = pendingChoiceId;
  activeNodeIdRef.current = currentNode?.id ?? null;

  const abortAllExcept = useCallback((keepChoiceId?: string) => {
    let cancelled = 0;
    for (const [choiceId, controller] of controllersRef.current.entries()) {
      if (choiceId === keepChoiceId) continue;
      if (!controller.signal.aborted) {
        controller.abort();
        cancelled += 1;
      }
      controllersRef.current.delete(choiceId);
      promisesRef.current.delete(choiceId);
    }
    if (cancelled > 0) {
      setAbortedCount((prev) => prev + cancelled);
    }
  }, []);

  const startPrefetch = useCallback(
    (
      choiceId: string,
      forceFreshNodeId?: string,
      options?: { force?: boolean; configOverride?: ModelConfig }
    ) => {
      const effectiveConfig = options?.configOverride ?? modelConfig;
      if (!story || !currentNode || !effectiveConfig) return;
      const parentId = forceFreshNodeId ?? currentNode.id;

      // Avoid double-launching an active request for the same choice (unless forced).
      if (controllersRef.current.has(choiceId) && !options?.force) return;

      const controller = new AbortController();
      controllersRef.current.set(choiceId, controller);
      const startedAt = performance.now();

      setBranchMap((prev) => ({
        ...prev,
        [choiceId]: { status: "generating" },
      }));

      const promise = (async (): Promise<PrefetchPayload | null> => {
        try {
          const response = await fetch(`/api/stories/${story.id}/prefetch`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...buildProviderKeyHeaders(effectiveConfig.textProvider),
            },
            body: JSON.stringify({
              parentNodeId: parentId,
              choiceId,
              modelConfig: effectiveConfig,
              ...(options?.force ? { force: true } : {}),
            }),
            signal: controller.signal,
          });

          const data = (await response.json()) as PrefetchPayload;
          if (!response.ok) {
            throw new Error(data.error || `Request failed (${response.status})`);
          }

          const durationMs = Math.round(performance.now() - startedAt);

          if (controller.signal.aborted || activeNodeIdRef.current !== parentId) {
            return null;
          }

          setBranchMap((prev) => ({
            ...prev,
            [choiceId]: {
              status: "ready",
              node: data.node,
              newCharacters: data.newCharacters,
              newLocations: data.newLocations,
              newVoices: data.newVoices,
              durationMs,
              cached: data.cached,
            },
          }));

          return data;
        } catch (err) {
          if (
            controller.signal.aborted ||
            (err instanceof DOMException && err.name === "AbortError")
          ) {
            return null;
          }

          if (activeNodeIdRef.current !== parentId) {
            return null;
          }

          const message =
            err instanceof Error ? err.message : "Failed to generate branch.";
          setBranchMap((prev) => ({
            ...prev,
            [choiceId]: {
              status: "error",
              error: message,
            },
          }));
          if (pendingChoiceRef.current === choiceId) {
            setPendingChoiceId(null);
          }
          return null;
        } finally {
          if (controllersRef.current.get(choiceId) === controller) {
            controllersRef.current.delete(choiceId);
            promisesRef.current.delete(choiceId);
          }
        }
      })();

      promisesRef.current.set(choiceId, promise);
      return promise;
    },
    [story, currentNode, modelConfig]
  );

  // Kick off parallel Depth-1 lookahead whenever the active node changes.
  useEffect(() => {
    abortAllExcept();
    setPendingChoiceId(null);

    if (!story || !currentNode || !modelConfig) {
      setBranchMap({});
      return;
    }

    const initial: Record<string, BranchState> = {};
    const toFetch: string[] = [];

    const enableSkillChecks = modelConfig.enableSkillChecks ?? true;
    for (const choice of currentNode.choices) {
      const existing = findCachedChild(
        story,
        currentNode.id,
        choice.id,
        enableSkillChecks
      );
      if (existing) {
        initial[choice.id] = {
          status: "ready",
          node: existing,
          durationMs: 0,
          cached: true,
        };
      } else {
        initial[choice.id] = { status: "idle" };
        toFetch.push(choice.id);
      }
    }

    setBranchMap(initial);

    for (const choiceId of toFetch) {
      void startPrefetch(choiceId, currentNode.id);
    }

    return () => {
      abortAllExcept();
    };
    // Intentionally keyed on currentNode.id so story node insertions from prefetch don't restart loops.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story?.id, currentNode?.id]);

  const selectChoice = useCallback(
    async (choiceId: string) => {
      if (!story || !currentNode) return;

      // Cancel all sibling branches immediately to save tokens & latency.
      abortAllExcept(choiceId);

      const currentState = branchMapRef.current[choiceId];
      if (currentState?.status === "ready" && currentState.node) {
        setPendingChoiceId(null);
        onAdvance(
          currentState.node,
          currentState.newCharacters,
          currentState.newLocations,
          currentState.newVoices
        );
        return;
      }

      const cachedInStory = findCachedChild(
        story,
        currentNode.id,
        choiceId,
        modelConfig?.enableSkillChecks ?? true
      );
      if (cachedInStory) {
        setPendingChoiceId(null);
        onAdvance(cachedInStory);
        return;
      }

      setPendingChoiceId(choiceId);
      const inFlight =
        promisesRef.current.get(choiceId) ??
        startPrefetch(choiceId, currentNode.id);

      const result = await inFlight;
      if (result && result.node && activeNodeIdRef.current === currentNode.id) {
        setPendingChoiceId(null);
        onAdvance(
          result.node,
          result.newCharacters,
          result.newLocations,
          result.newVoices
        );
      }
    },
    [story, currentNode, abortAllExcept, onAdvance, startPrefetch]
  );

  const retryFailed = useCallback(() => {
    if (!currentNode) return;
    for (const choice of currentNode.choices) {
      const state = branchMapRef.current[choice.id];
      if (!state || state.status === "error" || state.status === "idle") {
        void startPrefetch(choice.id, currentNode.id);
      }
    }
  }, [currentNode, startPrefetch]);

  const retryChoice = useCallback(
    (choiceId: string) => {
      if (!currentNode) return;
      void startPrefetch(choiceId, currentNode.id);
    },
    [currentNode, startPrefetch]
  );

  const regenerateBranches = useCallback(
    (configOverride?: ModelConfig) => {
      if (!currentNode) return;
      abortAllExcept();
      setPendingChoiceId(null);

      const nextState: Record<string, BranchState> = {};
      for (const choice of currentNode.choices) {
        nextState[choice.id] = { status: "generating" };
      }
      setBranchMap(nextState);

      for (const choice of currentNode.choices) {
        void startPrefetch(choice.id, currentNode.id, {
          force: true,
          configOverride,
        });
      }
    },
    [currentNode, abortAllExcept, startPrefetch]
  );

  return {
    branchMap,
    pendingChoiceId,
    abortedCount,
    selectChoice,
    retryFailed,
    retryChoice,
    regenerateBranches,
  };
}
