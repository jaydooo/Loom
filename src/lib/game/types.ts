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
  | "openrouter";

export type ImageProviderId = "mock" | "google" | "openai" | "fal";

export type PresentationMode = "framed-card" | "vn-sprite";

export type DialogueLayout = "disco-tape" | "sleeper-feed" | "bottom-stage";

export type VisualTheme = "hybrid" | "disco-noir" | "scifi-hud";

export type InnerVoiceStat = "insight" | "psyche" | "resolve" | "clout";

export type InnerVoiceDifficulty =
  | "Trivial"
  | "Easy"
  | "Medium"
  | "Challenging"
  | "Hard"
  | "Legendary";

export type InnerVoiceOutcome = "Success" | "Failure";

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

export interface FailedWhiteCheckRecord {
  failedAtTurn: number;
  statAtFail: number;
  inventoryCountAtFail: number;
}

export type PrimitiveFlagValue = boolean | string | number;

export interface ModelConfig {
  textProvider: TextProviderId;
  textModel: string;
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
}

export interface CharacterProfile {
  id: string;
  name: string;
  role: string;
  bio: string;
  visualPrompt: string;
  accentColor: string;
  portraits: Partial<Record<Expression, string>>;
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
  check?: ChoiceCheck;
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

export interface StatDeltas {
  resolve?: number;
  insight?: number;
  psyche?: number;
  clout?: number;
}

export interface StatePatch {
  addInventory?: string[];
  removeInventory?: string[];
  setFlags?: Record<string, PrimitiveFlagValue>;
  relationshipDeltas?: RelationshipDelta[];
  statDeltas?: StatDeltas;
}

export interface RelationshipState {
  score: number;
  note: string;
}

export interface GameState {
  turn: number;
  stats: {
    resolve: number;
    insight: number;
    psyche?: number;
    clout: number;
  };
  inventory: string[];
  flags: Record<string, PrimitiveFlagValue>;
  relationships: Record<string, RelationshipState>;
  arcNotes: string[];
  failedWhiteChecks?: Record<string, FailedWhiteCheckRecord>;
  spentRedChecks?: Record<string, boolean>;
}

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
  characters: Record<string, CharacterProfile>;
  locations: Record<string, LocationProfile>;
  nodes: Record<string, StoryNode>;
  visitedNodeIds: string[];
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
  kind: "location" | "portrait";
  targetId: string;
  expression?: Expression;
}

export interface ServerStatus {
  backend: "supabase" | "local";
  authRequired: boolean;
  authenticated: boolean;
  configuredProviders: {
    google: boolean;
    anthropic: boolean;
    openai: boolean;
    openrouter: boolean;
    fal: boolean;
  };
}

export interface ApiKeyBag {
  google?: string;
  anthropic?: string;
  openai?: string;
  openrouter?: string;
  fal?: string;
}
