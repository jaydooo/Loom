import crypto from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  decryptApiKeys,
  encryptApiKeys,
  mergeApiKeyBag,
} from "../crypto/vault";
import { buildDefaultProtagonist } from "../game/protagonist";
import { resolveStoryVoices } from "../game/voices";
import type {
  AssetTarget,
  CharacterProfile,
  CharacterVoiceProfile,
  EquippedLoadout,
  EquippableItemMeta,
  GameState,
  LocationProfile,
  ModelConfig,
  ProtagonistProfile,
  Story,
  StoryNode,
  StorySummary,
  StoryVoice,
  UsageEventRecord,
  UserProfileRecord,
  VoiceProviderId,
} from "../game/types";
import type { ProfilePatch, StoryStore } from "./types";

const ASSET_BUCKET = "loom-assets";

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
    created_at: node.createdAt,
  };
}

export class SupabaseStoryStore implements StoryStore {
  readonly backend = "supabase" as const;
  private client: SupabaseClient;

  constructor(url: string, key: string) {
    this.client = createClient(url, key, {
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
        .select("scene_title, depth, location_id")
        .eq("id", row.current_node_id)
        .maybeSingle();

      const { count } = await this.client
        .from("story_nodes")
        .select("id", { count: "exact", head: true })
        .eq("story_id", row.id);

      const locId = (currentNodeRow as { location_id?: string } | null)?.location_id;
      const loc = locId ? row.locations?.[locId] : undefined;

      summaries.push({
        id: row.id,
        title: row.title,
        genre: row.genre,
        premise: row.premise,
        artStyle: row.art_style,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        currentNodeId: row.current_node_id,
        currentSceneTitle:
          (currentNodeRow as { scene_title?: string } | null)?.scene_title ?? "Prologue",
        currentTurn:
          ((currentNodeRow as { depth?: number } | null)?.depth ?? 0) + 1,
        nodeCount: count ?? 1,
        coverImageUrl: loc?.imageUrl,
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

  async upsertNodeAndRegistries(
    storyId: string,
    node: StoryNode,
    newCharacters?: Record<string, CharacterProfile>,
    newLocations?: Record<string, LocationProfile>,
    options?: { replaceExisting?: boolean },
    userId?: string,
    newVoices?: StoryVoice[]
  ): Promise<StoryNode | null> {
    if (!(await this.verifyStoryOwner(storyId, userId))) {
      return null;
    }
    let nodeToSave = node;
    // Check existing branch first to guarantee idempotent concurrent prefetches or in-place replacement.
    if (node.parentNodeId && node.fromChoiceId) {
      const { data: existing } = await this.client
        .from("story_nodes")
        .select("*")
        .eq("story_id", storyId)
        .eq("parent_node_id", node.parentNodeId)
        .eq("from_choice_id", node.fromChoiceId)
        .maybeSingle();
      if (existing) {
        if (!options?.replaceExisting) {
          return rowToNode(existing as NodeRow);
        }
        nodeToSave = { ...node, id: (existing as NodeRow).id };
      }
    }

    const row = nodeToRow(storyId, nodeToSave);
    const { error: writeError } = options?.replaceExisting
      ? await this.client
          .from("story_nodes")
          .upsert(row, { onConflict: "id" })
      : await this.client.from("story_nodes").insert(row);

    if (writeError) {
      // Unique index collision from concurrent identical prefetch — fetch winner.
      if (!options?.replaceExisting && node.parentNodeId && node.fromChoiceId) {
        const { data: winner } = await this.client
          .from("story_nodes")
          .select("*")
          .eq("story_id", storyId)
          .eq("parent_node_id", node.parentNodeId)
          .eq("from_choice_id", node.fromChoiceId)
          .maybeSingle();
        if (winner) return rowToNode(winner as NodeRow);
      }
      throw new Error(`Supabase write node failed: ${writeError.message}`);
    }

    if (
      (newCharacters && Object.keys(newCharacters).length > 0) ||
      (newLocations && Object.keys(newLocations).length > 0) ||
      (newVoices && newVoices.length > 0)
    ) {
      const { data: storyRow } = await this.client
        .from("stories")
        .select("characters, locations, voices")
        .eq("id", storyId)
        .maybeSingle();

      if (storyRow) {
        const typed = storyRow as {
          characters: Record<string, CharacterProfile>;
          locations: Record<string, LocationProfile>;
          voices?: StoryVoice[] | null;
        };
        const mergedCharacters = {
          ...(newCharacters ?? {}),
          ...(typed.characters ?? {}),
        };
        const mergedLocations = {
          ...(newLocations ?? {}),
          ...(typed.locations ?? {}),
        };
        let mergedVoices = Array.isArray(typed.voices) ? [...typed.voices] : null;
        if (newVoices && newVoices.length > 0 && mergedVoices) {
          const seenIds = new Set(mergedVoices.map((v) => v.id));
          for (const nv of newVoices) {
            if (!seenIds.has(nv.id) && mergedVoices.length < 10) {
              mergedVoices.push(nv);
              seenIds.add(nv.id);
            }
          }
        }
        await this.client
          .from("stories")
          .update({
            characters: mergedCharacters,
            locations: mergedLocations,
            ...(mergedVoices ? { voices: mergedVoices } : {}),
            updated_at: new Date().toISOString(),
          })
          .eq("id", storyId);
      }
    } else {
      await this.client
        .from("stories")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", storyId);
    }

    return nodeToSave;
  }

  async updateCursor(
    storyId: string,
    nodeId: string,
    userId?: string
  ): Promise<{ currentNodeId: string; visitedNodeIds: string[]; updatedAt: string } | null> {
    let storyQuery = this.client
      .from("stories")
      .select("visited_node_ids")
      .eq("id", storyId);
    if (userId) storyQuery = storyQuery.eq("user_id", userId);
    const { data: storyRow } = await storyQuery.maybeSingle();
    if (!storyRow) return null;

    const { data: nodeExists } = await this.client
      .from("story_nodes")
      .select("id")
      .eq("story_id", storyId)
      .eq("id", nodeId)
      .maybeSingle();
    if (!nodeExists) return null;

    const visited = [
      ...((storyRow as { visited_node_ids: string[] }).visited_node_ids ?? []),
    ];
    if (!visited.includes(nodeId)) visited.push(nodeId);
    const updatedAt = new Date().toISOString();

    const { error } = await this.client
      .from("stories")
      .update({
        current_node_id: nodeId,
        visited_node_ids: visited,
        updated_at: updatedAt,
      })
      .eq("id", storyId);
    if (error) throw new Error(`Supabase updateCursor failed: ${error.message}`);

    return { currentNodeId: nodeId, visitedNodeIds: visited, updatedAt };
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
    let storyQuery = this.client
      .from("stories")
      .select("title, genre, protagonist, voices, characters, locations")
      .eq("id", storyId);
    if (userId) storyQuery = storyQuery.eq("user_id", userId);
    const { data: storyRow } = await storyQuery.maybeSingle();
    if (!storyRow) return false;

    const typed = storyRow as {
      title: string;
      genre: string;
      protagonist?: ProtagonistProfile | null;
      voices?: StoryVoice[] | null;
      characters: Record<string, CharacterProfile>;
      locations: Record<string, LocationProfile>;
    };

    if (target.kind === "location") {
      const loc = typed.locations[target.targetId];
      if (!loc) return false;
      loc.imageUrl = url;
      await this.client
        .from("stories")
        .update({ locations: typed.locations, updated_at: new Date().toISOString() })
        .eq("id", storyId);
      return true;
    }

    if (target.kind === "voice") {
      const voices = resolveStoryVoices(typed.voices ?? undefined);
      const idx = voices.findIndex((v) => v.id === target.targetId);
      if (idx === -1) return false;
      const nextVoices = voices.map((v, i) =>
        i === idx ? { ...v, portraitUrl: url } : v
      );
      await this.client
        .from("stories")
        .update({ voices: nextVoices, updated_at: new Date().toISOString() })
        .eq("id", storyId);
      return true;
    }

    if (target.kind === "protagonist") {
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

    const char = typed.characters[target.targetId];
    if (!char || !target.expression) return false;
    char.portraits[target.expression] = url;
    await this.client
      .from("stories")
      .update({ characters: typed.characters, updated_at: new Date().toISOString() })
      .eq("id", storyId);
    return true;
  }

  async updateCharacterState(
    storyId: string,
    patch: {
      protagonist?: ProtagonistProfile;
      nodeId?: string;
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
    let storyQuery = this.client
      .from("stories")
      .select("title, genre, current_node_id, protagonist, voices, characters")
      .eq("id", storyId);
    if (userId) storyQuery = storyQuery.eq("user_id", userId);
    const { data: storyRow } = await storyQuery.maybeSingle();
    if (!storyRow) return null;

    const typed = storyRow as {
      title: string;
      genre: string;
      current_node_id: string;
      protagonist?: ProtagonistProfile | null;
      voices?: StoryVoice[] | null;
      characters?: Record<string, CharacterProfile> | null;
    };

    const updatedAt = new Date().toISOString();
    let nextProtagonist: ProtagonistProfile | undefined;
    const storyUpdate: Record<string, unknown> = { updated_at: updatedAt };

    if (patch.protagonist) {
      const base =
        typed.protagonist ?? buildDefaultProtagonist(typed.title, typed.genre);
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
    }

    if (patch.voices) {
      storyUpdate.voices = patch.voices;
    }

    let nextCharacters: Record<string, CharacterProfile> | undefined;
    if (patch.characterVoicePatch) {
      const { characterId, provider, voiceId, voiceProfile } =
        patch.characterVoicePatch;
      const baseChars = { ...(typed.characters ?? {}) };
      const existingChar = baseChars[characterId];
      if (existingChar) {
        baseChars[characterId] = {
          ...existingChar,
          voiceAssignments: {
            ...(existingChar.voiceAssignments ?? {}),
            [provider]: voiceId,
          },
          ...(voiceProfile ? { voiceProfile } : {}),
        };
        nextCharacters = baseChars;
        storyUpdate.characters = nextCharacters;
      }
    }

    await this.client.from("stories").update(storyUpdate).eq("id", storyId);

    let updatedSnapshot: GameState | undefined;
    if (patch.equipped || patch.itemCatalog || patch.addInventory || patch.voices) {
      const targetId = patch.nodeId ?? typed.current_node_id;
      const { data: nodeRow } = await this.client
        .from("story_nodes")
        .select("state_snapshot")
        .eq("story_id", storyId)
        .eq("id", targetId)
        .maybeSingle();
      if (nodeRow) {
        const snapshot = (nodeRow as { state_snapshot: GameState }).state_snapshot;
        const invSet = new Set(snapshot.inventory ?? []);
        for (const item of patch.addInventory ?? []) {
          if (item.trim()) invSet.add(item.trim());
        }
        if (patch.equipped) {
          for (const val of Object.values(patch.equipped)) {
            if (val && val.trim()) invSet.add(val.trim());
          }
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
          inventory: Array.from(invSet),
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

    return {
      protagonist: nextProtagonist ?? typed.protagonist ?? undefined,
      stateSnapshot: updatedSnapshot,
      voices: patch.voices ?? typed.voices ?? undefined,
      ...(nextCharacters ? { characters: nextCharacters } : {}),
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

  async saveAsset(
    storyId: string,
    key: string,
    buffer: Buffer,
    contentType: string
  ): Promise<string> {
    const safeKey = key.replace(/[^a-zA-Z0-9._-]/g, "_");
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
