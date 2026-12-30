import type {
  ApiKeyBag,
  ApiKeyProvider,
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
  upsertNodeAndRegistries(
    storyId: string,
    node: StoryNode,
    newCharacters?: Record<string, CharacterProfile>,
    newLocations?: Record<string, LocationProfile>,
    options?: { replaceExisting?: boolean },
    userId?: string,
    newVoices?: StoryVoice[]
  ): Promise<StoryNode | null>;
  updateCursor(
    storyId: string,
    nodeId: string,
    userId?: string
  ): Promise<{ currentNodeId: string; visitedNodeIds: string[]; updatedAt: string } | null>;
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
  saveAsset(
    storyId: string,
    key: string,
    buffer: Buffer,
    contentType: string
  ): Promise<string>;
}
