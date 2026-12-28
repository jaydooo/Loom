"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, Loader2 } from "lucide-react";
import { buildProviderKeyHeaders } from "@/lib/client-keys";
import { useLookaheadEngine } from "@/hooks/useLookaheadEngine";
import { normalizeStats } from "@/lib/game/checks";
import { DEFAULT_MODEL_CONFIG } from "@/lib/game/model-catalog";
import { getLineageNodes } from "@/lib/game/state-engine";
import { ATTRIBUTE_META } from "@/lib/game/theme-styles";
import type {
  CharacterProfile,
  EquippedLoadout,
  Expression,
  GameState,
  LocationProfile,
  ModelConfig,
  ProtagonistProfile,
  ServerStatus,
  Story,
  StoryNode,
} from "@/lib/game/types";
import { CharacterSheetModal } from "./CharacterSheetModal";
import {
  buildOrderedBeats,
  DialogueTranscript,
} from "./DialogueTranscript";
import { ModelSettingsModal } from "./ModelSettingsModal";
import { StoryTreeModal } from "./StoryTreeModal";

interface StoryPlayerProps {
  storyId: string;
}

function normalizeConfig(raw?: Partial<ModelConfig>): ModelConfig {
  return { ...DEFAULT_MODEL_CONFIG, ...(raw ?? {}) };
}

export function StoryPlayer({ storyId }: StoryPlayerProps) {
  const [story, setStory] = useState<Story | null>(null);
  const [serverStatus, setServerStatus] = useState<ServerStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<"synced" | "syncing" | "error">(
    "synced"
  );
  const [activeDialogueIndex, setActiveDialogueIndex] = useState(0);
  const [revealCount, setRevealCount] = useState(2);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [treeOpen, setTreeOpen] = useState(false);
  const [stateOpen, setStateOpen] = useState(false);
  const [repaintingProtagonist, setRepaintingProtagonist] = useState(false);
  const [generatingArt, setGeneratingArt] = useState<string | null>(null);
  const [pendingRollTransition, setPendingRollTransition] = useState<{
    nextNode: StoryNode;
    newCharacters?: Record<string, CharacterProfile>;
    newLocations?: Record<string, LocationProfile>;
  } | null>(null);

  const sceneHeadingRef = useRef<HTMLHeadingElement>(null);
  const artRequestedRef = useRef<Set<string>>(new Set());
  const latestConfigRef = useRef<ModelConfig | null>(null);
  const equipmentDirtyRef = useRef(false);
  const regenerateBranchesRef = useRef<
    ((configOverride?: ModelConfig) => void) | null
  >(null);

  latestConfigRef.current = story?.modelConfig ?? null;

  const loadStory = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [statusRes, storyRes] = await Promise.all([
        fetch("/api/status"),
        fetch(`/api/stories/${storyId}`),
      ]);
      if (statusRes.ok) {
        setServerStatus((await statusRes.json()) as ServerStatus);
      }
      if (!storyRes.ok) {
        const body = (await storyRes.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          body.error || `Could not load story (${storyRes.status})`
        );
      }
      const data = (await storyRes.json()) as { story: Story };
      setStory({
        ...data.story,
        modelConfig: normalizeConfig(data.story.modelConfig),
      });
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Failed to load story."
      );
    } finally {
      setLoading(false);
    }
  }, [storyId]);

  useEffect(() => {
    void loadStory();
  }, [loadStory]);

  const currentNode: StoryNode | null = story
    ? (story.nodes[story.currentNodeId] ?? story.nodes[story.rootNodeId] ?? null)
    : null;

  const lineageNodes = useMemo(
    () => (story && currentNode ? getLineageNodes(story, currentNode.id) : []),
    [story, currentNode]
  );

  const beats = useMemo(
    () =>
      currentNode && story
        ? buildOrderedBeats(currentNode, story.modelConfig.enableInnerVoices)
        : [],
    [currentNode, story]
  );

  // Reset reveal progression when entering a new node.
  useEffect(() => {
    setRevealCount(2);
    setActiveDialogueIndex(0);
  }, [currentNode?.id]);

  // Automatically point the hanging oil portrait at the speaker of the newest revealed beat.
  useEffect(() => {
    if (!story || !currentNode || beats.length === 0) return;
    const cap = story.modelConfig.stepReveal
      ? Math.min(Math.max(revealCount, 2), beats.length)
      : beats.length;
    for (let i = cap - 1; i >= 0; i--) {
      const b = beats[i];
      if (b.kind === "dialogue") {
        setActiveDialogueIndex(b.dialogueIndex);
        break;
      }
    }
  }, [revealCount, beats, story, currentNode]);

  const ensureAsset = useCallback(
    async (
      targetStory: Story,
      kind: "location" | "portrait",
      targetId: string,
      expression?: Expression
    ) => {
      const key = `${targetStory.id}:${kind}:${targetId}:${expression ?? ""}:${targetStory.modelConfig.imageProvider}:${targetStory.modelConfig.presentationMode}`;
      if (artRequestedRef.current.has(key)) return;
      artRequestedRef.current.add(key);

      setGeneratingArt(kind === "location" ? "scene" : "portrait");
      try {
        const response = await fetch(
          `/api/stories/${targetStory.id}/generate-asset`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...buildProviderKeyHeaders(
                undefined,
                targetStory.modelConfig.imageProvider
              ),
            },
            body: JSON.stringify({
              kind,
              targetId,
              expression,
              modelConfig: targetStory.modelConfig,
            }),
          }
        );

        if (!response.ok) return;
        const payload = (await response.json()) as { url?: string };
        if (!payload.url) return;

        setStory((prev) => {
          if (!prev) return prev;
          if (kind === "location") {
            const loc = prev.locations[targetId];
            if (!loc) return prev;
            return {
              ...prev,
              locations: {
                ...prev.locations,
                [targetId]: { ...loc, imageUrl: payload.url },
              },
            };
          }
          const char = prev.characters[targetId];
          if (!char || !expression) return prev;
          return {
            ...prev,
            characters: {
              ...prev.characters,
              [targetId]: {
                ...char,
                portraits: { ...char.portraits, [expression]: payload.url },
              },
            },
          };
        });
      } finally {
        setGeneratingArt(null);
      }
    },
    []
  );

  // Generate-on-commit ONLY for actually committed missing scene/portrait art.
  useEffect(() => {
    if (!story || !currentNode) return;
    const location = story.locations[currentNode.locationId];
    if (location && !location.imageUrl) {
      void ensureAsset(story, "location", location.id);
    }

    const line =
      currentNode.dialogue[activeDialogueIndex] ?? currentNode.dialogue[0];
    if (line) {
      const char = story.characters[line.speakerId];
      if (char && !char.portraits[line.expression]) {
        void ensureAsset(story, "portrait", char.id, line.expression);
      }
    }
  }, [story, currentNode, activeDialogueIndex, ensureAsset]);

  const applyTransition = useCallback((updateFn: () => void) => {
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => { finished: Promise<void> };
    };
    if (!doc.startViewTransition) {
      updateFn();
      sceneHeadingRef.current?.focus();
      return;
    }
    const transition = doc.startViewTransition(() => {
      updateFn();
    });
    transition.finished.finally(() => {
      sceneHeadingRef.current?.focus();
    });
  }, []);

  const persistCursor = useCallback(
    async (targetStoryId: string, nodeId: string) => {
      setSyncState("syncing");
      try {
        const res = await fetch(`/api/stories/${targetStoryId}/commit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nodeId }),
        });
        if (!res.ok) throw new Error("Sync failed");
        const data = (await res.json()) as {
          visitedNodeIds: string[];
          updatedAt: string;
        };
        setStory((prev) =>
          prev
            ? {
                ...prev,
                visitedNodeIds: data.visitedNodeIds,
                updatedAt: data.updatedAt,
              }
            : prev
        );
        setSyncState("synced");
      } catch {
        setSyncState("error");
      }
    },
    []
  );

  const commitAdvance = useCallback(
    (
      nextNode: StoryNode,
      newCharacters?: Record<string, CharacterProfile>,
      newLocations?: Record<string, LocationProfile>
    ) => {
      applyTransition(() => {
        setActiveDialogueIndex(0);
        setRevealCount(2);
        setStory((prev) => {
          if (!prev) return prev;
          const visited = prev.visitedNodeIds.includes(nextNode.id)
            ? prev.visitedNodeIds
            : [...prev.visitedNodeIds, nextNode.id];
          return {
            ...prev,
            currentNodeId: nextNode.id,
            visitedNodeIds: visited,
            characters: newCharacters
              ? { ...newCharacters, ...prev.characters }
              : prev.characters,
            locations: newLocations
              ? { ...newLocations, ...prev.locations }
              : prev.locations,
            nodes: {
              ...prev.nodes,
              [nextNode.id]: nextNode,
            },
          };
        });
      });

      void persistCursor(storyId, nextNode.id);
    },
    [applyTransition, persistCursor, storyId]
  );

  const handleAdvance = useCallback(
    (
      nextNode: StoryNode,
      newCharacters?: Record<string, CharacterProfile>,
      newLocations?: Record<string, LocationProfile>
    ) => {
      const checksOn = latestConfigRef.current?.enableSkillChecks ?? true;
      if (checksOn && nextNode.checkResult) {
        setPendingRollTransition({ nextNode, newCharacters, newLocations });
        return;
      }
      commitAdvance(nextNode, newCharacters, newLocations);
    },
    [commitAdvance]
  );

  const handleFinishRoll = useCallback(() => {
    const pending = pendingRollTransition;
    setPendingRollTransition(null);
    if (!pending) return;
    commitAdvance(pending.nextNode, pending.newCharacters, pending.newLocations);
  }, [pendingRollTransition, commitAdvance]);

  const handleSaveModelConfig = useCallback(
    async (nextConfig: ModelConfig) => {
      if (!story) return;
      const normalized = normalizeConfig(nextConfig);
      const shouldRegenerate =
        normalized.textProvider !== story.modelConfig.textProvider ||
        normalized.textModel !== story.modelConfig.textModel ||
        normalized.enableSkillChecks !== story.modelConfig.enableSkillChecks;

      setStory((prev) =>
        prev ? { ...prev, modelConfig: normalized } : prev
      );
      latestConfigRef.current = normalized;
      setSyncState("syncing");
      try {
        const res = await fetch(`/api/stories/${story.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ modelConfig: normalized }),
        });
        if (!res.ok) throw new Error("Failed to sync config");
        setSyncState("synced");
        if (shouldRegenerate) {
          regenerateBranchesRef.current?.(normalized);
        }
      } catch {
        setSyncState("error");
      }
    },
    [story]
  );

  const handleUpdateCharacter = useCallback(
    async (patch: {
      protagonist?: Pick<ProtagonistProfile, "name" | "archetype" | "appearance">;
      equipped?: Partial<EquippedLoadout>;
    }) => {
      if (!story || !currentNode) return;
      setSyncState("syncing");
      const res = await fetch(`/api/stories/${story.id}/character`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nodeId: currentNode.id,
          ...patch,
        }),
      });
      if (!res.ok) {
        setSyncState("error");
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || "Could not save character sheet.");
      }
      const data = (await res.json()) as {
        protagonist: ProtagonistProfile;
        stateSnapshot: GameState;
        updatedAt: string;
      };
      setStory((prev) => {
        if (!prev) return prev;
        const target = prev.nodes[currentNode.id];
        return {
          ...prev,
          protagonist: data.protagonist,
          updatedAt: data.updatedAt,
          nodes: target
            ? {
                ...prev.nodes,
                [currentNode.id]: {
                  ...target,
                  stateSnapshot: data.stateSnapshot,
                },
              }
            : prev.nodes,
        };
      });
      if (patch.equipped) {
        equipmentDirtyRef.current = true;
      }
      setSyncState("synced");
    },
    [story, currentNode]
  );

  const handleRepaintProtagonist = useCallback(async () => {
    if (!story || !currentNode) return;
    setRepaintingProtagonist(true);
    try {
      const res = await fetch(`/api/stories/${story.id}/generate-asset`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildProviderKeyHeaders(undefined, story.modelConfig.imageProvider),
        },
        body: JSON.stringify({
          kind: "protagonist",
          targetId: "protagonist",
          nodeId: currentNode.id,
          modelConfig: story.modelConfig,
          force: true,
        }),
      });
      if (!res.ok) return;
      const payload = (await res.json()) as {
        url?: string;
        signature?: string;
      };
      if (!payload.url) return;
      setStory((prev) => {
        if (!prev) return prev;
        const base = prev.protagonist ?? {
          name: "Investigator",
          archetype: "Investigator",
          appearance: "",
          visualPrompt: "",
        };
        const sig = payload.signature ?? base.bodyPortraitSignature ?? "default";
        return {
          ...prev,
          protagonist: {
            ...base,
            bodyPortraitUrl: payload.url,
            bodyPortraitSignature: sig,
            portraitsBySignature: {
              ...(base.portraitsBySignature ?? {}),
              [sig]: payload.url!,
            },
          },
        };
      });
    } finally {
      setRepaintingProtagonist(false);
    }
  }, [story, currentNode]);

  const handleCloseCharacterSheet = useCallback(() => {
    setStateOpen(false);
    if (
      equipmentDirtyRef.current &&
      (latestConfigRef.current?.enableSkillChecks ?? true)
    ) {
      equipmentDirtyRef.current = false;
      regenerateBranchesRef.current?.();
    } else {
      equipmentDirtyRef.current = false;
    }
  }, []);

  const {
    branchMap,
    pendingChoiceId,
    selectChoice,
    retryFailed,
    retryChoice,
    regenerateBranches,
  } = useLookaheadEngine({
    story,
    currentNode,
    modelConfig: story?.modelConfig ?? null,
    onAdvance: handleAdvance,
  });

  regenerateBranchesRef.current = regenerateBranches;

  const hasHiddenBeats =
    Boolean(story?.modelConfig.stepReveal) && revealCount < beats.length;

  const advanceBeat = useCallback(() => {
    setRevealCount((prev) => Math.min(prev + 1, beats.length));
  }, [beats.length]);

  const skipToChoices = useCallback(() => {
    setRevealCount(beats.length);
  }, [beats.length]);

  // Keyboard: Space/Enter advances CONTINUE ▶; keys 1–9 pick choices once revealed.
  useEffect(() => {
    if (!currentNode || settingsOpen || treeOpen || stateOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.tagName === "BUTTON")
      ) {
        return;
      }
      if (hasHiddenBeats && (event.key === " " || event.key === "Enter")) {
        event.preventDefault();
        advanceBeat();
        return;
      }
      if (!hasHiddenBeats) {
        const num = Number(event.key);
        if (num >= 1 && num <= currentNode.choices.length) {
          event.preventDefault();
          void selectChoice(currentNode.choices[num - 1].id);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    currentNode,
    settingsOpen,
    treeOpen,
    stateOpen,
    hasHiddenBeats,
    advanceBeat,
    selectChoice,
  ]);

  if (loading) {
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-[#0d0c0b] text-[#9c9486]">
        <div className="flex items-center gap-2.5 font-sans text-xs uppercase tracking-[0.2em]">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#c95d43]" />
          Loading chronicle
        </div>
      </main>
    );
  }

  if (loadError || !story || !currentNode) {
    return (
      <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-[#0d0c0b] px-6 text-center">
        <AlertCircle className="h-7 w-7 text-[#d05147]" />
        <h1 className="font-serif text-xl text-[#ebe4d6]">
          {loadError || "Story unavailable"}
        </h1>
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 bg-[#8e3226] px-4 py-2 font-sans text-xs font-bold uppercase tracking-[0.14em] text-[#f5f0e5]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Archive
        </Link>
      </main>
    );
  }

  const config = story.modelConfig;
  const location = story.locations[currentNode.locationId];
  const dialogueLine =
    currentNode.dialogue[activeDialogueIndex] ?? currentNode.dialogue[0];
  const activeSpeaker = dialogueLine
    ? story.characters[dialogueLine.speakerId]
    : undefined;
  const activePortraitUrl =
    activeSpeaker && dialogueLine
      ? (activeSpeaker.portraits[dialogueLine.expression] ??
        activeSpeaker.portraits.neutral ??
        Object.values(activeSpeaker.portraits)[0])
      : undefined;

  const stats = normalizeStats(currentNode.stateSnapshot.stats);
  const statBars = [
    { key: "insight" as const, value: stats.insight },
    { key: "psyche" as const, value: stats.psyche },
    { key: "resolve" as const, value: stats.resolve },
    { key: "clout" as const, value: stats.clout },
  ];

  const syncDotClass =
    syncState === "syncing"
      ? "bg-[#d9a952]"
      : syncState === "error"
        ? "bg-[#d05147]"
        : serverStatus?.backend === "supabase"
          ? "bg-[#7f9468]"
          : "bg-[#6e685f]";

  return (
    <div className="scene-stage relative flex h-[100dvh] flex-col overflow-hidden bg-[#0d0c0b] text-[#dcd5c7] md:flex-row">
      {/* FULL-BLEED OIL-PAINTED SCENE WORLD */}
      <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
        {location?.imageUrl ? (
          <img
            src={location.imageUrl}
            alt={location.name}
            fetchPriority="high"
            className="h-full w-full object-cover object-center transition-opacity duration-700"
          />
        ) : (
          <div className="h-full w-full bg-[#121110]" />
        )}
        {/* Subtle painterly edge vignette — keeps the artwork vivid and title legible */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 32% 45%, rgba(13,12,11,0.02) 30%, rgba(13,12,11,0.58) 100%), linear-gradient(155deg, rgba(13,12,11,0.68) 0%, rgba(13,12,11,0.18) 28%, rgba(13,12,11,0) 52%)",
          }}
        />
        <div className="loom-grain absolute inset-0" />
      </div>

      {/* LEFT / TOP OPEN ART STAGE (z-30 on mobile so hanging portrait stays above dialogue column) */}
      <div className="relative z-30 flex h-[33dvh] min-h-[210px] max-h-[290px] shrink-0 flex-col justify-between p-3 sm:p-4 md:z-10 md:h-full md:max-h-none md:min-h-0 md:flex-1 md:p-6">
        {/* Quiet top-left title plate (no navbar box!) */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 space-y-0.5 drop-shadow-[0_2px_10px_rgba(0,0,0,0.92)]">
            <Link
              href="/"
              className="inline-flex min-h-[40px] items-center gap-1.5 font-sans text-[10px] font-bold uppercase tracking-[0.18em] text-[#dcd5c7]/85 transition-colors hover:text-[#f5f0e5]"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{story.title}</span>
            </Link>
            <div className="-mt-1 truncate font-sans text-[10px] uppercase tracking-[0.16em] text-[#d9a952]/95">
              {location?.name ?? currentNode.locationId}
              {generatingArt ? ` · painting ${generatingArt}` : ""}
            </div>
          </div>

          {/* Mobile comfortable touch utility controls */}
          <div className="flex shrink-0 items-center border border-[#2e2a25] bg-[#121110]/90 font-sans text-[10px] font-bold uppercase tracking-[0.12em] text-[#dcd5c7] md:hidden">
            <button
              type="button"
              onClick={() => setStateOpen(true)}
              className="min-h-[42px] px-2.5 transition-colors hover:bg-[#1e1b18]"
            >
              Sheet
            </button>
            <span className="h-4 w-px bg-[#2e2a25]" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setTreeOpen(true)}
              className="min-h-[42px] px-2.5 transition-colors hover:bg-[#1e1b18]"
            >
              Log
            </button>
            <span className="h-4 w-px bg-[#2e2a25]" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="min-h-[42px] px-2.5 transition-colors hover:bg-[#1e1b18]"
            >
              Sys
            </button>
          </div>
        </div>

        {/* Desktop bottom-left matte attribute ledger & utility controls */}
        <div className="hidden items-end justify-between gap-4 md:flex">
          <div className="flex flex-wrap items-center gap-3 border border-[#2e2a25] bg-[#121110]/90 px-3 py-2 backdrop-blur-[2px] lg:flex-nowrap lg:whitespace-nowrap">
            {config.enableSkillChecks ? (
              <>
                <button
                  type="button"
                  onClick={() => setStateOpen(true)}
                  aria-label="Open character sheet"
                  className="flex items-center gap-2.5 text-left transition-opacity hover:opacity-85"
                >
                  {statBars.map((s) => {
                    const meta = ATTRIBUTE_META[s.key];
                    return (
                      <div key={s.key} className="w-[38px] space-y-1 lg:w-[44px]">
                        <div className="flex items-baseline justify-between font-sans text-[9.5px] font-bold tracking-[0.1em]">
                          <span className={meta.text}>
                            {meta.label.slice(0, 3)}
                          </span>
                          <span className="tabular-nums text-[#dcd5c7]">
                            {s.value}
                          </span>
                        </div>
                        <div className="h-[3px] w-full bg-[#2a2622]">
                          <div
                            className={`h-full ${meta.bar}`}
                            style={{ width: `${s.value * 10}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </button>
                <div className="h-5 w-px bg-[#2e2a25]" />
              </>
            ) : null}

            <nav
              aria-label="Story tools"
              className="flex items-center gap-2.5 font-sans text-[10px] font-bold uppercase tracking-[0.15em] text-[#a99e90]"
            >
              <button
                type="button"
                onClick={() => setStateOpen(true)}
                className="transition-colors hover:text-[#f5f0e5]"
              >
                Character
              </button>
              <button
                type="button"
                onClick={() => setTreeOpen(true)}
                className="transition-colors hover:text-[#f5f0e5]"
              >
                Chronicle
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="transition-colors hover:text-[#f5f0e5]"
              >
                Settings
              </button>
              <span
                title={
                  serverStatus?.backend === "supabase"
                    ? "Cloud synced (Supabase)"
                    : "Local server synced"
                }
                className={`inline-block h-1.5 w-1.5 rounded-full ${syncDotClass}`}
              />
            </nav>
          </div>
        </div>

        {/* Hanging Oil-Painted Portrait — mobile seam cluster with unclipped nameplate */}
        {activeSpeaker ? (
          <div className="pointer-events-none absolute -bottom-7 left-3.5 right-3.5 z-30 flex items-end gap-2.5 md:hidden">
            <div className="loom-oil-frame pointer-events-auto w-[76px] shrink-0 overflow-hidden">
              <div className="aspect-[3/4] w-full overflow-hidden bg-[#141210]">
                {activePortraitUrl ? (
                  <img
                    src={activePortraitUrl}
                    alt={activeSpeaker.name}
                    className="h-full w-full object-cover object-top"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center font-serif text-2xl text-[#8c8579]">
                    {activeSpeaker.name.slice(0, 1)}
                  </div>
                )}
              </div>
            </div>
            <div className="mb-1 min-w-0 border border-[#2e2a25] bg-[#121110]/95 px-2.5 py-1.5 shadow-[0_8px_20px_rgba(0,0,0,0.75)]">
              <div
                className="font-sans text-[11px] font-extrabold uppercase tracking-[0.1em] leading-tight"
                style={{ color: activeSpeaker.accentColor }}
              >
                {activeSpeaker.name}
              </div>
              <div className="truncate font-sans text-[9.5px] uppercase tracking-[0.08em] text-[#a99e90]">
                {activeSpeaker.role}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* RIGHT-HAND FELD DIALOGUE COLUMN (with hanging portrait flanking its left edge!) */}
      <div className="relative z-20 flex min-h-0 flex-1 flex-col md:my-3 md:mr-3 md:w-[46%] md:min-w-[360px] md:max-w-[500px] md:flex-none lg:my-5 lg:mr-6">
        {/* Hanging Oil-Painted Portrait — desktop iconic flank next to the dialogue tape */}
        {activeSpeaker ? (
          <figure className="loom-oil-frame pointer-events-auto absolute -left-[144px] top-6 z-30 hidden w-[134px] md:block lg:-left-[182px] lg:top-8 lg:w-[168px]">
            <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#141210]">
              {activePortraitUrl ? (
                <img
                  src={activePortraitUrl}
                  alt={activeSpeaker.name}
                  className="h-full w-full object-cover object-top transition-opacity duration-300"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center font-serif text-3xl text-[#8c8579]">
                  {activeSpeaker.name.slice(0, 1)}
                </div>
              )}
            </div>
            <figcaption className="border-t border-[#2a2622] bg-[#121110] px-2 py-1.5">
              <div
                className="truncate font-sans text-[10px] font-extrabold uppercase tracking-[0.1em]"
                style={{ color: activeSpeaker.accentColor }}
              >
                {activeSpeaker.name}
              </div>
              <div className="truncate font-sans text-[9px] uppercase tracking-[0.08em] text-[#8c8579]">
                {activeSpeaker.role}
              </div>
            </figcaption>
          </figure>
        ) : null}

        <aside
          aria-label="Dialogue feed"
          className="loom-feld-column loom-scroll flex min-h-0 flex-1 flex-col overflow-y-auto pt-8 pb-[env(safe-area-inset-bottom)] md:pt-0 md:pb-0"
        >
          <DialogueTranscript
            story={story}
            lineageNodes={lineageNodes}
            currentNode={currentNode}
            activeDialogueIndex={activeDialogueIndex}
            onSelectDialogueIndex={setActiveDialogueIndex}
            branchMap={branchMap}
            pendingChoiceId={pendingChoiceId}
            onSelectChoice={(id) => void selectChoice(id)}
            onRetryChoice={retryChoice}
            enableInnerVoices={config.enableInnerVoices}
            enableSkillChecks={config.enableSkillChecks}
            stepReveal={config.stepReveal}
            showLookaheadPips={config.showLookaheadPips}
            revealCount={revealCount}
            rollingCheck={pendingRollTransition?.nextNode.checkResult ?? null}
            onFinishRoll={handleFinishRoll}
            onAdvanceBeat={advanceBeat}
            onSkipToChoices={skipToChoices}
            sceneHeadingRef={sceneHeadingRef}
          />
        </aside>
      </div>

      <ModelSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        modelConfig={config}
        serverStatus={serverStatus}
        onSaveConfig={handleSaveModelConfig}
        onRetryFailed={retryFailed}
        onRegenerateBranches={() => regenerateBranches()}
      />

      <StoryTreeModal
        open={treeOpen}
        onClose={() => setTreeOpen(false)}
        story={story}
        onJumpToNode={commitAdvance}
      />

      <CharacterSheetModal
        open={stateOpen}
        onClose={handleCloseCharacterSheet}
        story={story}
        currentNode={currentNode}
        onUpdateCharacter={handleUpdateCharacter}
        onRepaintProtagonist={handleRepaintProtagonist}
        repainting={repaintingProtagonist}
      />
    </div>
  );
}
