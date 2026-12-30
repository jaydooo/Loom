import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import {
  decryptApiKeys,
  encryptApiKeys,
  mergeApiKeyBag,
} from "../crypto/vault";
import { resolveProtagonist } from "../game/protagonist";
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

function getDefaultDataRoot(): string {
  return (
    process.env.LOOM_DATA_DIR?.trim() || path.join(process.cwd(), ".loom-data")
  );
}

function sanitizeId(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!clean) {
    throw new Error("Invalid identifier.");
  }
  return clean;
}

// Per-store-and-story async mutex so concurrent Depth-1 prefetch writes merge safely.
const storyLocks = new Map<string, Promise<unknown>>();

async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = storyLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => gate);
  storyLocks.set(key, chained);

  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (storyLocks.get(key) === chained) {
      storyLocks.delete(key);
    }
  }
}

interface StoredLocalProfile {
  userId: string;
  displayName: string;
  defaultModelConfig: ModelConfig | null;
  encryptedApiKeys: string | null;
  updatedAt: string;
}

export class LocalFileStoryStore implements StoryStore {
  readonly backend = "local" as const;
  private readonly dataRoot: string;
  private readonly storiesDir: string;
  private readonly assetsDir: string;
  private readonly profilesDir: string;
  private readonly usageDir: string;

  constructor(dataRoot?: string) {
    this.dataRoot = path.resolve(dataRoot?.trim() || getDefaultDataRoot());
    this.storiesDir = path.join(this.dataRoot, "stories");
    this.assetsDir = path.join(this.dataRoot, "assets");
    this.profilesDir = path.join(this.dataRoot, "profiles");
    this.usageDir = path.join(this.dataRoot, "usage");
  }

  private storyPath(id: string): string {
    return path.join(this.storiesDir, `${sanitizeId(id)}.json`);
  }

  private usagePath(userId: string): string {
    return path.join(this.usageDir, `${sanitizeId(userId)}.json`);
  }

  private profilePath(userId: string): string {
    return path.join(this.profilesDir, `${sanitizeId(userId)}.json`);
  }

  private withStoryLock<T>(storyId: string, fn: () => Promise<T>): Promise<T> {
    return withLock(`${this.dataRoot}::${sanitizeId(storyId)}`, fn);
  }

  private async ensureDirs(): Promise<void> {
    await fs.mkdir(this.storiesDir, { recursive: true });
    await fs.mkdir(this.assetsDir, { recursive: true });
    await fs.mkdir(this.profilesDir, { recursive: true });
    await fs.mkdir(this.usageDir, { recursive: true });
  }

  private async readUsageList(userId: string): Promise<UsageEventRecord[]> {
    try {
      const raw = await fs.readFile(this.usagePath(userId), "utf8");
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as UsageEventRecord[]) : [];
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  private async readStoryRaw(id: string): Promise<Story | null> {
    try {
      const raw = await fs.readFile(this.storyPath(id), "utf8");
      return JSON.parse(raw) as Story;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return null;
      throw err;
    }
  }

  private async writeStoryAtomic(story: Story): Promise<void> {
    await this.ensureDirs();
    const target = this.storyPath(story.id);
    const temp = `${target}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temp, JSON.stringify(story, null, 2), "utf8");
    await fs.rename(temp, target);
  }

  async listStories(_userId?: string): Promise<StorySummary[]> {
    await this.ensureDirs();
    const files = await fs.readdir(this.storiesDir);
    const summaries: StorySummary[] = [];

    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const id = file.slice(0, -5);
      const story = await this.readStoryRaw(id);
      if (!story) continue;
      const current = story.nodes[story.currentNodeId] ?? story.nodes[story.rootNodeId];
      const coverLocation = current ? story.locations[current.locationId] : undefined;
      summaries.push({
        id: story.id,
        title: story.title,
        genre: story.genre,
        premise: story.premise,
        artStyle: story.artStyle,
        createdAt: story.createdAt,
        updatedAt: story.updatedAt,
        currentNodeId: story.currentNodeId,
        currentSceneTitle: current?.sceneTitle ?? "Prologue",
        currentTurn: current ? current.depth + 1 : 1,
        nodeCount: Object.keys(story.nodes).length,
        coverImageUrl: coverLocation?.imageUrl,
        modelConfig: story.modelConfig,
      });
    }

    return summaries.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }

  async getStory(id: string, _userId?: string): Promise<Story | null> {
    await this.ensureDirs();
    return this.readStoryRaw(id);
  }

  async createStory(story: Story, _userId?: string): Promise<Story> {
    return this.withStoryLock(story.id, async () => {
      await this.writeStoryAtomic(story);
      return story;
    });
  }

  async upsertNodeAndRegistries(
    storyId: string,
    node: StoryNode,
    newCharacters?: Record<string, CharacterProfile>,
    newLocations?: Record<string, LocationProfile>,
    options?: { replaceExisting?: boolean },
    _userId?: string,
    newVoices?: StoryVoice[]
  ): Promise<StoryNode | null> {
    return this.withStoryLock(storyId, async () => {
      const story = await this.readStoryRaw(storyId);
      if (!story) return null;

      let nodeToSave = node;
      if (node.parentNodeId && node.fromChoiceId) {
        const existing = Object.values(story.nodes).find(
          (candidate) =>
            candidate.parentNodeId === node.parentNodeId &&
            candidate.fromChoiceId === node.fromChoiceId
        );
        if (existing) {
          if (!options?.replaceExisting) return existing;
          // Preserve existing branch ID when regenerating so references/cursors stay clean.
          nodeToSave = { ...node, id: existing.id };
        }
      }

      story.nodes[nodeToSave.id] = nodeToSave;

      if (newCharacters) {
        for (const [charId, profile] of Object.entries(newCharacters)) {
          if (!story.characters[charId]) {
            story.characters[charId] = profile;
          }
        }
      }

      if (newLocations) {
        for (const [locId, profile] of Object.entries(newLocations)) {
          if (!story.locations[locId]) {
            story.locations[locId] = profile;
          }
        }
      }

      if (newVoices && newVoices.length > 0 && Array.isArray(story.voices)) {
        const seenIds = new Set(story.voices.map((v) => v.id));
        for (const nv of newVoices) {
          if (!seenIds.has(nv.id) && story.voices.length < 10) {
            story.voices.push(nv);
            seenIds.add(nv.id);
          }
        }
      }

      story.updatedAt = new Date().toISOString();
      await this.writeStoryAtomic(story);
      return nodeToSave;
    });
  }

  async updateCursor(
    storyId: string,
    nodeId: string,
    _userId?: string
  ): Promise<{ currentNodeId: string; visitedNodeIds: string[]; updatedAt: string } | null> {
    return this.withStoryLock(storyId, async () => {
      const story = await this.readStoryRaw(storyId);
      if (!story || !story.nodes[nodeId]) return null;

      story.currentNodeId = nodeId;
      if (!story.visitedNodeIds.includes(nodeId)) {
        story.visitedNodeIds.push(nodeId);
      }
      story.updatedAt = new Date().toISOString();
      await this.writeStoryAtomic(story);

      return {
        currentNodeId: story.currentNodeId,
        visitedNodeIds: story.visitedNodeIds,
        updatedAt: story.updatedAt,
      };
    });
  }

  async updateModelConfig(
    storyId: string,
    modelConfig: ModelConfig,
    _userId?: string
  ): Promise<ModelConfig | null> {
    return this.withStoryLock(storyId, async () => {
      const story = await this.readStoryRaw(storyId);
      if (!story) return null;

      story.modelConfig = modelConfig;
      story.updatedAt = new Date().toISOString();
      await this.writeStoryAtomic(story);
      return story.modelConfig;
    });
  }

  async updateAssetUrl(
    storyId: string,
    target: AssetTarget,
    url: string,
    _userId?: string
  ): Promise<boolean> {
    return this.withStoryLock(storyId, async () => {
      const story = await this.readStoryRaw(storyId);
      if (!story) return false;

      if (target.kind === "location") {
        const loc = story.locations[target.targetId];
        if (!loc) return false;
        loc.imageUrl = url;
      } else if (target.kind === "voice") {
        const voices = resolveStoryVoices(story);
        const idx = voices.findIndex((v) => v.id === target.targetId);
        if (idx === -1) return false;
        story.voices = voices.map((v, i) =>
          i === idx ? { ...v, portraitUrl: url } : v
        );
      } else if (target.kind === "protagonist") {
        const base = resolveProtagonist(story);
        const sig = target.signature ?? base.bodyPortraitSignature ?? "default";
        story.protagonist = {
          ...base,
          bodyPortraitUrl: url,
          bodyPortraitSignature: sig,
          portraitsBySignature: {
            ...(base.portraitsBySignature ?? {}),
            [sig]: url,
          },
        };
      } else {
        const char = story.characters[target.targetId];
        if (!char || !target.expression) return false;
        char.portraits[target.expression] = url;
      }

      story.updatedAt = new Date().toISOString();
      await this.writeStoryAtomic(story);
      return true;
    });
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
    _userId?: string
  ): Promise<{
    protagonist?: ProtagonistProfile;
    stateSnapshot?: GameState;
    voices?: StoryVoice[];
    characters?: Record<string, CharacterProfile>;
    updatedAt: string;
  } | null> {
    return this.withStoryLock(storyId, async () => {
      const story = await this.readStoryRaw(storyId);
      if (!story) return null;

      if (patch.protagonist) {
        const current = resolveProtagonist(story);
        story.protagonist = {
          ...current,
          ...patch.protagonist,
          bodyPortraitUrl:
            patch.protagonist.bodyPortraitUrl ?? current.bodyPortraitUrl,
          bodyPortraitSignature:
            patch.protagonist.bodyPortraitSignature ??
            current.bodyPortraitSignature,
          portraitsBySignature: {
            ...(current.portraitsBySignature ?? {}),
            ...(patch.protagonist.portraitsBySignature ?? {}),
          },
        };
      }

      if (patch.voices) {
        story.voices = patch.voices;
      }

      if (patch.characterVoicePatch) {
        const { characterId, provider, voiceId, voiceProfile } =
          patch.characterVoicePatch;
        const char = story.characters[characterId];
        if (char) {
          story.characters[characterId] = {
            ...char,
            voiceAssignments: {
              ...(char.voiceAssignments ?? {}),
              [provider]: voiceId,
            },
            ...(voiceProfile ? { voiceProfile } : {}),
          };
        }
      }

      let updatedSnapshot: GameState | undefined;
      if (patch.equipped || patch.itemCatalog || patch.addInventory || patch.voices) {
        const targetId = patch.nodeId ?? story.currentNodeId;
        const node = story.nodes[targetId];
        if (node) {
          const invSet = new Set(node.stateSnapshot.inventory);
          for (const item of patch.addInventory ?? []) {
            if (item.trim()) invSet.add(item.trim());
          }
          if (patch.equipped) {
            for (const val of Object.values(patch.equipped)) {
              if (val && val.trim()) invSet.add(val.trim());
            }
          }
          const nextStats: Record<string, number> = {
            ...(node.stateSnapshot.stats ?? {}),
          };
          if (patch.voices) {
            for (const v of patch.voices) {
              if (typeof nextStats[v.id] !== "number") {
                nextStats[v.id] = v.startingLevel;
              }
            }
          }
          node.stateSnapshot = {
            ...node.stateSnapshot,
            stats: nextStats,
            inventory: Array.from(invSet),
            ...(patch.equipped ? { equipped: patch.equipped } : {}),
            ...(patch.itemCatalog
              ? {
                  itemCatalog: {
                    ...(node.stateSnapshot.itemCatalog ?? {}),
                    ...patch.itemCatalog,
                  },
                }
              : {}),
          };
          updatedSnapshot = node.stateSnapshot;
        }
      }

      story.updatedAt = new Date().toISOString();
      await this.writeStoryAtomic(story);
      return {
        protagonist: story.protagonist,
        stateSnapshot: updatedSnapshot,
        voices: story.voices,
        ...(patch.characterVoicePatch ? { characters: story.characters } : {}),
        updatedAt: story.updatedAt,
      };
    });
  }

  async deleteStory(id: string, _userId?: string): Promise<boolean> {
    return this.withStoryLock(id, async () => {
      let deleted = false;
      try {
        await fs.unlink(this.storyPath(id));
        deleted = true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      }
      const assetDir = path.join(this.assetsDir, sanitizeId(id));
      await fs.rm(assetDir, { recursive: true, force: true });
      return deleted;
    });
  }

  async getProfile(userId: string): Promise<UserProfileRecord | null> {
    await this.ensureDirs();
    try {
      const raw = await fs.readFile(this.profilePath(userId), "utf8");
      const parsed = JSON.parse(raw) as StoredLocalProfile;
      return {
        userId: parsed.userId,
        displayName: parsed.displayName ?? "",
        defaultModelConfig: parsed.defaultModelConfig ?? null,
        apiKeys: decryptApiKeys(parsed.encryptedApiKeys),
        updatedAt: parsed.updatedAt,
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async upsertProfile(
    userId: string,
    patch: ProfilePatch
  ): Promise<UserProfileRecord> {
    await this.ensureDirs();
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
    const updatedAt = new Date().toISOString();
    const stored: StoredLocalProfile = {
      userId,
      displayName: nextDisplayName,
      defaultModelConfig: nextDefaultConfig,
      encryptedApiKeys: encryptApiKeys(nextApiKeys),
      updatedAt,
    };
    const target = this.profilePath(userId);
    const temp = `${target}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temp, JSON.stringify(stored, null, 2), "utf8");
    await fs.rename(temp, target);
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
    const userId = event.userId || "local-user";
    await this.withStoryLock(`usage_${userId}`, async () => {
      await this.ensureDirs();
      const existing = await this.readUsageList(userId);
      const next: UsageEventRecord = {
        ...event,
        userId,
        id: `u_${crypto.randomUUID()}`,
        createdAt: new Date().toISOString(),
      };
      const merged = [next, ...existing].slice(0, 2000);
      const target = this.usagePath(userId);
      const temp = `${target}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(temp, JSON.stringify(merged, null, 2), "utf8");
      await fs.rename(temp, target);
    });
  }

  async listUsageEvents(
    userId: string,
    options?: { storyId?: string; limit?: number }
  ): Promise<UsageEventRecord[]> {
    await this.ensureDirs();
    const list = await this.readUsageList(userId);
    const filtered = options?.storyId
      ? list.filter((e) => e.storyId === options.storyId)
      : list;
    filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const limit = Math.min(Math.max(options?.limit ?? 1000, 1), 2000);
    return filtered.slice(0, limit);
  }

  async clearUsageEvents(userId: string, storyId?: string): Promise<void> {
    await this.withStoryLock(`usage_${userId}`, async () => {
      await this.ensureDirs();
      const target = this.usagePath(userId);
      if (!storyId) {
        try {
          await fs.unlink(target);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
        }
        return;
      }
      const existing = await this.readUsageList(userId);
      const remaining = existing.filter((e) => e.storyId !== storyId);
      const temp = `${target}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(temp, JSON.stringify(remaining, null, 2), "utf8");
      await fs.rename(temp, target);
    });
  }

  async saveAsset(
    storyId: string,
    key: string,
    buffer: Buffer,
    _contentType: string
  ): Promise<string> {
    const safeStoryId = sanitizeId(storyId);
    const safeKey = path.basename(key).replace(/[^a-zA-Z0-9._-]/g, "_");
    const dir = path.join(this.assetsDir, safeStoryId);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, safeKey), buffer);
    return `/api/assets/${safeStoryId}/${safeKey}`;
  }
}

export function getLocalAssetPath(
  storyId: string,
  filename: string,
  dataRoot?: string
): string | null {
  const safeStoryId = storyId.replace(/[^a-zA-Z0-9_-]/g, "");
  const safeFile = path.basename(filename);
  if (!safeStoryId || safeStoryId !== storyId || safeFile !== filename) {
    return null;
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(safeFile)) {
    return null;
  }
  const assetsDir = path.resolve(dataRoot?.trim() || getDefaultDataRoot(), "assets");
  const resolved = path.resolve(assetsDir, safeStoryId, safeFile);
  if (!resolved.startsWith(assetsDir + path.sep)) {
    return null;
  }
  return resolved;
}
