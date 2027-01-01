import type {
  ApiKeyBag,
  ApiKeyProvider,
  AssetTarget,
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
  StoryNode,
  StorySummary,
  StoryVoice,
  UsageEventRecord,
  UserProfileRecord,
  VoiceProviderId,
} from "../game/types";

export interface ProfilePatch {
  displayName?: string;
  defaultModelConfig?: ModelConfig;
  setKeys?: ApiKeyBag;
  clearKeys?: ApiKeyProvider[];
}

export interface StoryStore {
  backend: "supabase" | "local";
  listStories(userId?: string): Promise<StorySummary[]>;
  getStory(id: string, userId?: string): Promise<Story | null>;
  createStory(story: Story, userId?: string): Promise<Story>;
  saveDraftNode(
    storyId: string,
    node: StoryNode,
    options?: { replaceExisting?: boolean; expectedParentRevision?: string },
    userId?: string
  ): Promise<StoryNode | null>;
  commitNode(
    storyId: string,
    params: {
      nodeId: string;
      mode: CommitMode;
      expectedParentNodeId?: string;
      expectedParentRevision?: string;
    },
    userId?: string
  ): Promise<CommitNodeResult>;
  updateModelConfig(
    storyId: string,
    modelConfig: ModelConfig,
    userId?: string
  ): Promise<ModelConfig | null>;
  updateAssetUrl(
    storyId: string,
    target: AssetTarget,
    url: string,
    userId?: string
  ): Promise<boolean>;
  updateCharacterState(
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
  } | null>;
  deleteStory(id: string, userId?: string): Promise<boolean>;
  getProfile(userId: string): Promise<UserProfileRecord | null>;
  upsertProfile(userId: string, patch: ProfilePatch): Promise<UserProfileRecord>;
  recordUsageEvent(
    event: Omit<UsageEventRecord, "id" | "createdAt">
  ): Promise<void>;
  listUsageEvents(
    userId: string,
    options?: { storyId?: string; limit?: number }
  ): Promise<UsageEventRecord[]>;
  clearUsageEvents(userId: string, storyId?: string): Promise<void>;
  discardOpeningAssets(storyId: string, keys: string[]): Promise<void>;
  saveAsset(
    storyId: string,
    key: string,
    buffer: Buffer,
    contentType: string
  ): Promise<string>;
}
