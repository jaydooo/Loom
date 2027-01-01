"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildProviderKeyHeaders } from "@/lib/client-keys";
import { getLookaheadConcurrencyForConfig } from "@/lib/ai/reasoning-options";
import { evaluateChoiceAction } from "@/lib/game/checks";
import {
  computeDraftRevisionKey,
  isNodeCommitted,
} from "@/lib/game/world-lineage";
import type {
  CheckRollResult,
  CommitMode,
  ModelConfig,
  Story,
  StoryNode,
} from "@/lib/game/types";

export type BranchStatus = "idle" | "generating" | "ready" | "error";

export interface BranchState {
  status: BranchStatus;
  nodeId?: string;
  parentStateRevision?: string;
  checkResult?: CheckRollResult;
  error?: string;
  durationMs?: number;
  cached?: boolean;
}

interface PrefetchPayload {
  nodeId?: string;
  parentNodeId?: string;
  choiceId?: string;
  parentStateRevision?: string;
  checkResult?: CheckRollResult;
  cached?: boolean;
  code?: string;
  error?: string;
}

interface UseLookaheadEngineOptions {
  story: Story | null;
  currentNode: StoryNode | null;
  modelConfig: ModelConfig | null;
  pauseAutoPrefetch?: boolean;
  onCommitChoice: (params: {
    nodeId: string;
    mode: CommitMode;
    expectedParentNodeId: string;
    expectedParentRevision?: string;
  }) => Promise<void>;
}

function findCommittedChild(
  story: Story,
  parentNodeId: string,
  choiceId: string
): StoryNode | undefined {
  return Object.values(story.nodes).find(
    (node) =>
      node.parentNodeId === parentNodeId &&
      node.fromChoiceId === choiceId &&
      isNodeCommitted(story, node)
  );
}

function makeRevisionCacheKey(
  nodeId: string,
  choiceId: string,
  revision: string
): string {
  return `${nodeId}::${choiceId}::${revision}`;
}

export function useLookaheadEngine({
  story,
  currentNode,
  modelConfig,
  pauseAutoPrefetch = false,
  onCommitChoice,
}: UseLookaheadEngineOptions) {
  const [branchMap, setBranchMap] = useState<Record<string, BranchState>>({});
  const [pendingChoiceId, setPendingChoiceId] = useState<string | null>(null);
  const [abortedCount, setAbortedCount] = useState<number>(0);

  const activeRevision = useMemo(
    () =>
      story && currentNode && modelConfig
        ? computeDraftRevisionKey(story, currentNode, modelConfig)
        : null,
    [story, currentNode, modelConfig]
  );

  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const promisesRef = useRef<
    Map<string, { revision: string; promise: Promise<PrefetchPayload | null> }>
  >(new Map());
  const revisionCacheRef = useRef<Map<string, BranchState>>(new Map());
  const pendingChoiceRef = useRef<string | null>(null);
  const committingRef = useRef(false);
  const activeNodeIdRef = useRef<string | null>(null);
  const activeRevisionRef = useRef<string | null>(null);
  const branchMapRef = useRef<Record<string, BranchState>>({});
  const storyIdRef = useRef<string | null>(null);
  const queueCancelledRef = useRef(false);

  branchMapRef.current = branchMap;
  pendingChoiceRef.current = pendingChoiceId;
  activeNodeIdRef.current = currentNode?.id ?? null;
  activeRevisionRef.current = activeRevision;
  if (story?.id !== storyIdRef.current) {
    storyIdRef.current = story?.id ?? null;
    revisionCacheRef.current.clear();
  }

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
      options?: {
        force?: boolean;
        configOverride?: ModelConfig;
        revisionOverride?: string;
      }
    ) => {
      const effectiveConfig = options?.configOverride ?? modelConfig;
      if (!story || !currentNode || !effectiveConfig) return;
      const parentId = forceFreshNodeId ?? currentNode.id;
      const capturedRevision =
        options?.revisionOverride ??
        (options?.configOverride
          ? computeDraftRevisionKey(story, currentNode, effectiveConfig)
          : activeRevisionRef.current);
      if (!capturedRevision) return;

      // Avoid double-launching an active request for the same choice + revision (unless forced).
      const existingFlight = promisesRef.current.get(choiceId);
      if (
        controllersRef.current.has(choiceId) &&
        existingFlight?.revision === capturedRevision &&
        !options?.force
      ) {
        return existingFlight.promise;
      }

      if (controllersRef.current.has(choiceId)) {
        const old = controllersRef.current.get(choiceId);
        if (old && !old.signal.aborted) old.abort();
        controllersRef.current.delete(choiceId);
        promisesRef.current.delete(choiceId);
      }

      const controller = new AbortController();
      controllersRef.current.set(choiceId, controller);
      const startedAt = performance.now();

      // The server keeps one draft row per (parentId, choiceId). Once we send a
      // request for a different revision, drop any evicted revision from local cache
      // so toggling gear back later cleanly re-fetches instead of hitting 409.
      const branchCachePrefix = `${parentId}::${choiceId}::`;
      for (const cachedKey of Array.from(revisionCacheRef.current.keys())) {
        if (
          cachedKey.startsWith(branchCachePrefix) &&
          cachedKey !== makeRevisionCacheKey(parentId, choiceId, capturedRevision)
        ) {
          revisionCacheRef.current.delete(cachedKey);
        }
      }

      setBranchMap((prev) => ({
        ...prev,
        [choiceId]: {
          status: "generating",
          parentStateRevision: capturedRevision,
        },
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
              expectedParentRevision: capturedRevision,
              ...(options?.force ? { force: true } : {}),
            }),
            signal: controller.signal,
          });

          const data = (await response.json()) as PrefetchPayload | null;
          if (!response.ok || !data?.nodeId) {
            if (response.status === 409 && data?.code === "stale_draft_revision") {
              return null;
            }
            throw new Error(data?.error || "Could not prepare this choice.");
          }

          const durationMs = Math.round(performance.now() - startedAt);
          const resolvedRev = data.parentStateRevision ?? capturedRevision;

          if (
            controller.signal.aborted ||
            activeNodeIdRef.current !== parentId ||
            activeRevisionRef.current !== capturedRevision ||
            resolvedRev !== capturedRevision
          ) {
            return null;
          }

          const readyState: BranchState = {
            status: "ready",
            nodeId: data.nodeId,
            parentStateRevision: resolvedRev,
            checkResult: data.checkResult,
            durationMs,
            cached: data.cached,
          };
          revisionCacheRef.current.set(
            makeRevisionCacheKey(parentId, choiceId, resolvedRev),
            readyState
          );

          setBranchMap((prev) => ({
            ...prev,
            [choiceId]: readyState,
          }));

          return data;
        } catch (err) {
          if (
            controller.signal.aborted ||
            (err instanceof DOMException && err.name === "AbortError")
          ) {
            return null;
          }

          if (
            activeNodeIdRef.current !== parentId ||
            activeRevisionRef.current !== capturedRevision
          ) {
            return null;
          }

          const message = err instanceof SyntaxError
            ? "The next scene didn’t come through. Try again."
            : err instanceof Error ? err.message : "Could not prepare this choice.";
          setBranchMap((prev) => ({
            ...prev,
            [choiceId]: {
              status: "error",
              parentStateRevision: capturedRevision,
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

      promisesRef.current.set(choiceId, { revision: capturedRevision, promise });
      return promise;
    },
    [story, currentNode, modelConfig]
  );

  // Kick off parallel Depth-1 lookahead whenever the active node or gameplay-state revision changes.
  useEffect(() => {
    queueCancelledRef.current = true;
    abortAllExcept();
    setPendingChoiceId(null);
    committingRef.current = false;

    if (!story || !currentNode || !modelConfig || !activeRevision) {
      setBranchMap({});
      return;
    }

    const initial: Record<string, BranchState> = {};
    const toFetch: string[] = [];

    for (const choice of currentNode.choices) {
      const existing = findCommittedChild(story, currentNode.id, choice.id);
      if (existing) {
        initial[choice.id] = {
          status: "ready",
          nodeId: existing.id,
          checkResult: existing.checkResult,
          durationMs: 0,
          cached: true,
        };
        continue;
      }

      const gate = evaluateChoiceAction(
        story,
        currentNode,
        choice.id,
        modelConfig.enableSkillChecks ?? true
      );
      if (!gate.allowed) {
        initial[choice.id] = {
          status: "idle",
          parentStateRevision: activeRevision,
        };
        continue;
      }

      const cachedForRev = revisionCacheRef.current.get(
        makeRevisionCacheKey(currentNode.id, choice.id, activeRevision)
      );
      if (cachedForRev?.status === "ready" && cachedForRev.nodeId) {
        initial[choice.id] = cachedForRev;
        continue;
      }

      initial[choice.id] = {
        status: "idle",
        parentStateRevision: activeRevision,
      };
      toFetch.push(choice.id);
    }

    setBranchMap(initial);

    let cancelled = false;
    queueCancelledRef.current = false;

    if (!pauseAutoPrefetch && toFetch.length > 0) {
      const concurrency = getLookaheadConcurrencyForConfig(modelConfig);
      if (!Number.isFinite(concurrency) || concurrency >= toFetch.length) {
        for (const choiceId of toFetch) {
          void startPrefetch(choiceId, currentNode.id, {
            revisionOverride: activeRevision,
          });
        }
      } else {
        const pendingQueue = [...toFetch];
        const runWorker = async () => {
          while (
            !cancelled &&
            !queueCancelledRef.current &&
            pendingQueue.length > 0
          ) {
            const nextChoiceId = pendingQueue.shift();
            if (!nextChoiceId) break;
            if (
              activeNodeIdRef.current !== currentNode.id ||
              activeRevisionRef.current !== activeRevision
            ) {
              break;
            }
            const flight = startPrefetch(nextChoiceId, currentNode.id, {
              revisionOverride: activeRevision,
            });
            await flight;
          }
        };
        const workerCount = Math.max(1, Math.min(concurrency, pendingQueue.length));
        for (let i = 0; i < workerCount; i += 1) {
          void runWorker();
        }
      }
    }

    return () => {
      cancelled = true;
      queueCancelledRef.current = true;
      abortAllExcept();
    };
    // Intentionally keyed on story ID, node ID, gameplay revision, and sheet pause state so
    // non-gameplay tweaks (audio volume, theme, voice casting) never restart lookahead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story?.id, currentNode?.id, activeRevision, pauseAutoPrefetch]);

  const selectChoice = useCallback(
    async (choiceId: string) => {
      if (!story || !currentNode || committingRef.current) return;

      const parentNodeId = currentNode.id;
      const gate = evaluateChoiceAction(
        story,
        currentNode,
        choiceId,
        modelConfig?.enableSkillChecks ?? true
      );
      if (!gate.allowed) {
        return;
      }

      // Revisiting an already-committed child replays the saved timeline cleanly with no revision check.
      const committedInStory = findCommittedChild(story, parentNodeId, choiceId);
      if (committedInStory) {
        queueCancelledRef.current = true;
        abortAllExcept(choiceId);
        committingRef.current = true;
        setPendingChoiceId(choiceId);
        try {
          await onCommitChoice({
            nodeId: committedInStory.id,
            mode: "advance",
            expectedParentNodeId: parentNodeId,
          });
        } finally {
          committingRef.current = false;
          setPendingChoiceId(null);
        }
        return;
      }

      const capturedRevision = activeRevisionRef.current;
      if (!capturedRevision) return;

      // Cancel all sibling branches immediately to save tokens & latency.
      queueCancelledRef.current = true;
      abortAllExcept(choiceId);

      let targetNodeId: string | undefined;
      const currentState = branchMapRef.current[choiceId];
      if (
        currentState?.status === "ready" &&
        currentState.nodeId &&
        currentState.parentStateRevision === capturedRevision
      ) {
        targetNodeId = currentState.nodeId;
      } else {
        const cachedForRev = revisionCacheRef.current.get(
          makeRevisionCacheKey(parentNodeId, choiceId, capturedRevision)
        );
        if (cachedForRev?.status === "ready" && cachedForRev.nodeId) {
          targetNodeId = cachedForRev.nodeId;
        }
      }

      committingRef.current = true;
      setPendingChoiceId(choiceId);
      try {
        if (!targetNodeId) {
          const existingFlight = promisesRef.current.get(choiceId);
          const inFlight =
            existingFlight && existingFlight.revision === capturedRevision
              ? existingFlight.promise
              : startPrefetch(choiceId, parentNodeId, {
                  revisionOverride: capturedRevision,
                });
          const result = await inFlight;
          if (
            !result?.nodeId ||
            activeNodeIdRef.current !== parentNodeId ||
            activeRevisionRef.current !== capturedRevision ||
            (result.parentStateRevision &&
              result.parentStateRevision !== capturedRevision)
          ) {
            return;
          }
          targetNodeId = result.nodeId;
        }

        if (
          activeNodeIdRef.current !== parentNodeId ||
          activeRevisionRef.current !== capturedRevision
        ) {
          return;
        }

        await onCommitChoice({
          nodeId: targetNodeId,
          mode: "advance",
          expectedParentNodeId: parentNodeId,
          expectedParentRevision: capturedRevision,
        });
      } finally {
        committingRef.current = false;
        setPendingChoiceId(null);
      }
    },
    [story, currentNode, modelConfig, abortAllExcept, onCommitChoice, startPrefetch]
  );

  const retryFailed = useCallback(() => {
    if (!story || !currentNode || !activeRevisionRef.current) return;
    const checksEnabled = modelConfig?.enableSkillChecks ?? true;
    for (const choice of currentNode.choices) {
      const gate = evaluateChoiceAction(story, currentNode, choice.id, checksEnabled);
      if (!gate.allowed) continue;
      const state = branchMapRef.current[choice.id];
      if (!state || state.status === "error" || state.status === "idle") {
        void startPrefetch(choice.id, currentNode.id, {
          revisionOverride: activeRevisionRef.current,
        });
      }
    }
  }, [story, currentNode, modelConfig, startPrefetch]);

  const retryChoice = useCallback(
    (choiceId: string) => {
      if (!story || !currentNode || !activeRevisionRef.current) return;
      const gate = evaluateChoiceAction(
        story,
        currentNode,
        choiceId,
        modelConfig?.enableSkillChecks ?? true
      );
      if (!gate.allowed) return;
      void startPrefetch(choiceId, currentNode.id, {
        revisionOverride: activeRevisionRef.current,
      });
    },
    [story, currentNode, modelConfig, startPrefetch]
  );

  const regenerateBranches = useCallback(
    (configOverride?: ModelConfig) => {
      if (!story || !currentNode) return;
      queueCancelledRef.current = true;
      abortAllExcept();
      setPendingChoiceId(null);
      committingRef.current = false;

      const effectiveConfig = configOverride ?? modelConfig;
      const checksEnabled = effectiveConfig?.enableSkillChecks ?? true;
      const targetRevision = configOverride
        ? computeDraftRevisionKey(story, currentNode, configOverride)
        : activeRevisionRef.current;
      if (!targetRevision) return;

      const nextState: Record<string, BranchState> = {};
      const toFetch: string[] = [];

      for (const choice of currentNode.choices) {
        const existing = findCommittedChild(story, currentNode.id, choice.id);
        if (existing) {
          nextState[choice.id] = {
            status: "ready",
            nodeId: existing.id,
            checkResult: existing.checkResult,
            durationMs: 0,
            cached: true,
          };
        } else {
          const gate = evaluateChoiceAction(story, currentNode, choice.id, checksEnabled);
          if (!gate.allowed) {
            nextState[choice.id] = {
              status: "idle",
              parentStateRevision: targetRevision,
            };
            continue;
          }
          revisionCacheRef.current.delete(
            makeRevisionCacheKey(currentNode.id, choice.id, targetRevision)
          );
          nextState[choice.id] = {
            status: "generating",
            parentStateRevision: targetRevision,
          };
          toFetch.push(choice.id);
        }
      }
      setBranchMap(nextState);

      for (const choiceId of toFetch) {
        void startPrefetch(choiceId, currentNode.id, {
          force: true,
          configOverride,
          revisionOverride: targetRevision,
        });
      }
    },
    [story, currentNode, modelConfig, abortAllExcept, startPrefetch]
  );

  return {
    branchMap,
    pendingChoiceId,
    abortedCount,
    activeRevision,
    selectChoice,
    retryFailed,
    retryChoice,
    regenerateBranches,
  };
}
