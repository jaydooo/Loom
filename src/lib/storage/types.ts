import type {
  AssetTarget,
  CharacterProfile,
  EquippedLoadout,
  EquippableItemMeta,
  GameState,
  LocationProfile,
  ModelConfig,
  ProtagonistProfile,
  Story,
  StoryNode,
  StorySummary,
} from "../game/types";

export interface StoryStore {
  backend: "supabase" | "local";
  listStories(): Promise<StorySummary[]>;
  getStory(id: string): Promise<Story | null>;
  createStory(story: Story): Promise<Story>;
  upsertNodeAndRegistries(
    storyId: string,
    node: StoryNode,
    newCharacters?: Record<string, CharacterProfile>,
    newLocations?: Record<string, LocationProfile>,
    options?: { replaceExisting?: boolean }
  ): Promise<StoryNode | null>;
  updateCursor(
    storyId: string,
    nodeId: string
  ): Promise<{ currentNodeId: string; visitedNodeIds: string[]; updatedAt: string } | null>;
  updateModelConfig(
    storyId: string,
    modelConfig: ModelConfig
  ): Promise<ModelConfig | null>;
  updateAssetUrl(
    storyId: string,
    target: AssetTarget,
    url: string
  ): Promise<boolean>;
  updateCharacterState(
    storyId: string,
    patch: {
      protagonist?: ProtagonistProfile;
      nodeId?: string;
      equipped?: EquippedLoadout;
      itemCatalog?: Record<string, EquippableItemMeta>;
      addInventory?: string[];
    }
  ): Promise<{
    protagonist?: ProtagonistProfile;
    stateSnapshot?: GameState;
    updatedAt: string;
  } | null>;
  deleteStory(id: string): Promise<boolean>;
  saveAsset(
    storyId: string,
    key: string,
    buffer: Buffer,
    contentType: string
  ): Promise<string>;
}
