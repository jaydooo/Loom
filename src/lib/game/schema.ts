import { z } from "zod";

export const ExpressionSchema = z.enum([
  "neutral",
  "warm",
  "tense",
  "shocked",
  "amused",
  "guarded",
]);

export const SceneMoodSchema = z.enum([
  "tense",
  "calm",
  "mysterious",
  "warm",
  "danger",
  "melancholy",
]);

export const TextProviderIdSchema = z.enum([
  "mock",
  "google",
  "anthropic",
  "openai",
  "openrouter",
]);

export const ImageProviderIdSchema = z.enum(["mock", "google", "openai", "fal"]);

export const PresentationModeSchema = z.enum(["framed-card", "vn-sprite"]);

export const DialogueLayoutSchema = z.enum([
  "disco-tape",
  "sleeper-feed",
  "bottom-stage",
]);

export const VisualThemeSchema = z.enum(["hybrid", "disco-noir", "scifi-hud"]);

export const InnerVoiceStatSchema = z.enum([
  "insight",
  "psyche",
  "resolve",
  "clout",
]);

export const InnerVoiceDifficultySchema = z.enum([
  "Trivial",
  "Easy",
  "Medium",
  "Challenging",
  "Hard",
  "Legendary",
]);

export const InnerVoiceOutcomeSchema = z.enum(["Success", "Failure"]);

export const ModelConfigSchema = z.object({
  textProvider: TextProviderIdSchema,
  textModel: z.string().min(1).max(160),
  imageProvider: ImageProviderIdSchema,
  imageModel: z.string().min(1).max(160),
  presentationMode: PresentationModeSchema,
  dialogueLayout: DialogueLayoutSchema.default("disco-tape"),
  visualTheme: VisualThemeSchema.default("disco-noir"),
  enableInnerVoices: z.boolean().default(true),
  enableSkillChecks: z.boolean().default(true),
  stepReveal: z.boolean().default(true),
  showLookaheadPips: z.boolean(),
  mockLatencyMs: z.number().int().min(100).max(5000),
});

// Strict-JSON-safe LLM schemas (no .optional(), .default(), .regex(), .min(), or .max()
// so OpenAI strict structured outputs, Gemini, Claude, and OpenRouter all accept them cleanly).
export const LLMChoiceSchema = z.object({
  id: z.string().describe("Short kebab-case choice identifier."),
  label: z.string().describe("Punchy player choice text (under 15 words). Do not wrap the entire action in outer quotation marks."),
  tone: z.string().describe("Attribute or tone: insight, psyche, resolve, or clout."),
  hint: z.string().nullable().describe("Optional short mechanical hint, or null."),
  risk: z.enum(["low", "medium", "high"]).nullable().describe("Risk level, or null."),
  checkKind: z.enum(["none", "white", "red"]).describe("Skill check type: none, white (retryable), or red (one-shot irreversible)."),
  checkStat: InnerVoiceStatSchema.nullable().describe("Attribute rolled for the check, or null when checkKind is none."),
  checkDifficulty: z.enum(["Easy", "Medium", "Challenging", "Hard"]).nullable().describe("Target difficulty, or null when checkKind is none."),
});

export const LLMDialogueLineSchema = z.object({
  speakerId: z.string().describe("Existing character ID (or new character ID introduced in this beat)."),
  expression: ExpressionSchema,
  text: z.string().describe("Short spoken line (1–2 sentences)."),
});

export const LLMCharacterStubSchema = z.object({
  id: z.string().describe("Short kebab-case character ID."),
  name: z.string().describe("Display name."),
  role: z.string().describe("Brief role or title."),
  bio: z.string().describe("One-sentence bio."),
  visualPrompt: z.string().describe("Visual description for consistent portrait generation."),
  accentColor: z.string().describe("Hex accent color like #38bdf8."),
});

export const LLMLocationStubSchema = z.object({
  id: z.string().describe("Short kebab-case location ID."),
  name: z.string().describe("Location display name."),
  description: z.string().describe("One-sentence sensory description."),
  visualPrompt: z.string().describe("Visual description for wide 16:9 backdrop art."),
  moodColor: z.string().describe("Hex mood lighting color like #f59e0b."),
});

export const LLMStatePatchSchema = z.object({
  addInventory: z.array(z.string()).describe("Items gained this scene (empty array if none)."),
  removeInventory: z.array(z.string()).describe("Items lost or consumed (empty array if none)."),
  setFlags: z
    .array(
      z.object({
        key: z.string().describe("Snake_case story flag name."),
        value: z.string().describe("Flag value encoded as string."),
      })
    )
    .describe("Story flags to set or update (empty array if none)."),
  relationshipDeltas: z
    .array(
      z.object({
        characterId: z.string().describe("Character ID."),
        delta: z.number().describe("Integer change from -3 to 3."),
        note: z.string().nullable().describe("Short reason for shift, or null."),
      })
    )
    .describe("Relationship changes (empty array if none)."),
  statDeltas: z.object({
    resolve: z.number().describe("Integer change from -3 to 3 (0 if unchanged)."),
    insight: z.number().describe("Integer change from -3 to 3 (0 if unchanged)."),
    psyche: z.number().describe("Integer change from -3 to 3 (0 if unchanged)."),
    clout: z.number().describe("Integer change from -3 to 3 (0 if unchanged)."),
  }),
});

export const LLMInnerVoiceSchema = z.object({
  stat: InnerVoiceStatSchema.describe("Which inner faculty chimes in: insight, psyche, resolve, or clout."),
  difficulty: InnerVoiceDifficultySchema.describe("Passive check threshold."),
  outcome: InnerVoiceOutcomeSchema.describe("Whether the passive check succeeded or failed."),
  text: z.string().describe("One crisp, sharp Disco-Elysium-style inner-voice observation."),
});

export const OpeningBeatSchema = z.object({
  characters: z.array(LLMCharacterStubSchema).describe("2 distinct starting characters."),
  location: LLMLocationStubSchema.describe("Starting location."),
  sceneTitle: z.string().describe("Evocative short scene title."),
  mood: SceneMoodSchema,
  narration: z.string().describe("2–4 vivid sentences (55–95 words)."),
  dialogue: z.array(LLMDialogueLineSchema).describe("1–3 short spoken lines."),
  innerVoices: z.array(LLMInnerVoiceSchema).describe("1–2 brief passive stat interjections commenting on subtext or stakes."),
  choices: z.array(LLMChoiceSchema).describe("3 genuinely distinct opening choices."),
  statePatch: LLMStatePatchSchema,
  memorySummary: z.string().describe("One-sentence summary for chronicle memory."),
});

export const NextBeatSchema = z.object({
  sceneTitle: z.string().describe("Evocative short scene title."),
  locationId: z.string().describe("Existing locationId, or one introduced in newLocations."),
  mood: SceneMoodSchema,
  narration: z.string().describe("2–4 vivid sentences (55–95 words)."),
  dialogue: z.array(LLMDialogueLineSchema).describe("1–3 short spoken lines."),
  innerVoices: z.array(LLMInnerVoiceSchema).describe("1–2 brief passive stat interjections commenting on subtext or stakes."),
  choices: z.array(LLMChoiceSchema).describe("2–4 genuinely distinct choices."),
  statePatch: LLMStatePatchSchema,
  memorySummary: z.string().describe("One-sentence summary for chronicle memory."),
  newCharacters: z.array(LLMCharacterStubSchema).describe("Brand-new characters introduced this turn (usually empty)."),
  newLocations: z.array(LLMLocationStubSchema).describe("Brand-new locations introduced this turn (usually empty)."),
});

export const CreateStorySchema = z.object({
  title: z.string().min(1).max(100),
  genre: z.string().min(1).max(80),
  premise: z.string().min(10).max(1200),
  artStyle: z.string().min(1).max(360),
  modelConfig: ModelConfigSchema,
});

export const PrefetchSchema = z.object({
  parentNodeId: z.string().min(1).max(100),
  choiceId: z.string().min(1).max(100),
  modelConfig: ModelConfigSchema.optional(),
  force: z.boolean().optional(),
});

export const CommitSchema = z.object({
  nodeId: z.string().min(1).max(100),
});

export const GenerateAssetSchema = z.object({
  kind: z.enum(["location", "portrait"]),
  targetId: z.string().min(1).max(100),
  expression: ExpressionSchema.optional(),
  modelConfig: ModelConfigSchema.optional(),
  force: z.boolean().optional(),
});

export const PatchStorySchema = z.object({
  modelConfig: ModelConfigSchema,
});

export type LLMStatePatchInput = z.infer<typeof LLMStatePatchSchema>;
