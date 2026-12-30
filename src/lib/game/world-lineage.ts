import {
  isCachedBranchStaleForChecksMode,
  normalizeStats,
} from "./checks";
import {
  EQUIPMENT_SLOTS,
  resolveCharacterLoadout,
  resolveProtagonist,
} from "./protagonist";
import { resolveStoryVoices } from "./voices";
import type {
  ActiveWorldView,
  CharacterProfile,
  Expression,
  LocationProfile,
  ModelConfig,
  Story,
  StoryNode,
  StoryVoice,
} from "./types";

const MAX_ACTIVE_VOICES = 10;

export function computeVisualPromptHash(prompt: string | undefined): string {
  const normalized = (prompt ?? "").trim().toLowerCase();
  let h = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    h ^= normalized.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `vp-${(h >>> 0).toString(36)}`;
}

export function computeVoicePromptHash(
  voice: Pick<StoryVoice, "name" | "persona" | "visualPrompt">
): string {
  return computeVisualPromptHash(
    voice.visualPrompt?.trim() || voice.persona?.trim() || voice.name
  );
}

/**
 * Self-contained lineage walker so `world-lineage.ts` stays free of circular imports
 * with `state-engine.ts`. Returns nodes ordered from root -> target.
 */
export function getNodeLineage(
  story: Pick<Story, "nodes">,
  targetNodeId: string
): StoryNode[] {
  const path: StoryNode[] = [];
  const seen = new Set<string>();
  let cursor: string | null = targetNodeId;

  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const node: StoryNode | undefined = story.nodes[cursor];
    if (!node) break;
    path.push(node);
    cursor = node.parentNodeId;
  }

  return path.reverse();
}

export function isNodeCommitted(
  story: Pick<Story, "visitedNodeIds">,
  node: StoryNode
): boolean {
  if (typeof node.isDraft === "boolean") {
    return !node.isDraft;
  }
  // Legacy pre-2A nodes lack `isDraft`; classify by recorded visit history.
  return story.visitedNodeIds.includes(node.id);
}

function cloneCharacter(char: CharacterProfile): CharacterProfile {
  return {
    ...char,
    portraits: { ...(char.portraits ?? {}) },
    ...(char.voiceProfile ? { voiceProfile: { ...char.voiceProfile } } : {}),
    ...(char.voiceAssignments
      ? { voiceAssignments: { ...char.voiceAssignments } }
      : {}),
  };
}

function cloneLocation(loc: LocationProfile): LocationProfile {
  return { ...loc };
}

function cloneVoice(voice: StoryVoice): StoryVoice {
  return { ...voice };
}

export function getCachedLocationArtUrl(
  story: Pick<Story, "artCache">,
  location: Pick<LocationProfile, "id" | "visualPrompt" | "imageUrl">
): string | undefined {
  const entry = story.artCache?.locations?.[location.id];
  if (
    entry?.url &&
    (!entry.promptHash ||
      entry.promptHash === computeVisualPromptHash(location.visualPrompt))
  ) {
    return entry.url;
  }
  return location.imageUrl;
}

export function getCachedPortraitArtUrl(
  story: Pick<Story, "artCache">,
  character: Pick<CharacterProfile, "id" | "visualPrompt" | "portraits">,
  expression: Expression
): string | undefined {
  const entry = story.artCache?.portraits?.[character.id]?.[expression];
  if (
    entry?.url &&
    (!entry.promptHash ||
      entry.promptHash === computeVisualPromptHash(character.visualPrompt))
  ) {
    return entry.url;
  }
  return character.portraits?.[expression];
}

export function getCachedVoiceArtUrl(
  story: Pick<Story, "artCache">,
  voice: Pick<StoryVoice, "id" | "name" | "persona" | "visualPrompt" | "portraitUrl">
): string | undefined {
  const entry = story.artCache?.voices?.[voice.id];
  if (
    entry?.url &&
    (!entry.promptHash || entry.promptHash === computeVoicePromptHash(voice))
  ) {
    return entry.url;
  }
  return voice.portraitUrl;
}

/**
 * Derives the known characters, locations, and voices strictly from the story's
 * creation baseline plus discoveries introduced along the active root -> target path.
 * Hydrates matching art URLs from `story.artCache` without leaking unvisited entities.
 */
export function resolveActiveWorld(
  story: Story,
  targetNodeId?: string
): ActiveWorldView {
  const characters: Record<string, CharacterProfile> = {};
  for (const [id, char] of Object.entries(story.characters ?? {})) {
    characters[id] = cloneCharacter(char);
  }

  const locations: Record<string, LocationProfile> = {};
  for (const [id, loc] of Object.entries(story.locations ?? {})) {
    locations[id] = cloneLocation(loc);
  }

  const voices: StoryVoice[] = resolveStoryVoices(story).map(cloneVoice);
  const seenVoiceIds = new Set<string>(voices.map((v) => v.id));

  const lineage = getNodeLineage(story, targetNodeId ?? story.currentNodeId);
  for (const node of lineage) {
    const disc = node.discoveries;
    if (!disc) continue;

    if (disc.characters) {
      for (const [id, char] of Object.entries(disc.characters)) {
        if (!characters[id]) {
          characters[id] = cloneCharacter(char);
        }
      }
    }

    if (disc.locations) {
      for (const [id, loc] of Object.entries(disc.locations)) {
        if (!locations[id]) {
          locations[id] = cloneLocation(loc);
        }
      }
    }

    if (disc.voices && disc.voices.length > 0) {
      for (const voice of disc.voices) {
        if (voices.length >= MAX_ACTIVE_VOICES) break;
        if (!seenVoiceIds.has(voice.id)) {
          voices.push(cloneVoice(voice));
          seenVoiceIds.add(voice.id);
        }
      }
    }
  }

  // Hydrate reusable painted art onto active-path entities only (prompt-hash matched).
  for (const loc of Object.values(locations)) {
    const cachedUrl = getCachedLocationArtUrl(story, loc);
    if (cachedUrl) {
      loc.imageUrl = cachedUrl;
    }
  }

  for (const char of Object.values(characters)) {
    const cachedExpressions = story.artCache?.portraits?.[char.id];
    if (cachedExpressions) {
      const charHash = computeVisualPromptHash(char.visualPrompt);
      for (const [expr, entry] of Object.entries(cachedExpressions) as Array<
        [Expression, { url: string; promptHash?: string } | undefined]
      >) {
        if (
          entry?.url &&
          (!entry.promptHash || entry.promptHash === charHash)
        ) {
          char.portraits[expr] = entry.url;
        }
      }
    }
  }

  for (const voice of voices) {
    const cachedUrl = getCachedVoiceArtUrl(story, voice);
    if (cachedUrl) {
      voice.portraitUrl = cachedUrl;
    }
  }

  return { characters, locations, voices };
}

/**
 * Projects a stored `Story` into the client-safe active-path view:
 * - Exposes only creation-baseline + active-path entities.
 * - Excludes uncommitted speculative drafts from `nodes`.
 * - Strips raw `artCache` so unchosen branch art keys cannot leak entity IDs.
 */
export function projectStoryForClient(story: Story): Story {
  const activeWorld = resolveActiveWorld(story, story.currentNodeId);
  const committedNodes: Record<string, StoryNode> = {};

  for (const [id, node] of Object.entries(story.nodes ?? {})) {
    if (
      isNodeCommitted(story, node) ||
      id === story.rootNodeId ||
      id === story.currentNodeId
    ) {
      committedNodes[id] = node;
    }
  }

  const { artCache: _strippedArtCache, ...rest } = story;
  void _strippedArtCache;

  return {
    ...rest,
    characters: activeWorld.characters,
    locations: activeWorld.locations,
    voices: activeWorld.voices,
    nodes: committedNodes,
  };
}

/**
 * Resolves a human-readable location title for any committed node in Story Chronicle,
 * including visited sibling nodes outside the active path, without exposing them in `story.locations`.
 */
export function resolveNodeLocationLabel(story: Story, node: StoryNode): string {
  const baselineLoc = story.locations[node.locationId];
  if (baselineLoc?.name) return baselineLoc.name;

  const directDiscovery = node.discoveries?.locations?.[node.locationId];
  if (directDiscovery?.name) return directDiscovery.name;

  const lineage = getNodeLineage(story, node.id);
  for (let i = lineage.length - 1; i >= 0; i -= 1) {
    const discovered = lineage[i].discoveries?.locations?.[node.locationId];
    if (discovered?.name) return discovered.name;
  }

  return node.locationId;
}

/**
 * Finds the lineage node ID whose `discoveries` introduced `entityId`.
 * Returns `null` when the entity belongs to the creation baseline (or is not found on the path).
 */
export function findIntroducingNodeIdForEntity(
  story: Story,
  targetNodeId: string,
  kind: "character" | "voice",
  entityId: string
): string | null {
  if (kind === "character" && story.characters[entityId]) {
    return null;
  }
  if (
    kind === "voice" &&
    Array.isArray(story.voices) &&
    story.voices.some((v) => v.id === entityId)
  ) {
    return null;
  }

  const lineage = getNodeLineage(story, targetNodeId);
  for (const node of lineage) {
    if (kind === "character" && node.discoveries?.characters?.[entityId]) {
      return node.id;
    }
    if (
      kind === "voice" &&
      node.discoveries?.voices?.some((v) => v.id === entityId)
    ) {
      return node.id;
    }
  }
  return null;
}

function hashFnv1a32(input: string, seed = 2166136261): string {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Computes a deterministic gameplay-state fingerprint for `parentNode`.
 * Includes gear, inventory, item bonuses/visual details, stats, flags, relationships,
 * failed/spent checks, protagonist identity, active voices, and writer/rules config.
 * Explicitly EXCLUDES audio/voice/image/UI settings and NPC voice casting so
 * non-gameplay tweaks never invalidate drafts or buy a new roll.
 */
export function computeDraftRevisionKey(
  story: Story,
  parentNode: StoryNode,
  modelConfigOverride?: ModelConfig
): string {
  const effectiveConfig = modelConfigOverride ?? story.modelConfig;
  const activeWorld = resolveActiveWorld(story, parentNode.id);
  const voices = activeWorld.voices;
  const snapshot = parentNode.stateSnapshot;
  const stats = normalizeStats(snapshot.stats, voices);
  const loadout = resolveCharacterLoadout(story, snapshot);
  const protagonist = resolveProtagonist(story);

  const sortedStats = Object.keys(stats)
    .sort()
    .map((k) => [k, stats[k]]);
  const canonicalEquipped = EQUIPMENT_SLOTS.map(({ slot }) => {
    const item = loadout.equippedItems[slot];
    if (!item) return [slot, null];
    const bonuses = item.statBonuses
      ? Object.keys(item.statBonuses)
          .sort()
          .map((stat) => [stat, item.statBonuses?.[stat] ?? 0])
      : [];
    return [slot, item.id, item.name, item.visualDetail ?? "", bonuses];
  });
  const sortedItems = [...loadout.items]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((item) => {
      const bonuses = item.statBonuses
        ? Object.keys(item.statBonuses)
            .sort()
            .map((stat) => [stat, item.statBonuses?.[stat] ?? 0])
        : [];
      const clueTags = [...(item.clueTags ?? [])].sort();
      return [
        item.id,
        item.name,
        item.slot,
        item.visualDetail ?? "",
        bonuses,
        clueTags,
      ];
    });
  const sortedInventory = [...loadout.allOwnedItems]
    .map((i) => i.trim())
    .filter(Boolean)
    .sort();
  const sortedFlags = Object.keys(snapshot.flags ?? {})
    .sort()
    .map((k) => [k, snapshot.flags[k]]);
  const sortedRelationships = Object.keys(snapshot.relationships ?? {})
    .sort()
    .map((k) => [
      k,
      snapshot.relationships[k]?.score ?? 0,
      snapshot.relationships[k]?.note ?? "",
    ]);
  const sortedFailedWhite = Object.keys(snapshot.failedWhiteChecks ?? {})
    .sort()
    .map((k) => {
      const rec = snapshot.failedWhiteChecks?.[k];
      return [
        k,
        rec?.rulesVersion ?? 1,
        rec?.failedAtTurn ?? 0,
        rec?.attemptCount ?? 0,
        rec?.statAtFail ?? 0,
        rec?.effectiveStatAtFail ?? rec?.statAtFail ?? 0,
        rec?.inventoryCountAtFail ?? 0,
        [...(rec?.ownedItemIdsAtFail ?? [])].sort(),
        [...(rec?.relevantCluesAtFail ?? [])].sort(),
        [...(rec?.expectedClueTags ?? [])].sort(),
      ];
    });
  const sortedSpentRed = Object.keys(snapshot.spentRedChecks ?? {})
    .filter((k) => Boolean(snapshot.spentRedChecks?.[k]))
    .sort();
  const voiceSummary = voices.map((v) => [
    v.id,
    v.name,
    v.persona,
    v.startingLevel,
  ]);

  const canonical = JSON.stringify({
    parentNodeId: parentNode.id,
    turn: snapshot.turn,
    stats: sortedStats,
    equipped: canonicalEquipped,
    items: sortedItems,
    inventory: sortedInventory,
    conditionNote: loadout.conditionNote,
    flags: sortedFlags,
    relationships: sortedRelationships,
    failedWhiteChecks: sortedFailedWhite,
    spentRedChecks: sortedSpentRed,
    protagonist: [
      protagonist.name,
      protagonist.archetype,
      protagonist.appearance,
    ],
    voices: voiceSummary,
    textProvider: effectiveConfig.textProvider,
    textModel: effectiveConfig.textModel,
    enableSkillChecks: effectiveConfig.enableSkillChecks ?? true,
  });

  const h1 = hashFnv1a32(canonical, 2166136261);
  const h2 = hashFnv1a32(`rev2|${canonical}`, 314159265);
  return `rev-${h1}-${h2}`;
}

export type PrefetchDecision =
  | { kind: "not_found"; error: string }
  | { kind: "uncommitted_parent" }
  | { kind: "reuse"; node: StoryNode }
  | { kind: "generate"; replaceExisting: boolean };

/**
 * Decides whether a prefetch request should reject, reuse an existing node (always
 * reusing committed history even when `force` is true), or generate/replace a draft.
 */
export function resolvePrefetchDecision(
  story: Story,
  parentNodeId: string,
  choiceId: string,
  enableSkillChecks: boolean,
  force: boolean,
  currentRevision?: string
): PrefetchDecision {
  const parentNode = story.nodes[parentNodeId];
  if (!parentNode) {
    return { kind: "not_found", error: "Parent node not found." };
  }

  const choice = parentNode.choices.find((c) => c.id === choiceId);
  if (!choice) {
    return { kind: "not_found", error: "Choice not found on node." };
  }

  if (!isNodeCommitted(story, parentNode)) {
    return { kind: "uncommitted_parent" };
  }

  const existing = Object.values(story.nodes).find(
    (n) => n.parentNodeId === parentNodeId && n.fromChoiceId === choiceId
  );
  if (existing) {
    // Never waste generation calls or overwrite immutable committed nodes even on force=true.
    if (isNodeCommitted(story, existing)) {
      return { kind: "reuse", node: existing };
    }
    const staleForChecks = isCachedBranchStaleForChecksMode(
      existing,
      story.visitedNodeIds,
      enableSkillChecks
    );
    const staleForRevision = Boolean(
      currentRevision && existing.parentStateRevision !== currentRevision
    );
    if (!force && !staleForChecks && !staleForRevision) {
      return { kind: "reuse", node: existing };
    }
    return { kind: "generate", replaceExisting: true };
  }

  return { kind: "generate", replaceExisting: false };
}

function areVoicesEqual(a: StoryVoice, b: StoryVoice): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.persona === b.persona &&
    a.color === b.color &&
    a.startingLevel === b.startingLevel &&
    (a.visualPrompt ?? "") === (b.visualPrompt ?? "") &&
    (a.portraitUrl ?? "") === (b.portraitUrl ?? "")
  );
}

/**
 * Applies a full active-path voices update onto `story`:
 * - Updates kept branch-introduced voices in place on their introducing lineage node.
 * - Prunes branch-introduced voices omitted from `incomingVoices` so deletions persist.
 * - Keeps remaining voices on `story.voices` (promoting one if baseline would become empty
 *   so `resolveStoryVoices` never falls back to `CLASSIC_DEFAULT_VOICES`).
 */
export function applyVoicesPatchToStory(
  story: Story,
  targetNodeId: string,
  incomingVoices: StoryVoice[]
): { baselineVoices: StoryVoice[]; dirtyDiscoveryNodeIds: string[] } {
  const incomingMap = new Map<string, StoryVoice>(
    incomingVoices.map((v) => [v.id, v])
  );
  const retainedBranchVoiceIds = new Set<string>();
  const dirtyDiscoveryNodeIds = new Set<string>();
  const voiceIntroNodeId = new Map<string, string>();

  const lineage = getNodeLineage(story, targetNodeId);
  for (const node of lineage) {
    const existingDiscVoices = node.discoveries?.voices;
    if (!existingDiscVoices || existingDiscVoices.length === 0) continue;

    let changed = false;
    const nextVoices: StoryVoice[] = [];
    for (const prevVoice of existingDiscVoices) {
      const updated = incomingMap.get(prevVoice.id);
      if (!updated) {
        changed = true;
        continue;
      }
      if (!areVoicesEqual(prevVoice, updated)) {
        changed = true;
      }
      nextVoices.push(updated);
      retainedBranchVoiceIds.add(updated.id);
      voiceIntroNodeId.set(updated.id, node.id);
    }

    if (changed) {
      node.discoveries = {
        ...node.discoveries,
        voices: nextVoices,
      };
      dirtyDiscoveryNodeIds.add(node.id);
    }
  }

  const baselineVoices = incomingVoices.filter(
    (v) => !retainedBranchVoiceIds.has(v.id)
  );

  if (baselineVoices.length === 0 && incomingVoices.length > 0) {
    const promoted = incomingVoices[0];
    const introNodeId = voiceIntroNodeId.get(promoted.id);
    if (introNodeId) {
      const introNode = story.nodes[introNodeId];
      if (introNode?.discoveries?.voices) {
        introNode.discoveries = {
          ...introNode.discoveries,
          voices: introNode.discoveries.voices.filter(
            (v) => v.id !== promoted.id
          ),
        };
        dirtyDiscoveryNodeIds.add(introNodeId);
      }
    }
    baselineVoices.push(promoted);
  }

  story.voices = baselineVoices;
  return {
    baselineVoices,
    dirtyDiscoveryNodeIds: Array.from(dirtyDiscoveryNodeIds),
  };
}
