"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Loader2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { buildProviderKeyHeaders, loadStoredApiKeys } from "@/lib/client-keys";
import { useLookaheadEngine } from "@/hooks/useLookaheadEngine";
import { useVoiceNarrator } from "@/hooks/useVoiceNarrator";
import { normalizeStats, resolveChoiceHotkey } from "@/lib/game/checks";
import {
  DEFAULT_MODEL_CONFIG,
  getVoiceProviderMeta,
} from "@/lib/game/model-catalog";
import {
  computeLoadoutSignature,
  getGearStatBonuses,
  pickDemoProtagonistPortrait,
  resolveCharacterLoadout,
  resolveProtagonist,
} from "@/lib/game/protagonist";
import { getLineageNodes } from "@/lib/game/state-engine";
import {
  getVoiceMeta,
  pickDemoVoicePortrait,
  resolveStoryVoices,
} from "@/lib/game/voices";
import {
  computeVisualPromptHash,
  computeVoicePromptHash,
} from "@/lib/game/world-lineage";
import type {
  ActiveWorldView,
  CharacterProfile,
  CommitMode,
  EquippedLoadout,
  Expression,
  GameState,
  ModelConfig,
  ProtagonistProfile,
  ServerStatus,
  Story,
  StoryNode,
  StoryVoice,
  VoiceProviderId,
} from "@/lib/game/types";
import { CharacterSheetModal } from "./CharacterSheetModal";
import {
  buildOrderedBeats,
  DialogueTranscript,
} from "./DialogueTranscript";
import {
  ModelSettingsModal,
  type SettingsCategory,
} from "./ModelSettingsModal";
import { StoryTreeModal } from "./StoryTreeModal";

interface StoryPlayerProps {
  storyId: string;
}

function normalizeConfig(raw?: Partial<ModelConfig>): ModelConfig {
  return { ...DEFAULT_MODEL_CONFIG, ...(raw ?? {}) };
}

export function StoryPlayer({ storyId }: StoryPlayerProps) {
  const router = useRouter();
  const [story, setStory] = useState<Story | null>(null);
  const [serverStatus, setServerStatus] = useState<ServerStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<"synced" | "syncing" | "error">(
    "synced"
  );
  const [commitNotice, setCommitNotice] = useState<string | null>(null);
  const [activeDialogueIndex, setActiveDialogueIndex] = useState(0);
  const [activePortraitFocus, setActivePortraitFocus] = useState<
    | { kind: "npc"; dialogueIndex: number }
    | { kind: "voice"; voiceId: string }
  >({ kind: "npc", dialogueIndex: 0 });
  const [revealCount, setRevealCount] = useState(2);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialCategory, setSettingsInitialCategory] =
    useState<SettingsCategory>("pacing");
  const [treeOpen, setTreeOpen] = useState(false);
  const [stateOpen, setStateOpen] = useState(false);
  const [repaintingProtagonist, setRepaintingProtagonist] = useState(false);
  const [repaintingVoiceId, setRepaintingVoiceId] = useState<string | null>(null);
  const [generatingArt, setGeneratingArt] = useState<string | null>(null);
  const [pendingRollTransition, setPendingRollTransition] = useState<{
    node: StoryNode;
    visitedNodeIds: string[];
    updatedAt: string;
    activeWorld: ActiveWorldView;
  } | null>(null);

  const sceneHeadingRef = useRef<HTMLHeadingElement>(null);
  const artRequestedRef = useRef<Set<string>>(new Set());
  const latestConfigRef = useRef<ModelConfig | null>(null);
  const commitSeqRef = useRef(0);
  const regenerateBranchesRef = useRef<
    ((configOverride?: ModelConfig) => void) | null
  >(null);

  latestConfigRef.current = story?.modelConfig ?? null;

  const loadStory = useCallback(async (options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (!silent) {
      setLoading(true);
    }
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
      setSyncState("synced");
    } catch (err) {
      if (silent) {
        setSyncState("error");
      } else {
        setLoadError(
          err instanceof Error ? err.message : "Failed to load story."
        );
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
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

  const protagonist = useMemo(
    () => (story ? resolveProtagonist(story) : null),
    [story]
  );

  const loadout = useMemo(
    () =>
      story && currentNode
        ? resolveCharacterLoadout(story, currentNode.stateSnapshot)
        : null,
    [story, currentNode]
  );

  const storyVoices = useMemo(() => resolveStoryVoices(story), [story]);

  const gearBonuses = useMemo(
    () =>
      loadout
        ? getGearStatBonuses(
            loadout.equipped,
            loadout.itemCatalog,
            storyVoices,
            loadout.equippedItems
          )
        : {},
    [loadout, storyVoices]
  );

  const beats = useMemo(
    () =>
      currentNode && story
        ? buildOrderedBeats(currentNode, story.modelConfig.enableInnerVoices)
        : [],
    [currentNode, story]
  );

  const voiceEnabled = Boolean(
    story?.modelConfig.enableVoiceNarration &&
      story?.modelConfig.voiceProvider !== "off"
  );

  const visibleBeatCount = story
    ? story.modelConfig.stepReveal
      ? Math.min(Math.max(revealCount, 2), beats.length)
      : beats.length
    : 0;

  const narrator = useVoiceNarrator({
    storyId,
    nodeId: currentNode?.id ?? null,
    beats,
    visibleCount: visibleBeatCount,
    config: story?.modelConfig ?? null,
    characters: story?.characters ?? {},
    enabled: voiceEnabled,
  });

  // Reset reveal progression when entering a new node.
  useEffect(() => {
    setRevealCount(2);
    setActiveDialogueIndex(0);
    setActivePortraitFocus({ kind: "npc", dialogueIndex: 0 });
  }, [currentNode?.id]);

  // Automatically point the hanging oil portrait at the speaker or inner voice of the newest revealed beat.
  useEffect(() => {
    if (!story || !currentNode || beats.length === 0) return;
    const cap = story.modelConfig.stepReveal
      ? Math.min(Math.max(revealCount, 2), beats.length)
      : beats.length;
    const newest = beats[cap - 1];
    if (newest?.kind === "voice") {
      setActivePortraitFocus({ kind: "voice", voiceId: newest.voice.stat });
    }
    for (let i = cap - 1; i >= 0; i--) {
      const b = beats[i];
      if (b.kind === "dialogue") {
        setActiveDialogueIndex(b.dialogueIndex);
        if (newest?.kind !== "voice") {
          setActivePortraitFocus({ kind: "npc", dialogueIndex: b.dialogueIndex });
        }
        break;
      }
    }
  }, [revealCount, beats, story, currentNode]);

  const ensureAsset = useCallback(
    async (
      targetStory: Story,
      kind: "location" | "portrait" | "voice",
      targetId: string,
      expression?: Expression
    ) => {
      const expectedPromptHash =
        kind === "location"
          ? computeVisualPromptHash(
              targetStory.locations[targetId]?.visualPrompt
            )
          : kind === "voice"
            ? (() => {
                const voice = resolveStoryVoices(targetStory).find(
                  (v) => v.id === targetId
                );
                return voice ? computeVoicePromptHash(voice) : "";
              })()
            : computeVisualPromptHash(
                targetStory.characters[targetId]?.visualPrompt
              );

      const key = `${targetStory.id}:${kind}:${targetId}:${expression ?? ""}:${expectedPromptHash}:${targetStory.modelConfig.imageProvider}:${targetStory.modelConfig.presentationMode}`;
      if (artRequestedRef.current.has(key)) return;
      artRequestedRef.current.add(key);

      setGeneratingArt(
        kind === "location" ? "scene" : kind === "voice" ? "voice" : "portrait"
      );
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
              nodeId: targetStory.currentNodeId,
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
            if (
              !loc ||
              computeVisualPromptHash(loc.visualPrompt) !== expectedPromptHash
            ) {
              return prev;
            }
            return {
              ...prev,
              locations: {
                ...prev.locations,
                [targetId]: { ...loc, imageUrl: payload.url },
              },
            };
          }
          if (kind === "voice") {
            const voices = resolveStoryVoices(prev);
            const currentVoice = voices.find((v) => v.id === targetId);
            if (
              !currentVoice ||
              computeVoicePromptHash(currentVoice) !== expectedPromptHash
            ) {
              return prev;
            }
            return {
              ...prev,
              voices: voices.map((v) =>
                v.id === targetId ? { ...v, portraitUrl: payload.url } : v
              ),
            };
          }
          const char = prev.characters[targetId];
          if (
            !char ||
            !expression ||
            computeVisualPromptHash(char.visualPrompt) !== expectedPromptHash
          ) {
            return prev;
          }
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

  // Generate-on-commit ONLY for actually committed missing scene/portrait/voice art.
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

    if (story.modelConfig.enableInnerVoices) {
      const voices = resolveStoryVoices(story);
      for (const beat of beats.slice(0, visibleBeatCount)) {
        if (beat.kind !== "voice") continue;
        const matched = voices.find((v) => v.id === beat.voice.stat);
        if (matched && !matched.portraitUrl) {
          void ensureAsset(story, "voice", matched.id);
        }
      }
    }
  }, [story, currentNode, activeDialogueIndex, beats, visibleBeatCount, ensureAsset]);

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

  const applyCommittedState = useCallback(
    (payload: {
      node: StoryNode;
      visitedNodeIds: string[];
      updatedAt: string;
      activeWorld: ActiveWorldView;
    }) => {
      applyTransition(() => {
        setActiveDialogueIndex(0);
        setRevealCount(2);
        setActivePortraitFocus({ kind: "npc", dialogueIndex: 0 });
        setStory((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            currentNodeId: payload.node.id,
            visitedNodeIds: payload.visitedNodeIds,
            updatedAt: payload.updatedAt,
            // Replace active world cleanly with server-derived lineage view so
            // rewind or branch switching clears prior branch discoveries.
            characters: payload.activeWorld.characters,
            locations: payload.activeWorld.locations,
            voices: payload.activeWorld.voices,
            nodes: {
              ...prev.nodes,
              [payload.node.id]: payload.node,
            },
          };
        });
      });
    },
    [applyTransition]
  );

  const handleCommitTransition = useCallback(
    async ({
      nodeId,
      mode,
      expectedParentNodeId,
      expectedParentRevision,
    }: {
      nodeId: string;
      mode: CommitMode;
      expectedParentNodeId?: string;
      expectedParentRevision?: string;
    }) => {
      const seq = ++commitSeqRef.current;
      setPendingRollTransition(null);
      setSyncState("syncing");
      setCommitNotice(null);
      try {
        const res = await fetch(`/api/stories/${storyId}/commit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            nodeId,
            mode,
            ...(expectedParentNodeId ? { expectedParentNodeId } : {}),
            ...(expectedParentRevision ? { expectedParentRevision } : {}),
          }),
        });

        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          code?: string;
          wasDraft?: boolean;
          visitedNodeIds?: string[];
          updatedAt?: string;
          node?: StoryNode;
          activeWorld?: ActiveWorldView;
        };

        if (seq !== commitSeqRef.current) return;

        if (res.status === 409) {
          setSyncState("error");
          setCommitNotice(
            data.error ||
              "This story moved in another tab. Syncing to the latest scene."
          );
          await loadStory({ silent: true });
          return;
        }

        if (
          !res.ok ||
          !data.node ||
          !data.activeWorld ||
          !data.visitedNodeIds ||
          !data.updatedAt
        ) {
          setSyncState("error");
          setCommitNotice(
            data.error || "Could not commit that choice. Your scene was preserved."
          );
          return;
        }

        setSyncState("synced");
        const checksOn = latestConfigRef.current?.enableSkillChecks ?? true;
        if (
          mode === "advance" &&
          checksOn &&
          data.wasDraft &&
          data.node.checkResult
        ) {
          setPendingRollTransition({
            node: data.node,
            visitedNodeIds: data.visitedNodeIds,
            updatedAt: data.updatedAt,
            activeWorld: data.activeWorld,
          });
          return;
        }

        applyCommittedState({
          node: data.node,
          visitedNodeIds: data.visitedNodeIds,
          updatedAt: data.updatedAt,
          activeWorld: data.activeWorld,
        });
      } catch {
        if (seq !== commitSeqRef.current) return;
        setSyncState("error");
        setCommitNotice(
          "Connection error while saving your choice. Your scene was preserved."
        );
      }
    },
    [storyId, loadStory, applyCommittedState]
  );

  const handleFinishRoll = useCallback(() => {
    const pending = pendingRollTransition;
    setPendingRollTransition(null);
    if (!pending) return;
    applyCommittedState(pending);
  }, [pendingRollTransition, applyCommittedState]);

  const handleSaveModelConfig = useCallback(
    async (nextConfig: ModelConfig) => {
      if (!story) return;
      const normalized = normalizeConfig(nextConfig);
      const shouldRegenerate =
        normalized.textProvider !== story.modelConfig.textProvider ||
        normalized.textModel !== story.modelConfig.textModel ||
        normalized.enableSkillChecks !== story.modelConfig.enableSkillChecks;

      if (!shouldRegenerate) {
        setStory((prev) =>
          prev ? { ...prev, modelConfig: normalized } : prev
        );
        latestConfigRef.current = normalized;
      }
      setSyncState("syncing");
      try {
        const res = await fetch(`/api/stories/${story.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ modelConfig: normalized }),
        });
        if (!res.ok) throw new Error("Failed to sync config");
        if (shouldRegenerate) {
          setStory((prev) =>
            prev ? { ...prev, modelConfig: normalized } : prev
          );
          latestConfigRef.current = normalized;
        }
        setSyncState("synced");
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
      equippedItemIds?: Partial<EquippedLoadout>;
      voices?: StoryVoice[];
      characterVoicePatch?: {
        characterId: string;
        provider: Exclude<VoiceProviderId, "off">;
        voiceId: string;
      };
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
        voices?: StoryVoice[];
        characters?: Record<string, CharacterProfile>;
        updatedAt: string;
      };
      setStory((prev) => {
        if (!prev) return prev;
        const target = prev.nodes[currentNode.id];
        return {
          ...prev,
          protagonist: data.protagonist,
          ...(data.voices ? { voices: data.voices } : {}),
          ...(data.characters ? { characters: data.characters } : {}),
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

  const handleRepaintVoice = useCallback(
    async (voiceId: string) => {
      if (!story) return;
      const targetVoice = resolveStoryVoices(story).find(
        (v) => v.id === voiceId
      );
      const expectedPromptHash = targetVoice
        ? computeVoicePromptHash(targetVoice)
        : "";
      setRepaintingVoiceId(voiceId);
      try {
        const res = await fetch(`/api/stories/${story.id}/generate-asset`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...buildProviderKeyHeaders(undefined, story.modelConfig.imageProvider),
          },
          body: JSON.stringify({
            kind: "voice",
            targetId: voiceId,
            nodeId: story.currentNodeId,
            modelConfig: story.modelConfig,
            force: true,
          }),
        });
        if (!res.ok) return;
        const payload = (await res.json()) as { url?: string };
        if (!payload.url) return;
        setStory((prev) => {
          if (!prev) return prev;
          const voices = resolveStoryVoices(prev);
          const currentVoice = voices.find((v) => v.id === voiceId);
          if (
            !currentVoice ||
            computeVoicePromptHash(currentVoice) !== expectedPromptHash
          ) {
            return prev;
          }
          return {
            ...prev,
            voices: voices.map((v) =>
              v.id === voiceId ? { ...v, portraitUrl: payload.url } : v
            ),
          };
        });
      } finally {
        setRepaintingVoiceId(null);
      }
    },
    [story]
  );

  const handleCloseCharacterSheet = useCallback(() => {
    setStateOpen(false);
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
    pauseAutoPrefetch: stateOpen || settingsOpen,
    onCommitChoice: handleCommitTransition,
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

  // Keyboard: Space/Enter advances CONTINUE ▶; keys 1–9 pick eligible choices once revealed.
  useEffect(() => {
    if (!story || !currentNode || settingsOpen || treeOpen || stateOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
        target?.isContentEditable || target?.matches("input, textarea, select")
      ) {
        return;
      }
      // Keep native Enter/Space on buttons while allowing numbered choices.
      if (target?.closest("button") && !/^[1-9]$/.test(event.key)) return;
      if (event.repeat && /^[1-9]$/.test(event.key)) return;
      if (hasHiddenBeats && (event.key === " " || event.key === "Enter")) {
        event.preventDefault();
        advanceBeat();
        return;
      }
      const choiceId = resolveChoiceHotkey(story, currentNode, event.key, {
        enableSkillChecks: story.modelConfig.enableSkillChecks ?? true,
        hasHiddenBeats,
        modalOpen: settingsOpen || treeOpen || stateOpen,
        busy: pendingChoiceId !== null || pendingRollTransition !== null,
      });
      if (choiceId) {
        event.preventDefault();
        void selectChoice(choiceId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    story,
    currentNode,
    settingsOpen,
    treeOpen,
    stateOpen,
    hasHiddenBeats,
    pendingChoiceId,
    pendingRollTransition,
    advanceBeat,
    selectChoice,
  ]);

  const handleToggleVoiceNarration = useCallback(() => {
    if (!story) return;
    const cfg = story.modelConfig;
    if (cfg.enableVoiceNarration && cfg.voiceProvider !== "off") {
      narrator.stop();
      void handleSaveModelConfig({ ...cfg, enableVoiceNarration: false });
      return;
    }

    if (cfg.voiceProvider !== "off") {
      void handleSaveModelConfig({ ...cfg, enableVoiceNarration: true });
      return;
    }

    // Auto-select the first connected voice-capable provider if one exists.
    const localKeys = loadStoredApiKeys();
    const candidates: Array<Exclude<VoiceProviderId, "off">> = [
      "fish",
      "elevenlabs",
      "deepinfra",
      "google",
    ];
    const matched = candidates.find(
      (provider) =>
        Boolean(serverStatus?.profileKeys?.[provider]) ||
        Boolean(serverStatus?.configuredProviders?.[provider]) ||
        Boolean(localKeys[provider]?.trim())
    );
    if (matched) {
      const meta = getVoiceProviderMeta(matched);
      void handleSaveModelConfig({
        ...cfg,
        enableVoiceNarration: true,
        voiceProvider: matched,
        voiceModel: cfg.voiceModel || meta.models[0]?.id || "",
        narratorVoiceId: cfg.narratorVoiceId || meta.voices[0]?.id || "",
      });
      return;
    }

    setSettingsInitialCategory("voice");
    setSettingsOpen(true);
  }, [story, serverStatus, narrator, handleSaveModelConfig]);

  if (loading) {
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-[#0d0c0b] text-[#9c9486]">
        <div className="flex items-center gap-2.5 font-display text-xs uppercase tracking-[0.24em]">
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
        <h1 className="font-display text-2xl uppercase tracking-[0.06em] text-[#ebe4d6]">
          {loadError || "Story unavailable"}
        </h1>
        <Link
          href="/"
          className="loom-cut-corner inline-flex items-center gap-1.5 bg-[#8e3226] px-5 py-2.5 font-display text-xs font-semibold uppercase tracking-[0.18em] text-[#f5f0e5] hover:bg-[#a63a2c]"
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

  const focusedVoiceMeta =
    activePortraitFocus.kind === "voice"
      ? getVoiceMeta(storyVoices, activePortraitFocus.voiceId)
      : null;
  const focusedVoiceArtUrl = focusedVoiceMeta
    ? focusedVoiceMeta.portraitUrl ||
      (config.imageProvider === "mock"
        ? pickDemoVoicePortrait({
            id: focusedVoiceMeta.id,
            name: focusedVoiceMeta.name,
            persona: focusedVoiceMeta.persona,
            color: focusedVoiceMeta.hex,
          })
        : undefined)
    : undefined;

  const hangingCard =
    focusedVoiceMeta && focusedVoiceArtUrl
      ? {
          name: focusedVoiceMeta.name,
          subtitle: "Inner Voice",
          accentColor: focusedVoiceMeta.hex,
          imageUrl: focusedVoiceArtUrl,
        }
      : activeSpeaker
        ? {
            name: activeSpeaker.name,
            subtitle: activeSpeaker.role,
            accentColor: activeSpeaker.accentColor,
            imageUrl: activePortraitUrl,
          }
        : null;

  const protagonistThumbUrl = (() => {
    if (!protagonist || !loadout) return undefined;
    if (config.imageProvider === "mock") {
      return pickDemoProtagonistPortrait(story.title, loadout.equipped);
    }
    const sig = computeLoadoutSignature(
      protagonist,
      loadout.equipped,
      loadout.conditionNote,
      loadout.equippedItems
    );
    return (
      protagonist.portraitsBySignature?.[sig] ?? protagonist.bodyPortraitUrl
    );
  })();
  const protagonistShortName = protagonist
    ? (protagonist.name.split(/\s+/).slice(-1)[0] ?? protagonist.name)
    : "Self";

  const turnLabel = String(currentNode.stateSnapshot.turn).padStart(2, "0");
  const stats = normalizeStats(currentNode.stateSnapshot.stats, storyVoices);
  const statBars = storyVoices.map((voice) => ({
    voice,
    meta: getVoiceMeta(storyVoices, voice.id),
    value: stats[voice.id] ?? voice.startingLevel ?? 5,
    bonus: gearBonuses[voice.id] ?? 0,
  }));

  const syncDotClass =
    syncState === "syncing"
      ? "bg-[#d9a952]"
      : syncState === "error"
        ? "bg-[#d05147]"
        : serverStatus?.backend === "supabase"
          ? "bg-[#7f9468]"
          : "bg-[#8c8579]";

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
        {/* Painterly edge vignette — preserves vivid artwork and legible newsprint titles */}
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 34% 44%, rgba(13,12,11,0.02) 26%, rgba(13,12,11,0.62) 100%), linear-gradient(155deg, rgba(13,12,11,0.72) 0%, rgba(13,12,11,0.16) 30%, rgba(13,12,11,0) 56%)",
          }}
        />
        <div className="loom-grain absolute inset-0" />
      </div>

      {/* LEFT / TOP OPEN ART STAGE (z-30 on mobile so hanging portrait stays above dialogue monolith) */}
      <div className="relative z-30 flex h-[33dvh] min-h-[210px] max-h-[290px] shrink-0 flex-col justify-between p-3 sm:p-4 md:z-10 md:h-full md:max-h-none md:min-h-0 md:flex-1 md:p-5 lg:p-6">
        {/* Top-left atmospheric brass / newsprint place plate */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1 space-y-1 drop-shadow-[0_2px_12px_rgba(0,0,0,0.94)]">
            <Link
              href="/"
              className="inline-flex min-h-[38px] max-w-full items-center gap-1.5 font-display text-sm font-medium uppercase tracking-[0.12em] text-[#ebe3d4]/95 transition-colors hover:text-[#f8f3e8]"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0 text-[#c95d43]" />
              <span className="truncate">{story.title}</span>
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <span className="loom-cut-corner-sm inline-flex items-center border border-[#d9a952]/55 bg-[#16130f]/90 px-1.5 py-0.5 font-mono text-[0.68rem] font-medium uppercase tracking-[0.14em] text-[#e8be6c]">
                TURN {turnLabel}
              </span>
              <span className="max-w-full truncate font-display text-[0.72rem] uppercase tracking-[0.16em] text-[#dfd6c5]/90">
                {location?.name ?? currentNode.locationId}
                {generatingArt ? ` · painting ${generatingArt}` : ""}
              </span>
            </div>
          </div>

          {/* Mobile stamped enamel utility plates */}
          <div className="flex shrink-0 items-center border border-[#3a332b] bg-[#14120f]/92 font-display text-[0.72rem] font-semibold uppercase tracking-[0.12em] text-[#ebe3d4] shadow-[0_8px_22px_rgba(0,0,0,0.65)] md:hidden">
            <button
              type="button"
              onClick={() => setStateOpen(true)}
              className="min-h-[42px] px-2 transition-colors hover:bg-[#221d18]"
            >
              Sheet
            </button>
            <span className="h-4 w-px bg-[#3a332b]" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setTreeOpen(true)}
              className="min-h-[42px] px-2 transition-colors hover:bg-[#221d18]"
            >
              Log
            </button>
            <span className="h-4 w-px bg-[#3a332b]" aria-hidden="true" />
            <button
              type="button"
              onClick={handleToggleVoiceNarration}
              aria-label={
                voiceEnabled ? "Mute voice narration" : "Enable voice narration"
              }
              title={voiceEnabled ? "Voice On" : "Voice Off"}
              className={`inline-flex min-h-[42px] items-center justify-center px-2 transition-colors hover:bg-[#221d18] ${
                voiceEnabled ? "text-[#e9c476]" : "text-[#b5aa98]"
              }`}
            >
              {voiceEnabled ? (
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
            <span className="h-4 w-px bg-[#3a332b]" aria-hidden="true" />
            <button
              type="button"
              onClick={() => {
                setSettingsInitialCategory("pacing");
                setSettingsOpen(true);
              }}
              className="min-h-[42px] px-2 transition-colors hover:bg-[#221d18]"
            >
              Menu
            </button>
          </div>
        </div>

        {/* Desktop bottom-left ICONIC DISCO ELYSIUM PROTAGONIST PORTRAIT DOCK */}
        <div className="hidden items-end gap-3 md:flex">
          {/* Clickable Protagonist Oil Portrait Card (updates live with coat/gear!) */}
          <button
            type="button"
            onClick={() => setStateOpen(true)}
            aria-label={`Open character sheet for ${protagonist?.name ?? "protagonist"}`}
            className="loom-frame-canvas group w-[72px] shrink-0 overflow-visible bg-[#141210] text-left transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-[#d9a952] lg:w-[88px]"
          >
            <div className="aspect-[3/4] w-full overflow-hidden bg-[#121110]">
              {protagonistThumbUrl ? (
                <img
                  src={protagonistThumbUrl}
                  alt={protagonist?.name ?? "Protagonist"}
                  className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.04]"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center font-display text-xl text-[#8c8579]">
                  {protagonistShortName.slice(0, 1)}
                </div>
              )}
            </div>
            <div className="border-t border-[#363028] bg-[#12100e] px-1.5 py-1 text-center font-display text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-[#ebe3d4]">
              {protagonistShortName}
            </div>
          </button>

          {/* Faculty Cartridges + Tactile Folder-Tab Controls */}
          <div className="flex flex-col gap-2">
            {config.enableSkillChecks ? (
              <button
                type="button"
                onClick={() => setStateOpen(true)}
                aria-label="Inspect inner voices on character sheet"
                className="loom-canvas-paper grid max-w-[380px] grid-cols-2 gap-x-3.5 gap-y-2 border border-[#342e27] border-l-[3px] border-l-[#c95d43] px-3 py-2 text-left shadow-[0_14px_30px_rgba(0,0,0,0.72)] transition-colors hover:border-[#5e5447] sm:grid-cols-3 lg:flex lg:max-w-[520px] lg:flex-wrap lg:items-center lg:gap-x-3 lg:gap-y-2"
              >
                {statBars.map((s) => {
                  const effective = Math.min(10, s.value + s.bonus);
                  const litPips = Math.max(0, Math.min(5, Math.ceil(effective / 2)));
                  const basePips = Math.max(0, Math.min(5, Math.ceil(s.value / 2)));
                  return (
                    <div
                      key={s.voice.id}
                      title={s.voice.persona}
                      className="min-w-[58px] space-y-1"
                    >
                      <div className="flex items-baseline justify-between gap-1 font-display">
                        <span
                          style={{ color: s.meta.hex }}
                          className="text-[0.68rem] font-semibold uppercase tracking-[0.1em]"
                        >
                          {s.meta.shortLabel}
                        </span>
                        <span className="text-[0.8rem] font-bold tabular-nums leading-none text-[#f2ece0]">
                          {effective}
                        </span>
                      </div>
                      <div className="flex items-center gap-[2px]" aria-hidden="true">
                        {[1, 2, 3, 4, 5].map((pip) => (
                          <span
                            key={pip}
                            style={
                              pip <= basePips
                                ? { backgroundColor: s.meta.hex }
                                : undefined
                            }
                            className={`h-[4px] flex-1 ${
                              pip <= basePips
                                ? ""
                                : pip <= litPips
                                  ? "bg-[#e8b85a]"
                                  : "bg-[#26221e]"
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </button>
            ) : null}

            <nav
              aria-label="Story tools"
              className="flex flex-wrap items-center gap-1.5"
            >
              <button
                type="button"
                onClick={() => setStateOpen(true)}
                className="loom-cut-corner-sm border border-[#3a332b] bg-[#161411]/95 px-2.5 py-1 font-display text-[0.72rem] font-semibold uppercase tracking-[0.14em] text-[#e6dfd1] shadow-[0_8px_20px_rgba(0,0,0,0.55)] transition-colors hover:border-[#c95d43] hover:bg-[#231915]"
              >
                Character
              </button>
              <button
                type="button"
                onClick={() => setTreeOpen(true)}
                className="loom-cut-corner-sm border border-[#3a332b] bg-[#161411]/95 px-2.5 py-1 font-display text-[0.72rem] font-semibold uppercase tracking-[0.14em] text-[#e6dfd1] shadow-[0_8px_20px_rgba(0,0,0,0.55)] transition-colors hover:border-[#d9a952] hover:bg-[#201c15]"
              >
                Chronicle
              </button>
              <button
                type="button"
                onClick={handleToggleVoiceNarration}
                aria-pressed={voiceEnabled}
                className={`loom-cut-corner-sm inline-flex items-center gap-1.5 border px-2.5 py-1 font-display text-[0.72rem] font-semibold uppercase tracking-[0.14em] shadow-[0_8px_20px_rgba(0,0,0,0.55)] transition-colors ${
                  voiceEnabled
                    ? "border-[#d9a952]/75 bg-[#221b11]/95 text-[#e9c476] hover:border-[#e9c476]"
                    : "border-[#3a332b] bg-[#161411]/95 text-[#e6dfd1] hover:border-[#d9a952] hover:bg-[#201c15]"
                }`}
              >
                {voiceEnabled ? (
                  <Volume2 className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <VolumeX className="h-3 w-3" aria-hidden="true" />
                )}
                <span>{voiceEnabled ? "Voice On" : "Voice Off"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSettingsInitialCategory("pacing");
                  setSettingsOpen(true);
                }}
                className="loom-cut-corner-sm border border-[#3a332b] bg-[#161411]/95 px-2.5 py-1 font-display text-[0.72rem] font-semibold uppercase tracking-[0.14em] text-[#e6dfd1] shadow-[0_8px_20px_rgba(0,0,0,0.55)] transition-colors hover:border-[#5cb6d4] hover:bg-[#141d21]"
              >
                Settings
              </button>
              <span
                title={
                  serverStatus?.backend === "supabase"
                    ? "Cloud synced (Supabase)"
                    : "Local server synced"
                }
                className={`ml-1 inline-block h-2 w-2 rounded-full ring-1 ring-[#0d0c0b] ${syncDotClass}`}
              />
            </nav>
          </div>
        </div>

        {/* Hanging Oil-Painted Portrait — mobile seam cluster with taped frame & unclipped nameplate */}
        {hangingCard ? (
          <div className="pointer-events-none absolute -bottom-7 left-3.5 right-3.5 z-30 flex items-end gap-2.5 md:hidden">
            <div className="loom-frame-canvas pointer-events-auto w-[76px] shrink-0">
              <div className="aspect-[3/4] w-full overflow-hidden bg-[#141210]">
                {hangingCard.imageUrl ? (
                  <img
                    src={hangingCard.imageUrl}
                    alt={hangingCard.name}
                    className="h-full w-full object-cover object-top"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center font-display text-2xl text-[#8c8579]">
                    {hangingCard.name.slice(0, 1)}
                  </div>
                )}
              </div>
            </div>
            <div
              className="mb-1 min-w-0 border border-[#363028] border-l-[3px] bg-[#13110e]/95 px-2.5 py-1.5 shadow-[0_8px_20px_rgba(0,0,0,0.82)]"
              style={{ borderLeftColor: hangingCard.accentColor }}
            >
              <div
                className="line-clamp-2 break-words font-display text-xs font-semibold uppercase tracking-[0.1em] leading-tight"
                style={{ color: hangingCard.accentColor }}
              >
                {hangingCard.name}
              </div>
              <div className="truncate font-serif text-[0.7rem] italic text-[#b5aa98]">
                {hangingCard.subtitle}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* RIGHT-HAND FELD DIALOGUE MONOLITH (with taped NPC or Inner Voice oil portrait flanking its seam!) */}
      <div className="relative z-20 flex min-h-0 flex-1 flex-col md:my-2 md:mr-2 md:w-[46%] md:min-w-[370px] md:max-w-[520px] md:flex-none lg:my-3 lg:mr-5">
        {/* Hanging Taped Oil-Painted Portrait — desktop iconic flank */}
        {hangingCard ? (
          <figure className="loom-frame-canvas pointer-events-auto absolute -left-[144px] top-7 z-30 hidden w-[134px] md:block lg:-left-[182px] lg:top-8 lg:w-[168px]">
            <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#141210]">
              {hangingCard.imageUrl ? (
                <img
                  src={hangingCard.imageUrl}
                  alt={hangingCard.name}
                  className="h-full w-full object-cover object-top transition-opacity duration-300"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center font-display text-3xl text-[#8c8579]">
                  {hangingCard.name.slice(0, 1)}
                </div>
              )}
            </div>
            <figcaption
              className="border-t border-[#2e2923] border-l-[3px] bg-[#12100e] px-2.5 py-1.5"
              style={{ borderLeftColor: hangingCard.accentColor }}
            >
              <div
                className="truncate font-display text-[0.78rem] font-semibold uppercase tracking-[0.09em]"
                style={{ color: hangingCard.accentColor }}
              >
                {hangingCard.name}
              </div>
              <div className="truncate font-serif text-[0.68rem] italic text-[#9c9486]">
                {hangingCard.subtitle}
              </div>
            </figcaption>
          </figure>
        ) : null}

        <aside
          aria-label="Dialogue feed"
          className="loom-feld-monolith flex min-h-0 flex-1 flex-col pt-9 pb-[env(safe-area-inset-bottom)] md:pt-0 md:pb-0"
        >
          {/* Subtle top bookmark header band on the Feld monolith */}
          <div className="hidden items-center justify-between border-b border-[#2c2620] bg-[#15120f]/90 px-5 py-1.5 font-mono text-[0.68rem] uppercase tracking-[0.16em] text-[#8c8579] md:flex">
            <span>Turn {turnLabel}</span>
            <span className="truncate pl-2 text-[#b8ae9c]">
              {currentNode.sceneTitle}
            </span>
          </div>

          <div className="loom-scroll min-h-0 flex-1 overflow-y-auto">
            {commitNotice ? (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 border-b border-[#5e2a25] bg-[#211312]/95 px-4 py-2 text-xs text-[#f0bdb8] sm:px-7"
              >
                <span className="min-w-0 font-serif italic">{commitNotice}</span>
                <button
                  type="button"
                  onClick={() => setCommitNotice(null)}
                  className="min-h-[36px] shrink-0 px-2 font-mono text-[0.65rem] uppercase tracking-[0.12em] text-[#a99e90] hover:text-[#faf4e8] focus-visible:outline-1 focus-visible:outline-[#d9a952]"
                >
                  Dismiss
                </button>
              </div>
            ) : null}
            {narrator.audioError ? (
              <div className="flex items-center justify-between gap-3 border-b border-[#5e2a25] bg-[#211312]/95 px-4 py-2 text-xs text-[#f0bdb8] sm:px-7">
                <span className="min-w-0 truncate font-serif italic">
                  {narrator.audioError}
                </span>
                <div className="flex shrink-0 items-center gap-3 font-mono text-[0.65rem] uppercase tracking-[0.12em]">
                  <button
                    type="button"
                    onClick={() => {
                      narrator.clearAudioError();
                      setSettingsInitialCategory("voice");
                      setSettingsOpen(true);
                    }}
                    className="text-[#e9c476] hover:text-[#faf4e8]"
                  >
                    Voice Settings
                  </button>
                  <button
                    type="button"
                    onClick={narrator.clearAudioError}
                    className="text-[#a99e90] hover:text-[#faf4e8]"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ) : null}
            <DialogueTranscript
              story={story}
              lineageNodes={lineageNodes}
              currentNode={currentNode}
              activeDialogueIndex={activeDialogueIndex}
              onSelectDialogueIndex={(idx) => {
                setActiveDialogueIndex(idx);
                setActivePortraitFocus({ kind: "npc", dialogueIndex: idx });
              }}
              activeVoiceId={
                activePortraitFocus.kind === "voice"
                  ? activePortraitFocus.voiceId
                  : null
              }
              onSelectVoice={(voiceId) =>
                setActivePortraitFocus({ kind: "voice", voiceId })
              }
              isMockImages={config.imageProvider === "mock"}
              branchMap={branchMap}
              pendingChoiceId={pendingChoiceId}
              onSelectChoice={(id) => void selectChoice(id)}
              onRetryChoice={retryChoice}
              enableInnerVoices={config.enableInnerVoices}
              enableSkillChecks={config.enableSkillChecks}
              stepReveal={config.stepReveal}
              showLookaheadPips={config.showLookaheadPips}
              revealCount={revealCount}
              rollingCheck={pendingRollTransition?.node.checkResult ?? null}
              onFinishRoll={handleFinishRoll}
              onAdvanceBeat={advanceBeat}
              onSkipToChoices={skipToChoices}
              sceneHeadingRef={sceneHeadingRef}
              voiceEnabled={voiceEnabled}
              playingBeatKey={narrator.playingBeatKey}
              loadingBeatKey={narrator.loadingBeatKey}
              onTogglePlayBeat={narrator.playBeat}
            />
          </div>
        </aside>
      </div>

      <ModelSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        initialCategory={settingsInitialCategory}
        isStoryContext
        modelConfig={{
          ...config,
          ...(config.enabledTextModels === undefined &&
          serverStatus?.defaultModelConfig?.enabledTextModels !== undefined
            ? {
                enabledTextModels:
                  serverStatus.defaultModelConfig.enabledTextModels,
              }
            : {}),
          ...(config.enabledImageModels === undefined &&
          serverStatus?.defaultModelConfig?.enabledImageModels !== undefined
            ? {
                enabledImageModels:
                  serverStatus.defaultModelConfig.enabledImageModels,
              }
            : {}),
        }}
        serverStatus={serverStatus}
        onSaveConfig={handleSaveModelConfig}
        onSaveDefaultConfig={async (nextDefault) => {
          try {
            window.localStorage.setItem(
              "loom_default_model_config_v1",
              JSON.stringify(nextDefault)
            );
          } catch {
            // Ignore storage quota errors
          }
          if (serverStatus?.authenticated) {
            await fetch("/api/profile", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ defaultModelConfig: nextDefault }),
            });
          }
        }}
        onProfileUpdated={async () => {
          const res = await fetch("/api/status");
          if (res.ok) {
            setServerStatus((await res.json()) as ServerStatus);
          }
        }}
        onSignOut={async () => {
          await fetch("/api/auth", { method: "DELETE" });
          router.push("/");
        }}
        onRetryFailed={retryFailed}
        onRegenerateBranches={() => regenerateBranches()}
      />

      <StoryTreeModal
        open={treeOpen}
        onClose={() => setTreeOpen(false)}
        story={story}
        onJumpToNode={(node) => {
          void handleCommitTransition({ nodeId: node.id, mode: "rewind" });
        }}
      />

      <CharacterSheetModal
        open={stateOpen}
        onClose={handleCloseCharacterSheet}
        story={story}
        currentNode={currentNode}
        onUpdateCharacter={handleUpdateCharacter}
        onRepaintProtagonist={handleRepaintProtagonist}
        repainting={repaintingProtagonist}
        onRepaintVoice={handleRepaintVoice}
        repaintingVoiceId={repaintingVoiceId}
      />
    </div>
  );
}
