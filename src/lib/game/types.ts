export type Expression =
  | "neutral"
  | "warm"
  | "tense"
  | "shocked"
  | "amused"
  | "guarded";

export type SceneMood =
  | "tense"
  | "calm"
  | "mysterious"
  | "warm"
  | "danger"
  | "melancholy";

export type TextProviderId =
  | "mock"
  | "google"
  | "anthropic"
  | "openai"
  | "openrouter"
  | "runware"
  | "custom";

export type ImageProviderId =
  | "mock"
  | "google"
  | "openai"
  | "fal"
  | "runware"
  | "openrouter"
  | "custom";

export type VoiceProviderId =
  | "off"
  | "elevenlabs"
  | "fish"
  | "google"
  | "deepinfra"
  | "custom";

export type VoiceScope = "all" | "dialogue-only" | "narration-only";

export type VoiceGender = "female" | "male" | "androgynous";

export type VoiceAge = "young" | "adult" | "middle" | "older";

export interface CharacterVoiceProfile {
  gender: VoiceGender;
  age: VoiceAge;
  timbre: string;
}

export type ReasoningEffort =
  | "default"
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export type PresentationMode = "framed-card" | "vn-sprite";

export type DialogueLayout = "disco-tape" | "sleeper-feed" | "bottom-stage";

export type VisualTheme = "hybrid" | "disco-noir" | "scifi-hud";

export type InnerVoiceStat = string;

export interface StoryVoice {
  id: string;
  name: string;
  persona: string;
  color: string;
  startingLevel: number;
  visualPrompt?: string;
  portraitUrl?: string;
}

export interface CustomVoiceInput {
  name: string;
  persona?: string;
  color?: string;
  startingLevel?: number;
  visualPrompt?: string;
  portraitUrl?: string;
}

export type InnerVoiceDifficulty =
  | "Trivial"
  | "Easy"
  | "Medium"
  | "Challenging"
  | "Hard"
  | "Legendary";

export type InnerVoiceOutcome = "Success" | "Failure";

export type EquipmentSlot =
  | "head"
  | "outerwear"
  | "outfit"
  | "accessory"
  | "leftHand"
  | "rightHand";

export interface OwnedItem {
  id: string;
  name: string;
  slot: EquipmentSlot;
  description: string;
  visualDetail: string;
  statBonuses?: Partial<Record<InnerVoiceStat, number>>;
  clueTags?: string[];
  source?: string;
}

export interface EquippableItemMeta {
  name: string;
  slot: EquipmentSlot;
  description: string;
  visualDetail: string;
  statBonuses?: Partial<Record<InnerVoiceStat, number>>;
  clueTags?: string[];
}

export interface EquippedLoadout {
  head?: string | null;
  outerwear?: string | null;
  outfit?: string | null;
  accessory?: string | null;
  leftHand?: string | null;
  rightHand?: string | null;
}

export interface ProtagonistTraits {
  pronouns?: string;
  age?: string;
  build?: string;
  skinTone?: string;
  hairStyle?: string;
  hairColor?: string;
  eyes?: string;
  facialFeature?: string;
  distinctiveMark?: string;
  posture?: string;
  background?: string;
  vice?: string;
  extraDetails?: string;
}

export interface ArtVibeCandidate {
  id: string;
  name: string;
  tagline: string;
  artStyle: string;
  palette: string[];
  imageUrl?: string;
  demoArtKey?: string;
}

export interface ProtagonistProfile {
  name: string;
  archetype: string;
  appearance: string;
  visualPrompt: string;
  traits?: ProtagonistTraits;
  bodyPortraitUrl?: string;
  bodyPortraitSignature?: string;
  portraitsBySignature?: Record<string, string>;
}

export interface InnerVoiceLine {
  stat: InnerVoiceStat;
  difficulty: InnerVoiceDifficulty;
  outcome: InnerVoiceOutcome;
  text: string;
}

export type ChoiceRisk = "low" | "medium" | "high";

export type CheckKind = "white" | "red";

export type CheckDifficultyLabel = "Easy" | "Medium" | "Challenging" | "Hard";

export interface ChoiceCheck {
  kind: CheckKind;
  stat: InnerVoiceStat;
  difficulty: number;
  difficultyLabel: CheckDifficultyLabel;
  /** Persistent identifier shared when the same obstacle reappears in a later scene. */
  obstacleId?: string;
  /** Explicit NPC target for social trust modifiers (`null` = explicitly non-social). */
  targetCharacterId?: string | null;
  /** Explicit kebab-case clue tags that unlock a failed retry or add evidence bonus. */
  relevantClueTags?: string[];
}

export interface CheckModifier {
  label: string;
  delta: number;
}

export interface CheckRollResult {
  kind: CheckKind;
  stat: InnerVoiceStat;
  difficulty: number;
  difficultyLabel: CheckDifficultyLabel;
  die1: number;
  die2: number;
  statValue: number;
  modifiers: CheckModifier[];
  totalBonus: number;
  total: number;
  oddsPercent: number;
  passed: boolean;
  critical: "success" | "failure" | null;
}

export interface FailureReflection {
  text: string;
  /** Omitted for the protagonist's own thoughts. */
  voiceId?: string;
}

export interface FailedWhiteCheckRecord {
  reflection?: FailureReflection;
  failedAtTurn: number;
  statAtFail: number;
  inventoryCountAtFail: number;
  /** `2` when recorded with explicit obstacle/clue/gear provenance (Sprint 3B+). */
  rulesVersion?: 2;
  attemptCount?: number;
  effectiveStatAtFail?: number;
  ownedItemIdsAtFail?: string[];
  relevantCluesAtFail?: string[];
  expectedClueTags?: string[];
}

export type PrimitiveFlagValue = boolean | string | number;

export interface ModelConfig {
  textProvider: TextProviderId;
  textModel: string;
  reasoningEffort?: ReasoningEffort;
  modelReasoningEfforts?: Record<string, ReasoningEffort>;
  enabledTextModels?: Partial<Record<TextProviderId, string[]>>;
  enabledImageModels?: Partial<Record<ImageProviderId, string[]>>;
  customBaseUrl?: string;
  imageProvider: ImageProviderId;
  imageModel: string;
  presentationMode: PresentationMode;
  dialogueLayout: DialogueLayout;
  visualTheme: VisualTheme;
  enableInnerVoices: boolean;
  enableSkillChecks: boolean;
  stepReveal: boolean;
  showLookaheadPips: boolean;
  mockLatencyMs: number;
  enableVoiceNarration: boolean;
  voiceProvider: VoiceProviderId;
  voiceModel: string;
  voiceBaseUrl?: string;
  narratorVoiceId?: string;
  voiceScope: VoiceScope;
  voiceAutoPlay: boolean;
  innerVoicesUseNarrator: boolean;
}

export interface CharacterProfile {
  id: string;
  name: string;
  role: string;
  bio: string;
  visualPrompt: string;
  accentColor: string;
  portraits: Partial<Record<Expression, string>>;
  voiceId?: string;
  voiceProfile?: CharacterVoiceProfile;
  voiceAssignments?: Partial<Record<Exclude<VoiceProviderId, "off">, string>>;
}

export interface LocationProfile {
  id: string;
  name: string;
  description: string;
  visualPrompt: string;
  moodColor: string;
  imageUrl?: string;
}

export interface Choice {
  id: string;
  label: string;
  tone: string;
  hint?: string;
  risk?: ChoiceRisk;
  /**
   * Explicit check declaration:
   * - `ChoiceCheck`: explicit white/red check (always overrides `risk`)
   * - `null`: explicit no-roll (`checkKind: "none"`), survives JSON round-trips
   * - `undefined` (omitted): legacy save with no declaration; falls back to `risk`
   */
  check?: ChoiceCheck | null;
}

export interface DialogueLine {
  speakerId: string;
  expression: Expression;
  text: string;
}

export interface RelationshipDelta {
  characterId: string;
  delta: number;
  note?: string;
}

export interface FlagEntry {
  key: string;
  value: PrimitiveFlagValue;
}

export type StatDeltas = Record<string, number>;

export interface StatePatch {
  addInventory?: string[];
  removeInventory?: string[];
  addItems?: Array<Omit<OwnedItem, "id"> & { id?: string }>;
  removeItemIds?: string[];
  setFlags?: Record<string, PrimitiveFlagValue>;
  relationshipDeltas?: RelationshipDelta[];
  statDeltas?: StatDeltas;
  equipChanges?: Partial<EquippedLoadout>;
  itemDetails?: EquippableItemMeta[];
  conditionNote?: string;
}

export interface RelationshipState {
  score: number;
  note: string;
}

export interface GameState {
  turn: number;
  stats: Record<string, number>;
  inventory: string[];
  flags: Record<string, PrimitiveFlagValue>;
  relationships: Record<string, RelationshipState>;
  arcNotes: string[];
  failedWhiteChecks?: Record<string, FailedWhiteCheckRecord>;
  spentRedChecks?: Record<string, boolean>;
  /** Authoritative owned items with stable IDs (Sprint 3A+). Absent on pre-3A legacy saves. */
  items?: OwnedItem[];
  /** Authoritative slot -> OwnedItem.id mapping (Sprint 3A+). */
  equippedItemIds?: EquippedLoadout;
  /** Display-name mirror of equipped items kept for backward compatibility. */
  equipped?: EquippedLoadout;
  itemCatalog?: Record<string, EquippableItemMeta>;
  conditionNote?: string;
}

export interface BranchDiscoveries {
  characters?: Record<string, CharacterProfile>;
  locations?: Record<string, LocationProfile>;
  voices?: StoryVoice[];
}

export interface ArtCacheEntry {
  url: string;
  promptHash?: string;
}

export interface StoryArtCache {
  locations?: Record<string, ArtCacheEntry>;
  portraits?: Record<string, Partial<Record<Expression, ArtCacheEntry>>>;
  voices?: Record<string, ArtCacheEntry>;
}

export interface ActiveWorldView {
  characters: Record<string, CharacterProfile>;
  locations: Record<string, LocationProfile>;
  voices: StoryVoice[];
}

export type CommitMode = "advance" | "rewind";

export type CommitConflictReason =
  | "cursor_mismatch"
  | "parent_mismatch"
  | "uncommitted_rewind_target"
  | "stale_draft_revision"
  | "check_unavailable";

export type CommitNodeResult =
  | {
      status: "committed";
      wasDraft: boolean;
      currentNodeId: string;
      visitedNodeIds: string[];
      updatedAt: string;
      node: StoryNode;
      activeWorld: ActiveWorldView;
    }
  | {
      status: "conflict";
      reason: CommitConflictReason;
      currentNodeId: string;
      visitedNodeIds: string[];
      updatedAt: string;
    }
  | {
      status: "not_found";
    };

export interface StoryNode {
  id: string;
  parentNodeId: string | null;
  fromChoiceId: string | null;
  fromChoiceLabel: string | null;
  depth: number;
  sceneTitle: string;
  locationId: string;
  mood: SceneMood;
  narration: string;
  dialogue: DialogueLine[];
  innerVoices?: InnerVoiceLine[];
  choices: Choice[];
  checkResult?: CheckRollResult;
  statePatch: StatePatch;
  stateSnapshot: GameState;
  memorySummary: string;
  createdAt: string;
  generatedBy: string;
  /** `true` while speculative; `false` once committed. Absent on legacy pre-2A nodes. */
  isDraft?: boolean;
  committedAt?: string | null;
  /** Revision fingerprint of the parent node's gameplay state when this draft was generated. */
  parentStateRevision?: string;
  /** Characters, locations, and voices introduced on this branch node only. */
  discoveries?: BranchDiscoveries;
}

export interface Story {
  id: string;
  title: string;
  genre: string;
  premise: string;
  artStyle: string;
  createdAt: string;
  updatedAt: string;
  currentNodeId: string;
  rootNodeId: string;
  modelConfig: ModelConfig;
  voices?: StoryVoice[];
  protagonist?: ProtagonistProfile;
  characters: Record<string, CharacterProfile>;
  locations: Record<string, LocationProfile>;
  nodes: Record<string, StoryNode>;
  visitedNodeIds: string[];
  /** `2` when speculative branch discoveries are stored per node; absent/`1` on legacy saves. */
  branchProvenanceVersion?: number;
  /** Reusable painted art URLs indexed independently of story-knowledge visibility. */
  artCache?: StoryArtCache;
}

export interface StorySummary {
  id: string;
  title: string;
  genre: string;
  premise: string;
  artStyle: string;
  createdAt: string;
  updatedAt: string;
  currentNodeId: string;
  currentSceneTitle: string;
  currentTurn: number;
  nodeCount: number;
  coverImageUrl?: string;
  modelConfig: ModelConfig;
}

export interface AssetTarget {
  kind: "location" | "portrait" | "protagonist" | "voice";
  targetId: string;
  expression?: Expression;
  signature?: string;
  promptHash?: string;
}

export type AuthMode = "supabase-auth" | "passcode" | "none";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
}

export type ApiKeyProvider = keyof ApiKeyBag;

export type ApiKeyHints = Partial<Record<ApiKeyProvider, string>>;

export interface UserProfileRecord {
  userId: string;
  displayName: string;
  defaultModelConfig?: ModelConfig | null;
  apiKeys: ApiKeyBag;
  updatedAt: string;
}

export interface ServerStatus {
  backend: "supabase" | "local";
  authMode: AuthMode;
  authRequired: boolean;
  authenticated: boolean;
  user: AuthUser | null;
  configuredProviders: {
    google: boolean;
    anthropic: boolean;
    openai: boolean;
    openrouter: boolean;
    custom: boolean;
    fal: boolean;
    runware: boolean;
    elevenlabs: boolean;
    fish: boolean;
    deepinfra: boolean;
  };
  profileKeys: ApiKeyHints;
  defaultModelConfig: ModelConfig | null;
}

export interface ApiKeyBag {
  google?: string;
  anthropic?: string;
  openai?: string;
  openrouter?: string;
  custom?: string;
  fal?: string;
  runware?: string;
  elevenlabs?: string;
  fish?: string;
  deepinfra?: string;
}

export interface DiscoveredModel {
  id: string;
  label: string;
  note?: string;
  source: "live" | "preset";
  reasoningEfforts?: string[];
  reasoningDefault?: string;
  effortSource?: "provider-api" | "openrouter-catalog" | "sdk-table";
  contextLength?: number;
  maxOutputTokens?: number;
  abliterated?: boolean;
}

export interface ProviderDiscoveryResult {
  provider: ApiKeyProvider;
  ok: boolean;
  textModels: DiscoveredModel[];
  imageModels: DiscoveredModel[];
  voices?: DiscoveredModel[];
  error?: string;
  fetchedAt: string;
}

export type UsageKind = "text" | "image" | "voice";

export type UsageCostSource = "exact" | "estimated" | "free";

export interface UsageEventRecord {
  id: string;
  userId?: string;
  storyId?: string | null;
  kind: UsageKind;
  operation: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
  characters: number;
  images: number;
  costUsd: number;
  costSource: UsageCostSource;
  createdAt: string;
}

export interface UsageBucketSummary {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
  characters: number;
  images: number;
  costUsd: number;
  exactCostUsd: number;
  estimatedCostUsd: number;
}

export interface UsageModelBreakdown extends UsageBucketSummary {
  provider: string;
  model: string;
  kind: UsageKind;
}

export interface UsageStoryBreakdown extends UsageBucketSummary {
  storyId: string;
  storyTitle: string;
}

export interface UsageSummaryResponse {
  today: UsageBucketSummary;
  thisMonth: UsageBucketSummary;
  allTime: UsageBucketSummary;
  byKind: Record<UsageKind, UsageBucketSummary>;
  byModel: UsageModelBreakdown[];
  byStory: UsageStoryBreakdown[];
  recent: UsageEventRecord[];
  storyTotal?: UsageBucketSummary;
}

export type StartingRelationship =
  | "devoted"
  | "ally"
  | "stranger"
  | "complicated"
  | "rival";

export type WorldPacing = "slow-burn" | "balanced" | "tight-thriller";

export type WorldDarkness =
  | "grounded"
  | "gritty-noir"
  | "bleak"
  | "mature-unfiltered";

export type WorldProseStyle =
  | "literary-disco"
  | "cinematic"
  | "spare-pulp"
  | "poetic";

export type WorldOpeningStyle =
  | "in-media-res"
  | "quiet-arrival"
  | "interrogation"
  | "waking-lost";

export interface WorldToneDials {
  pacing: WorldPacing;
  darkness: WorldDarkness;
  proseStyle: WorldProseStyle;
  openingStyle: WorldOpeningStyle;
}

export type CastMode = "gm-auto" | "custom";

export interface SessionZeroMessage {
  role: "user" | "gm";
  text: string;
  patchSummary?: string;
}

export interface WorldSeedOption {
  id: string;
  title: string;
  genre: string;
  pitch: string;
  openingHook: string;
  locationName: string;
  locationDescription: string;
  locationVisualPrompt: string;
  moodColor: string;
  artStyle: string;
  toneDials: WorldToneDials;
  directorNotes?: string;
}

export interface CharacterConceptOption {
  id: string;
  name: string;
  archetype: string;
  flaw: string;
  appearance: string;
  visualPrompt: string;
  traits?: ProtagonistTraits;
  conditionNote: string;
  goalOrSecret: string;
  startingEquipped: Partial<EquippedLoadout>;
  voices: StoryVoice[];
}

export interface StoryCastSeed {
  id?: string;
  name: string;
  role?: string;
  bio?: string;
  visualPrompt?: string;
  accentColor?: string;
  relationship?: StartingRelationship;
}

export interface StoryProtagonistSeed {
  name?: string;
  archetype?: string;
  flaw?: string;
  appearance?: string;
  visualPrompt?: string;
  traits?: ProtagonistTraits;
  conditionNote?: string;
  goalOrSecret?: string;
  startingGear?: string[];
  startingEquipped?: Partial<EquippedLoadout>;
}

export interface StoryBlueprint {
  openingHook: string;
  directorNotes?: string;
  toneDials?: WorldToneDials;
  castMode?: CastMode;
  location: {
    id: string;
    name: string;
    description: string;
    visualPrompt: string;
    moodColor: string;
  };
  protagonist: {
    name: string;
    archetype: string;
    flaw?: string;
    appearance: string;
    visualPrompt: string;
    traits?: ProtagonistTraits;
    conditionNote: string;
    goalOrSecret?: string;
    startingGear: string[];
    startingEquipped?: Partial<EquippedLoadout>;
  };
  cast: Array<{
    id: string;
    name: string;
    role: string;
    bio: string;
    visualPrompt: string;
    accentColor: string;
    relationship: StartingRelationship;
  }>;
  voices: StoryVoice[];
  gmQuestions: Array<{ question: string; suggestion: string }>;
  previewProtagonistUrl?: string;
  previewLocationUrl?: string;
}
