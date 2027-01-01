import crypto from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  decryptApiKeys,
  encryptApiKeys,
  mergeApiKeyBag,
} from "../crypto/vault";
import { evaluateChoiceAction } from "../game/checks";
import { buildDefaultProtagonist } from "../game/protagonist";
import { resolveStoryVoices } from "../game/voices";
import {
  applyVoicesPatchToStory,
  computeDraftRevisionKey,
  findIntroducingNodeIdForEntity,
  getCachedLocationArtUrl,
  isNodeCommitted,
  resolveActiveWorld,
} from "../game/world-lineage";
import type {
  AssetTarget,
  BranchDiscoveries,
  CharacterProfile,
  CharacterVoiceProfile,
  CommitMode,
  CommitNodeResult,
  EquippedLoadout,
  EquippableItemMeta,
  GameState,
  LocationProfile,
  ModelConfig,
  OwnedItem,
  ProtagonistProfile,
  Story,
  StoryArtCache,
  StoryNode,
  StorySummary,
  StoryVoice,
  UsageEventRecord,
  UserProfileRecord,
  VoiceProviderId,
} from "../game/types";
import type { ProfilePatch, StoryStore } from "./types";

const ASSET_BUCKET = "loom-assets";

function safeAssetName(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, "_");
}

interface StoryRow {
  id: string;
  user_id?: string | null;
  title: string;
  genre: string;
  premise: string;
  art_style: string;
  current_node_id: string;
  root_node_id: string;
  model_config: ModelConfig;
  voices?: StoryVoice[] | null;
  protagonist?: ProtagonistProfile | null;
  characters: Record<string, CharacterProfile>;
  locations: Record<string, LocationProfile>;
  visited_node_ids: string[];
  branch_provenance_version?: number | null;
  art_cache?: StoryArtCache | null;
  created_at: string;
  updated_at: string;
}

interface NodeRow {
  id: string;
  story_id: string;
  parent_node_id: string | null;
  from_choice_id: string | null;
  from_choice_label: string | null;
  depth: number;
  scene_title: string;
  location_id: string;
  mood: StoryNode["mood"];
  narration: string;
  dialogue: StoryNode["dialogue"];
  inner_voices?: StoryNode["innerVoices"] | null;
  choices: StoryNode["choices"];
  check_result?: StoryNode["checkResult"] | null;
  state_patch: StoryNode["statePatch"];
  state_snapshot: StoryNode["stateSnapshot"];
  memory_summary: string;
  generated_by: string;
  is_draft?: boolean | null;
  committed_at?: string | null;
  parent_state_revision?: string | null;
  discoveries?: BranchDiscoveries | null;
  created_at: string;
}

function rowToNode(row: NodeRow): StoryNode {
  return {
    id: row.id,
    parentNodeId: row.parent_node_id,
    fromChoiceId: row.from_choice_id,
    fromChoiceLabel: row.from_choice_label,
    depth: row.depth,
    sceneTitle: row.scene_title,
    locationId: row.location_id,
    mood: row.mood,
    narration: row.narration,
    dialogue: row.dialogue,
    innerVoices: row.inner_voices ?? undefined,
    choices: row.choices,
    checkResult: row.check_result ?? undefined,
    statePatch: row.state_patch,
    stateSnapshot: row.state_snapshot,
    memorySummary: row.memory_summary,
    generatedBy: row.generated_by,
    ...(typeof row.is_draft === "boolean" ? { isDraft: row.is_draft } : {}),
    ...(row.committed_at !== undefined ? { committedAt: row.committed_at } : {}),
    ...(row.parent_state_revision
      ? { parentStateRevision: row.parent_state_revision }
      : {}),
    ...(row.discoveries ? { discoveries: row.discoveries } : {}),
    createdAt: row.created_at,
  };
}

function nodeToRow(storyId: string, node: StoryNode): NodeRow {
  return {
    id: node.id,
    story_id: storyId,
    parent_node_id: node.parentNodeId,
    from_choice_id: node.fromChoiceId,
    from_choice_label: node.fromChoiceLabel,
    depth: node.depth,
    scene_title: node.sceneTitle,
    location_id: node.locationId,
    mood: node.mood,
    narration: node.narration,
    dialogue: node.dialogue,
    inner_voices: node.innerVoices ?? [],
    choices: node.choices,
    check_result: node.checkResult ?? null,
    state_patch: node.statePatch,
    state_snapshot: node.stateSnapshot,
    memory_summary: node.memorySummary,
    generated_by: node.generatedBy,
    is_draft: typeof node.isDraft === "boolean" ? node.isDraft : null,
    committed_at: node.committedAt ?? null,
    parent_state_revision: node.parentStateRevision ?? null,
    discoveries: node.discoveries ?? null,
    created_at: node.createdAt,
  };
}

export class SupabaseStoryStore implements StoryStore {
  readonly backend = "supabase" as const;
  private client: SupabaseClient;

  constructor(url: string, key: string, clientOverride?: SupabaseClient) {
    this.client =
      clientOverride ??
      createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
  }

  private async verifyStoryOwner(
    storyId: string,
    userId?: string
  ): Promise<boolean> {
    if (!userId) return true;
    const { data } = await this.client
      .from("stories")
      .select("id")
      .eq("id", storyId)
      .eq("user_id", userId)
      .maybeSingle();
    return Boolean(data);
  }

  async listStories(userId?: string): Promise<StorySummary[]> {
    let query = this.client
      .from("stories")
      .select("*")
      .order("updated_at", { ascending: false });
    if (userId) {
      query = query.eq("user_id", userId);
    }
    const { data, error } = await query;
    if (error) throw new Error(`Supabase listStories failed: ${error.message}`);

    const rows = (data ?? []) as StoryRow[];
    const summaries: StorySummary[] = [];

    for (const row of rows) {
      const { data: currentNodeRow } = await this.client
        .from("story_nodes")
        .select("scene_title, depth, location_id, discoveries")
        .eq("id", row.current_node_id)
        .maybeSingle();

      const { data: nodeFlags } = await this.client
        .from("story_nodes")
        .select("id, parent_node_id, is_draft, discoveries")
        .eq("story_id", row.id);

      const visited = row.visited_node_ids ?? [];
      const typedNodes = Array.isArray(nodeFlags)
        ? (nodeFlags as Array<{
            id: string;
            parent_node_id?: string | null;
            is_draft?: boolean | null;
            discoveries?: BranchDiscoveries | null;
          }>)
        : [];
      const committedCount =
        typedNodes.length > 0
          ? typedNodes.filter((n) =>
              typeof n.is_draft === "boolean"
                ? !n.is_draft
                : visited.includes(n.id)
            ).length
          : visited.length;

      const typedCurrent = currentNodeRow as {
        scene_title?: string;
        depth?: number;
        location_id?: string;
        discoveries?: BranchDiscoveries | null;
      } | null;
      const locId = typedCurrent?.location_id;
      let coverImageUrl: string | undefined;
      if (locId) {
        const nodeMap = new Map(typedNodes.map((n) => [n.id, n]));
        let activeLoc = typedCurrent?.discoveries?.locations?.[locId];
        if (!activeLoc) {
          const seen = new Set<string>();
          let cursor: string | null | undefined = row.current_node_id;
          while (cursor && !seen.has(cursor)) {
            seen.add(cursor);
            const node = nodeMap.get(cursor);
            if (!node) break;
            if (node.discoveries?.locations?.[locId]) {
              activeLoc = node.discoveries.locations[locId];
              break;
            }
            cursor = node.parent_node_id;
          }
        }
        if (!activeLoc) {
          activeLoc = row.locations?.[locId];
        }
        coverImageUrl = activeLoc
          ? getCachedLocationArtUrl(
              { artCache: row.art_cache ?? undefined },
              activeLoc
            )
          : undefined;
      }

      summaries.push({
        id: row.id,
        title: row.title,
        genre: row.genre,
        premise: row.premise,
        artStyle: row.art_style,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        currentNodeId: row.current_node_id,
        currentSceneTitle: typedCurrent?.scene_title ?? "Prologue",
        currentTurn: (typedCurrent?.depth ?? 0) + 1,
        nodeCount: Math.max(1, committedCount),
        coverImageUrl,
        modelConfig: row.model_config,
      });
    }

    return summaries;
  }

  async getStory(id: string, userId?: string): Promise<Story | null> {
    let query = this.client.from("stories").select("*").eq("id", id);
    if (userId) {
      query = query.eq("user_id", userId);
    }
    const { data: storyData, error: storyError } = await query.maybeSingle();
    if (storyError) {
      throw new Error(`Supabase getStory failed: ${storyError.message}`);
    }
    if (!storyData) return null;

    const { data: nodeData, error: nodeError } = await this.client
      .from("story_nodes")
      .select("*")
      .eq("story_id", id);
    if (nodeError) {
      throw new Error(`Supabase getStory nodes failed: ${nodeError.message}`);
    }

    const row = storyData as StoryRow;
    const nodes: Record<string, StoryNode> = {};
    for (const nodeRow of (nodeData ?? []) as NodeRow[]) {
      nodes[nodeRow.id] = rowToNode(nodeRow);
    }

    return {
      id: row.id,
      title: row.title,
      genre: row.genre,
      premise: row.premise,
      artStyle: row.art_style,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      currentNodeId: row.current_node_id,
      rootNodeId: row.root_node_id,
      modelConfig: row.model_config,
      voices: Array.isArray(row.voices) ? row.voices : undefined,
      protagonist: row.protagonist ?? undefined,
      characters: row.characters ?? {},
      locations: row.locations ?? {},
      nodes,
      visitedNodeIds: row.visited_node_ids ?? [row.root_node_id],
      ...(typeof row.branch_provenance_version === "number"
        ? { branchProvenanceVersion: row.branch_provenance_version }
        : {}),
      ...(row.art_cache ? { artCache: row.art_cache } : {}),
    };
  }

  async createStory(story: Story, userId?: string): Promise<Story> {
    const { error: storyError } = await this.client.from("stories").insert({
      id: story.id,
      user_id: userId ?? null,
      title: story.title,
      genre: story.genre,
      premise: story.premise,
      art_style: story.artStyle,
      current_node_id: story.currentNodeId,
      root_node_id: story.rootNodeId,
      model_config: story.modelConfig,
      voices: story.voices ?? null,
      protagonist: story.protagonist ?? null,
      characters: story.characters,
      locations: story.locations,
      visited_node_ids: story.visitedNodeIds,
      branch_provenance_version: story.branchProvenanceVersion ?? 2,
      art_cache: story.artCache ?? {},
      created_at: story.createdAt,
      updated_at: story.updatedAt,
    });
    if (storyError) {
      throw new Error(`Supabase createStory failed: ${storyError.message}`);
    }

    const nodeRows = Object.values(story.nodes).map((node) =>
      nodeToRow(story.id, node)
    );
    if (nodeRows.length > 0) {
      const { error: nodeError } = await this.client
        .from("story_nodes")
        .insert(nodeRows);
      if (nodeError) {
        throw new Error(`Supabase createStory nodes failed: ${nodeError.message}`);
      }
    }

    return story;
  }

  async saveDraftNode(
    storyId: string,
    node: StoryNode,
    options?: { replaceExisting?: boolean; expectedParentRevision?: string },
    userId?: string
  ): Promise<StoryNode | null> {
    if (!(await this.verifyStoryOwner(storyId, userId))) {
      return null;
    }

    if (
      node.parentNodeId &&
      (options?.expectedParentRevision || node.parentStateRevision)
    ) {
      const fullStory = await this.getStory(storyId, userId);
      if (!fullStory) return null;
      const parentNode = fullStory.nodes[node.parentNodeId];
      if (parentNode) {
        const liveParentRevision = computeDraftRevisionKey(
          fullStory,
          parentNode,
          fullStory.modelConfig
        );
        if (
          (options?.expectedParentRevision &&
            options.expectedParentRevision !== liveParentRevision) ||
          (node.parentStateRevision &&
            node.parentStateRevision !== liveParentRevision)
        ) {
          return null;
        }
      }
    }

    let nodeToSave: StoryNode = {
      ...node,
      isDraft: true,
      committedAt: null,
    };

    const replaceIfStillDraft = async (
      targetId: string,
      existingIsDraft: boolean | null | undefined
    ): Promise<StoryNode> => {
      const rowToWrite = nodeToRow(storyId, { ...nodeToSave, id: targetId });
      let updateQuery = this.client
        .from("story_nodes")
        .update(rowToWrite)
        .eq("story_id", storyId)
        .eq("id", targetId);
      updateQuery =
        existingIsDraft === true
          ? updateQuery.eq("is_draft", true)
          : updateQuery.is("is_draft", null);

      const { data: updatedRow, error: updateError } = await updateQuery
        .select("*")
        .maybeSingle();
      if (updateError) {
        throw new Error(`Supabase saveDraftNode failed: ${updateError.message}`);
      }
      if (updatedRow) {
        return rowToNode(updatedRow as NodeRow);
      }
      // Concurrent commitNode promoted this row before our update ran; return committed row untouched.
      const { data: latestRow } = await this.client
        .from("story_nodes")
        .select("*")
        .eq("story_id", storyId)
        .eq("id", targetId)
        .maybeSingle();
      if (latestRow) {
        return rowToNode(latestRow as NodeRow);
      }
      return { ...nodeToSave, id: targetId };
    };

    // Check existing branch first so concurrent prefetches stay idempotent and
    // already-committed nodes are never clobbered by speculative draft writes.
    if (node.parentNodeId && node.fromChoiceId) {
      const { data: existing } = await this.client
        .from("story_nodes")
        .select("*")
        .eq("story_id", storyId)
        .eq("parent_node_id", node.parentNodeId)
        .eq("from_choice_id", node.fromChoiceId)
        .maybeSingle();
      if (existing) {
        const existingRow = existing as NodeRow;
        const existingNode = rowToNode(existingRow);
        const { data: storyMeta } = await this.client
          .from("stories")
          .select("visited_node_ids")
          .eq("id", storyId)
          .maybeSingle();
        const visited =
          (storyMeta as { visited_node_ids?: string[] } | null)
            ?.visited_node_ids ?? [];
        if (
          !options?.replaceExisting ||
          isNodeCommitted({ visitedNodeIds: visited }, existingNode)
        ) {
          return existingNode;
        }
        return replaceIfStillDraft(existingNode.id, existingRow.is_draft);
      }
    }

    // Write ONLY to story_nodes; never mutate stories.characters/locations/voices here.
    const row = nodeToRow(storyId, nodeToSave);
    const { error: writeError } = await this.client
      .from("story_nodes")
      .insert(row);

    if (writeError) {
      if (node.parentNodeId && node.fromChoiceId) {
        const { data: winner } = await this.client
          .from("story_nodes")
          .select("*")
          .eq("story_id", storyId)
          .eq("parent_node_id", node.parentNodeId)
          .eq("from_choice_id", node.fromChoiceId)
          .maybeSingle();
        if (winner) {
          const winnerRow = winner as NodeRow;
          const winnerNode = rowToNode(winnerRow);
          if (options?.replaceExisting) {
            const { data: storyMeta } = await this.client
              .from("stories")
              .select("visited_node_ids")
              .eq("id", storyId)
              .maybeSingle();
            const visited =
              (storyMeta as { visited_node_ids?: string[] } | null)
                ?.visited_node_ids ?? [];
            if (!isNodeCommitted({ visitedNodeIds: visited }, winnerNode)) {
              return replaceIfStillDraft(winnerNode.id, winnerRow.is_draft);
            }
          }
          return winnerNode;
        }
      }
      throw new Error(`Supabase saveDraftNode failed: ${writeError.message}`);
    }

    return nodeToSave;
  }

  async commitNode(
    storyId: string,
    params: {
      nodeId: string;
      mode: CommitMode;
      expectedParentNodeId?: string;
      expectedParentRevision?: string;
    },
    userId?: string
  ): Promise<CommitNodeResult> {
    let liveParentRevision: string | null = null;
    if (params.mode === "advance") {
      const preStory = await this.getStory(storyId, userId);
      const targetNode = preStory?.nodes[params.nodeId];
      if (
        preStory &&
        targetNode &&
        !isNodeCommitted(preStory, targetNode) &&
        targetNode.parentNodeId
      ) {
        const parentNode = preStory.nodes[targetNode.parentNodeId];
        if (parentNode) {
          const parentIsCursor =
            params.expectedParentNodeId !== undefined
              ? targetNode.parentNodeId === params.expectedParentNodeId &&
                preStory.currentNodeId === params.expectedParentNodeId
              : targetNode.parentNodeId === preStory.currentNodeId;
          if (parentIsCursor && targetNode.fromChoiceId) {
            const parentWorld = resolveActiveWorld(preStory, parentNode.id);
            const gate = evaluateChoiceAction(
              {
                ...preStory,
                characters: parentWorld.characters,
                locations: parentWorld.locations,
                voices: parentWorld.voices,
              },
              parentNode,
              targetNode.fromChoiceId,
              preStory.modelConfig.enableSkillChecks ?? true
            );
            if (
              !gate.allowed &&
              !gate.isRevisit &&
              (gate.blockReason === "locked_white_check" ||
                gate.blockReason === "spent_red_check")
            ) {
              return {
                status: "conflict",
                reason: "check_unavailable",
                currentNodeId: preStory.currentNodeId,
                visitedNodeIds: preStory.visitedNodeIds,
                updatedAt: preStory.updatedAt,
              };
            }
          }
          if (targetNode.parentStateRevision) {
            liveParentRevision = computeDraftRevisionKey(
              preStory,
              parentNode,
              preStory.modelConfig
            );
          }
        }
      }
    }

    const { data, error } = await this.client.rpc("loom_commit_node", {
      p_story_id: storyId,
      p_user_id: userId ?? null,
      p_node_id: params.nodeId,
      p_mode: params.mode,
      p_expected_parent_id: params.expectedParentNodeId ?? null,
      p_expected_parent_revision: params.expectedParentRevision ?? null,
      p_live_parent_revision: liveParentRevision,
    });
    if (error) {
      throw new Error(`Supabase commitNode failed: ${error.message}`);
    }

    const rpcResult = data as
      | { status: "not_found" }
      | {
          status: "conflict";
          reason:
            | "cursor_mismatch"
            | "parent_mismatch"
            | "uncommitted_rewind_target"
            | "stale_draft_revision";
          currentNodeId: string;
          visitedNodeIds: string[];
          updatedAt: string;
        }
      | {
          status: "committed";
          wasDraft: boolean;
          currentNodeId: string;
          visitedNodeIds: string[];
          updatedAt: string;
        }
      | null;

    if (!rpcResult || rpcResult.status === "not_found") {
      return { status: "not_found" };
    }

    if (rpcResult.status === "conflict") {
      return rpcResult;
    }

    const story = await this.getStory(storyId, userId);
    const node = story?.nodes[rpcResult.currentNodeId];
    if (!story || !node) {
      return { status: "not_found" };
    }

    return {
      status: "committed",
      wasDraft: rpcResult.wasDraft,
      currentNodeId: rpcResult.currentNodeId,
      visitedNodeIds: rpcResult.visitedNodeIds,
      updatedAt: rpcResult.updatedAt,
      node,
      activeWorld: resolveActiveWorld(story, node.id),
    };
  }

  async updateModelConfig(
    storyId: string,
    modelConfig: ModelConfig,
    userId?: string
  ): Promise<ModelConfig | null> {
    let query = this.client
      .from("stories")
      .update({
        model_config: modelConfig,
        updated_at: new Date().toISOString(),
      })
      .eq("id", storyId);
    if (userId) query = query.eq("user_id", userId);
    const { data, error } = await query.select("model_config").maybeSingle();
    if (error) {
      throw new Error(`Supabase updateModelConfig failed: ${error.message}`);
    }
    return data ? (data as { model_config: ModelConfig }).model_config : null;
  }

  async updateAssetUrl(
    storyId: string,
    target: AssetTarget,
    url: string,
    userId?: string
  ): Promise<boolean> {
    if (target.kind !== "protagonist") {
      if (target.kind === "portrait" && !target.expression) return false;
      const { data, error } = await this.client.rpc("loom_upsert_art_cache", {
        p_story_id: storyId,
        p_user_id: userId ?? null,
        p_kind: target.kind,
        p_target_id: target.targetId,
        p_expression: target.expression ?? null,
        p_url: url,
        p_prompt_hash: target.promptHash ?? null,
      });
      if (error) {
        throw new Error(`Supabase updateAssetUrl failed: ${error.message}`);
      }
      return Boolean(data);
    }

    let storyQuery = this.client
      .from("stories")
      .select("title, genre, protagonist")
      .eq("id", storyId);
    if (userId) storyQuery = storyQuery.eq("user_id", userId);
    const { data: storyRow } = await storyQuery.maybeSingle();
    if (!storyRow) return false;

    const typed = storyRow as {
      title: string;
      genre: string;
      protagonist?: ProtagonistProfile | null;
    };
    const base =
      typed.protagonist ?? buildDefaultProtagonist(typed.title, typed.genre);
    const sig = target.signature ?? base.bodyPortraitSignature ?? "default";
    const nextProtagonist: ProtagonistProfile = {
      ...base,
      bodyPortraitUrl: url,
      bodyPortraitSignature: sig,
      portraitsBySignature: {
        ...(base.portraitsBySignature ?? {}),
        [sig]: url,
      },
    };
    await this.client
      .from("stories")
      .update({
        protagonist: nextProtagonist,
        updated_at: new Date().toISOString(),
      })
      .eq("id", storyId);
    return true;
  }

  async updateCharacterState(
    storyId: string,
    patch: {
      protagonist?: ProtagonistProfile;
      nodeId?: string;
      items?: OwnedItem[];
      equippedItemIds?: EquippedLoadout;
      equipped?: EquippedLoadout;
      itemCatalog?: Record<string, EquippableItemMeta>;
      addInventory?: string[];
      voices?: StoryVoice[];
      characterVoicePatch?: {
        characterId: string;
        provider: Exclude<VoiceProviderId, "off">;
        voiceId: string;
        voiceProfile?: CharacterVoiceProfile;
      };
    },
    userId?: string
  ): Promise<{
    protagonist?: ProtagonistProfile;
    stateSnapshot?: GameState;
    voices?: StoryVoice[];
    characters?: Record<string, CharacterProfile>;
    updatedAt: string;
  } | null> {
    const fullStory = await this.getStory(storyId, userId);
    if (!fullStory) return null;

    const targetId = patch.nodeId ?? fullStory.currentNodeId;
    const updatedAt = new Date().toISOString();
    let nextProtagonist: ProtagonistProfile | undefined;
    const storyUpdate: Record<string, unknown> = { updated_at: updatedAt };

    if (patch.protagonist) {
      const base =
        fullStory.protagonist ??
        buildDefaultProtagonist(fullStory.title, fullStory.genre);
      nextProtagonist = {
        ...base,
        ...patch.protagonist,
        bodyPortraitUrl:
          patch.protagonist.bodyPortraitUrl ?? base.bodyPortraitUrl,
        bodyPortraitSignature:
          patch.protagonist.bodyPortraitSignature ??
          base.bodyPortraitSignature,
        portraitsBySignature: {
          ...(base.portraitsBySignature ?? {}),
          ...(patch.protagonist.portraitsBySignature ?? {}),
        },
      };
      storyUpdate.protagonist = nextProtagonist;
      fullStory.protagonist = nextProtagonist;
    }

    const dirtyDiscoveryNodeIds = new Set<string>();
    if (patch.voices) {
      const { baselineVoices, dirtyDiscoveryNodeIds: voiceDirtyIds } =
        applyVoicesPatchToStory(fullStory, targetId, patch.voices);
      storyUpdate.voices = baselineVoices;
      for (const id of voiceDirtyIds) {
        dirtyDiscoveryNodeIds.add(id);
      }
    }

    if (patch.characterVoicePatch) {
      const { characterId, provider, voiceId, voiceProfile } =
        patch.characterVoicePatch;
      const baselineChar = fullStory.characters[characterId];
      if (baselineChar) {
        const nextChars = {
          ...fullStory.characters,
          [characterId]: {
            ...baselineChar,
            voiceAssignments: {
              ...(baselineChar.voiceAssignments ?? {}),
              [provider]: voiceId,
            },
            ...(voiceProfile ? { voiceProfile } : {}),
          },
        };
        fullStory.characters = nextChars;
        storyUpdate.characters = nextChars;
      } else {
        const introNodeId = findIntroducingNodeIdForEntity(
          fullStory,
          targetId,
          "character",
          characterId
        );
        const discChar = introNodeId
          ? fullStory.nodes[introNodeId]?.discoveries?.characters?.[characterId]
          : undefined;
        if (introNodeId && discChar) {
          fullStory.nodes[introNodeId].discoveries!.characters![characterId] = {
            ...discChar,
            voiceAssignments: {
              ...(discChar.voiceAssignments ?? {}),
              [provider]: voiceId,
            },
            ...(voiceProfile ? { voiceProfile } : {}),
          };
          dirtyDiscoveryNodeIds.add(introNodeId);
        }
      }
    }

    await this.client.from("stories").update(storyUpdate).eq("id", storyId);

    for (const discNodeId of dirtyDiscoveryNodeIds) {
      const discNode = fullStory.nodes[discNodeId];
      if (!discNode?.discoveries) continue;
      await this.client
        .from("story_nodes")
        .update({ discoveries: discNode.discoveries })
        .eq("story_id", storyId)
        .eq("id", discNodeId);
    }

    let updatedSnapshot: GameState | undefined;
    if (
      patch.items ||
      patch.equippedItemIds ||
      patch.equipped ||
      patch.itemCatalog ||
      patch.addInventory ||
      patch.voices
    ) {
      const node = fullStory.nodes[targetId];
      if (node) {
        const snapshot = node.stateSnapshot;
        let nextInventory: string[];
        if (patch.items) {
          // Preserve exact owned items (including intentionally distinct duplicate names).
          nextInventory = patch.items.map((item) => item.name);
        } else {
          const invSet = new Set(snapshot.inventory ?? []);
          for (const item of patch.addInventory ?? []) {
            if (item.trim()) invSet.add(item.trim());
          }
          if (patch.equipped) {
            for (const val of Object.values(patch.equipped)) {
              if (val && val.trim()) invSet.add(val.trim());
            }
          }
          nextInventory = Array.from(invSet);
        }
        const nextStats: Record<string, number> = { ...(snapshot.stats ?? {}) };
        if (patch.voices) {
          for (const v of patch.voices) {
            if (typeof nextStats[v.id] !== "number") {
              nextStats[v.id] = v.startingLevel;
            }
          }
        }
        updatedSnapshot = {
          ...snapshot,
          stats: nextStats,
          inventory: nextInventory,
          ...(patch.items ? { items: patch.items } : {}),
          ...(patch.equippedItemIds
            ? { equippedItemIds: patch.equippedItemIds }
            : {}),
          ...(patch.equipped ? { equipped: patch.equipped } : {}),
          ...(patch.itemCatalog
            ? {
                itemCatalog: {
                  ...(snapshot.itemCatalog ?? {}),
                  ...patch.itemCatalog,
                },
              }
            : {}),
        };
        await this.client
          .from("story_nodes")
          .update({ state_snapshot: updatedSnapshot })
          .eq("story_id", storyId)
          .eq("id", targetId);
      }
    }

    const activeWorld = resolveActiveWorld(fullStory, targetId);
    return {
      protagonist: nextProtagonist ?? fullStory.protagonist ?? undefined,
      stateSnapshot: updatedSnapshot,
      voices: activeWorld.voices,
      ...(patch.characterVoicePatch
        ? { characters: activeWorld.characters }
        : {}),
      updatedAt,
    };
  }

  async deleteStory(id: string, userId?: string): Promise<boolean> {
    let query = this.client.from("stories").delete().eq("id", id);
    if (userId) query = query.eq("user_id", userId);
    const { error } = await query;
    if (error) throw new Error(`Supabase deleteStory failed: ${error.message}`);
    return true;
  }

  async getProfile(userId: string): Promise<UserProfileRecord | null> {
    const { data, error } = await this.client
      .from("user_profiles")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) {
      throw new Error(`Supabase getProfile failed: ${error.message}`);
    }
    if (!data) return null;
    const row = data as {
      user_id: string;
      display_name: string;
      default_model_config: ModelConfig | null;
      encrypted_api_keys: string | null;
      updated_at: string;
    };
    return {
      userId: row.user_id,
      displayName: row.display_name ?? "",
      defaultModelConfig: row.default_model_config ?? null,
      apiKeys: decryptApiKeys(row.encrypted_api_keys),
      updatedAt: row.updated_at,
    };
  }

  async upsertProfile(
    userId: string,
    patch: ProfilePatch
  ): Promise<UserProfileRecord> {
    const existing = await this.getProfile(userId);
    const nextDisplayName =
      patch.displayName !== undefined
        ? patch.displayName.trim()
        : (existing?.displayName ?? "");
    const nextDefaultConfig =
      patch.defaultModelConfig !== undefined
        ? patch.defaultModelConfig
        : (existing?.defaultModelConfig ?? null);
    const nextApiKeys = mergeApiKeyBag(
      existing?.apiKeys ?? {},
      patch.setKeys,
      patch.clearKeys
    );
    const encrypted = encryptApiKeys(nextApiKeys);
    const updatedAt = new Date().toISOString();

    const { error } = await this.client.from("user_profiles").upsert(
      {
        user_id: userId,
        display_name: nextDisplayName,
        default_model_config: nextDefaultConfig,
        encrypted_api_keys: encrypted,
        updated_at: updatedAt,
      },
      { onConflict: "user_id" }
    );
    if (error) {
      throw new Error(`Supabase upsertProfile failed: ${error.message}`);
    }

    return {
      userId,
      displayName: nextDisplayName,
      defaultModelConfig: nextDefaultConfig,
      apiKeys: nextApiKeys,
      updatedAt,
    };
  }

  async recordUsageEvent(
    event: Omit<UsageEventRecord, "id" | "createdAt">
  ): Promise<void> {
    const { error } = await this.client.from("usage_events").insert({
      id: `u_${crypto.randomUUID()}`,
      user_id: event.userId ?? null,
      story_id: event.storyId ?? null,
      kind: event.kind,
      operation: event.operation,
      provider: event.provider,
      model: event.model,
      input_tokens: Math.max(0, Math.round(event.inputTokens)),
      output_tokens: Math.max(0, Math.round(event.outputTokens)),
      cached_input_tokens: Math.max(0, Math.round(event.cachedInputTokens)),
      reasoning_tokens: Math.max(0, Math.round(event.reasoningTokens)),
      characters: Math.max(0, Math.round(event.characters)),
      images: Math.max(0, Math.round(event.images)),
      cost_usd: Number.isFinite(event.costUsd) ? Math.max(0, event.costUsd) : 0,
      cost_source: event.costSource,
    });
    if (error) {
      throw new Error(`Supabase recordUsageEvent failed: ${error.message}`);
    }
  }

  async listUsageEvents(
    userId: string,
    options?: { storyId?: string; limit?: number }
  ): Promise<UsageEventRecord[]> {
    const limit = Math.min(Math.max(options?.limit ?? 1000, 1), 2000);
    let query = this.client
      .from("usage_events")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (options?.storyId) {
      query = query.eq("story_id", options.storyId);
    }
    const { data, error } = await query;
    if (error) {
      throw new Error(`Supabase listUsageEvents failed: ${error.message}`);
    }
    return ((data ?? []) as Array<{
      id: string;
      user_id: string | null;
      story_id: string | null;
      kind: UsageEventRecord["kind"];
      operation: string;
      provider: string;
      model: string;
      input_tokens: number;
      output_tokens: number;
      cached_input_tokens: number;
      reasoning_tokens: number;
      characters: number;
      images: number;
      cost_usd: number;
      cost_source: UsageEventRecord["costSource"];
      created_at: string;
    }>).map((row) => ({
      id: row.id,
      userId: row.user_id ?? undefined,
      storyId: row.story_id,
      kind: row.kind,
      operation: row.operation ?? "",
      provider: row.provider,
      model: row.model ?? "",
      inputTokens: Number(row.input_tokens ?? 0),
      outputTokens: Number(row.output_tokens ?? 0),
      cachedInputTokens: Number(row.cached_input_tokens ?? 0),
      reasoningTokens: Number(row.reasoning_tokens ?? 0),
      characters: Number(row.characters ?? 0),
      images: Number(row.images ?? 0),
      costUsd: Number(row.cost_usd ?? 0),
      costSource: row.cost_source ?? "estimated",
      createdAt: row.created_at,
    }));
  }

  async clearUsageEvents(userId: string, storyId?: string): Promise<void> {
    let query = this.client
      .from("usage_events")
      .delete()
      .eq("user_id", userId);
    if (storyId) {
      query = query.eq("story_id", storyId);
    }
    const { error } = await query;
    if (error) {
      throw new Error(`Supabase clearUsageEvents failed: ${error.message}`);
    }
  }

  async discardOpeningAssets(storyId: string, keys: string[]): Promise<void> {
    const paths = keys.map((key) => `${storyId}/${safeAssetName(key)}`);
    const { error } = await this.client.storage.from(ASSET_BUCKET).remove(paths);
    if (error) throw new Error(`Opening artwork cleanup failed: ${error.message}`);
  }

  async saveAsset(
    storyId: string,
    key: string,
    buffer: Buffer,
    contentType: string
  ): Promise<string> {
    const safeKey = safeAssetName(key);
    const storagePath = `${storyId}/${safeKey}`;

    const { error } = await this.client.storage
      .from(ASSET_BUCKET)
      .upload(storagePath, buffer, {
        contentType,
        upsert: true,
        cacheControl: "31536000",
      });

    if (error) {
      // Fallback gracefully to data URI if the storage bucket hasn't been created yet.
      return `data:${contentType};base64,${buffer.toString("base64")}`;
    }

    const { data } = this.client.storage
      .from(ASSET_BUCKET)
      .getPublicUrl(storagePath);

    if (!storyId.startsWith("preview-")) {
      await this.client.from("story_assets").upsert({
        id: `${storyId}:${safeKey}`,
        story_id: storyId,
        asset_key: safeKey,
        url: data.publicUrl,
        content_type: contentType,
      });
    }

    return data.publicUrl;
  }
}
