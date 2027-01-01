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
  "runware",
  "custom",
]);

export const ImageProviderIdSchema = z.enum([
  "mock",
  "google",
  "openai",
  "fal",
  "runware",
  "openrouter",
  "custom",
]);

export const VoiceProviderIdSchema = z.enum([
  "off",
  "elevenlabs",
  "fish",
  "google",
  "deepinfra",
  "custom",
]);

export const VoiceScopeSchema = z.enum([
  "all",
  "dialogue-only",
  "narration-only",
]);

export const VoiceGenderSchema = z.enum(["female", "male", "androgynous"]);

export const VoiceAgeSchema = z.enum(["young", "adult", "middle", "older"]);

export const ReasoningEffortSchema = z.enum([
  "default",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

export const PresentationModeSchema = z.enum(["framed-card", "vn-sprite"]);

export const DialogueLayoutSchema = z.enum([
  "disco-tape",
  "sleeper-feed",
  "bottom-stage",
]);

export const VisualThemeSchema = z.enum(["hybrid", "disco-noir", "scifi-hud"]);

export const LLMInnerVoiceStatSchema = z
  .string()
  .describe("Exact voice id from this story's inner voices list.");

export const StoryVoiceSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().trim().min(1).max(60),
  persona: z.string().trim().max(500),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  startingLevel: z.number().int().min(1).max(8),
  visualPrompt: z.string().trim().max(800).optional(),
  portraitUrl: z.string().max(2000000).optional(),
});

export const CustomVoiceInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  persona: z.string().trim().max(500).optional(),
  color: z.string().max(16).optional(),
  startingLevel: z.number().int().min(1).max(8).optional(),
  visualPrompt: z.string().trim().max(800).optional(),
  portraitUrl: z.string().max(2000000).optional(),
});

export const LLMStoryVoiceSchema = z.object({
  id: z.string().describe("Short kebab-case voice ID (e.g. tide-memory, half-light, cold-telemetry)."),
  name: z.string().describe("Evocative 1–3 word Disco-Elysium-style inner voice name grounded in the story premise."),
  persona: z.string().describe("One vivid sentence describing what this voice obsesses over and how it speaks."),
  color: z.string().describe("Distinct muted impasto hex color like #5cb6d4, #a578d6, #d05147, #d9a952, #7f9468."),
  startingLevel: z.number().describe("Starting integer level from 3 to 6."),
  visualPrompt: z.string().describe("15 to 30 word Disco-Elysium-inspired surrealist psychological portrait motif (fractured silhouette, anatomical metaphor, or symbolic apparition grounded in the story premise, rendered in this voice's signature color against dark obsidian ground; zero text/letters)."),
});

export const InnerVoiceDifficultySchema = z.enum([
  "Trivial",
  "Easy",
  "Medium",
  "Challenging",
  "Hard",
  "Legendary",
]);

export const InnerVoiceOutcomeSchema = z.enum(["Success", "Failure"]);

export const EquipmentSlotSchema = z.enum([
  "head",
  "outerwear",
  "outfit",
  "accessory",
  "leftHand",
  "rightHand",
]);

export const ModelConfigSchema = z.object({
  textProvider: TextProviderIdSchema,
  textModel: z.string().min(1).max(160),
  reasoningEffort: ReasoningEffortSchema.default("default"),
  modelReasoningEfforts: z
    .record(z.string().max(200), ReasoningEffortSchema)
    .optional(),
  enabledTextModels: z
    .record(z.string().max(40), z.array(z.string().min(1).max(160)).max(250))
    .optional(),
  enabledImageModels: z
    .record(z.string().max(40), z.array(z.string().min(1).max(160)).max(250))
    .optional(),
  customBaseUrl: z.string().max(400).optional(),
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
  enableVoiceNarration: z.boolean().default(false),
  voiceProvider: VoiceProviderIdSchema.default("off"),
  voiceModel: z.string().max(160).default(""),
  voiceBaseUrl: z.string().max(400).optional(),
  narratorVoiceId: z.string().max(160).optional(),
  voiceScope: VoiceScopeSchema.default("all"),
  voiceAutoPlay: z.boolean().default(true),
  innerVoicesUseNarrator: z.boolean().default(true),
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
  checkStat: LLMInnerVoiceStatSchema.nullable().describe("Voice ID rolled for the check, or null when checkKind is none."),
  checkDifficulty: z.enum(["Easy", "Medium", "Challenging", "Hard"]).nullable().describe("Target difficulty, or null when checkKind is none."),
  obstacleId: z.string().nullable().describe("Persistent kebab-case obstacle ID when this check targets a reusable challenge or may reappear later; otherwise null."),
  targetCharacterId: z.string().nullable().describe("Exact character ID addressed by a social check (or null if non-social or no specific NPC target)."),
  relevantClueTags: z.array(z.string()).describe("Explicit kebab-case clue tags that support this check or reopen a failed white check (empty array if none)."),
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
  voiceGender: VoiceGenderSchema.describe("Vocal gender register for voice casting: female, male, or androgynous."),
  voiceAge: VoiceAgeSchema.describe("Apparent vocal age: young (teens–20s), adult (30s), middle (40s–50s), or older (60+)."),
  voiceTimbre: z.string().describe("2 to 4 concise vocal descriptors such as 'gravelly raspy weathered', 'warm british calm', 'crisp sharp formal', or 'soft nervous'."),
});

export const LLMLocationStubSchema = z.object({
  id: z.string().describe("Short kebab-case location ID."),
  name: z.string().describe("Location display name."),
  description: z.string().describe("One-sentence sensory description."),
  visualPrompt: z.string().describe("Visual description for wide 16:9 backdrop art."),
  moodColor: z.string().describe("Hex mood lighting color like #f59e0b."),
});

export const LLMStartingEquipSchema = z.object({
  slot: EquipmentSlotSchema.describe("Equipment slot: head, outerwear, outfit, accessory, leftHand, or rightHand."),
  itemName: z.string().describe("Concise evocative item name."),
  description: z.string().describe("One crisp literary sentence describing the item."),
  visualDetail: z.string().describe("Concrete painter-ready visual description for full-body oil portrait."),
  bonusStat: LLMInnerVoiceStatSchema.nullable().describe("Voice ID boosted by +1 if any, or null."),
  bonusDelta: z.number().describe("Stat bonus integer (0 or 1)."),
  clueTags: z.array(z.string()).describe("Explicit kebab-case clue tags this item provides for checks/retries (empty array if ordinary gear)."),
});

export const LLMProtagonistStubSchema = z.object({
  name: z.string().describe("Protagonist display name or title."),
  archetype: z.string().describe("Short archetype/role label."),
  appearance: z.string().describe("1–2 vivid sentences describing face, hair, build, and bearing."),
  visualPrompt: z.string().describe("Concise visual prompt for full-body oil-painted character portrait."),
  conditionNote: z.string().describe("Short tactile status line describing physical state/mood."),
  startingEquipped: z.array(LLMStartingEquipSchema).describe("3 to 5 worn clothing pieces and held items visible on the full-body portrait."),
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
  statDeltas: z
    .array(
      z.object({
        stat: z.string().describe("Voice ID from this story's inner voices."),
        delta: z.number().describe("Integer change from -3 to 3."),
      })
    )
    .describe("Stat changes for this scene's voices (empty array if unchanged)."),
  equipChanges: z
    .array(
      z.object({
        slot: EquipmentSlotSchema,
        itemName: z.string().nullable().describe("Item name to wear/hold in this slot, or null to unequip."),
      })
    )
    .describe("Explicit attire or held-item slot changes this turn (empty array if unchanged)."),
  itemDetails: z
    .array(
      z.object({
        name: z.string().describe("Exact item name matching addInventory or equipChanges."),
        slot: EquipmentSlotSchema,
        description: z.string().describe("Short evocative item description."),
        visualDetail: z.string().describe("Painter-ready detail describing how it looks on the protagonist."),
        bonusStat: LLMInnerVoiceStatSchema.nullable().describe("Voice ID boosted by +1 if any, or null."),
        bonusDelta: z.number().describe("Stat bonus integer (0 or 1)."),
        clueTags: z.array(z.string()).describe("Explicit kebab-case clue tags this item provides for checks/retries (empty array if ordinary gear)."),
      })
    )
    .describe("Metadata for newly acquired or equipped items (empty array if none)."),
  conditionNote: z.string().nullable().describe("Updated tactile physical condition/demeanor line, or null if unchanged."),
});

export const LLMInnerVoiceSchema = z.object({
  stat: LLMInnerVoiceStatSchema.describe("Exact voice id from this story's inner voices that chimes in."),
  difficulty: InnerVoiceDifficultySchema.describe("Passive check threshold."),
  outcome: InnerVoiceOutcomeSchema.describe("Whether the passive check succeeded or failed."),
  text: z.string().describe("One crisp, sharp Disco-Elysium-style inner-voice observation in that voice's unique cadence."),
});

export const OpeningBeatSchema = z.object({
  voices: z.array(LLMStoryVoiceSchema).describe("3 to 6 distinct Disco-Elysium-style inner voices invented specifically for this story's genre, themes, and protagonist psychology."),
  protagonist: LLMProtagonistStubSchema.describe("The playable protagonist with physical appearance and starting attire/held items."),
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
  newVoices: z.array(LLMStoryVoiceSchema).describe("Optional newly awakened inner voice if a dramatic psychological shift occurs (almost always empty array; at most 1)."),
});

// Only requested on a failed repeatable roll. The game supplies the speaker.
export const FailedCheckBeatSchema = NextBeatSchema.extend({
  failureReflection: z.string().nullable().describe(
    "One short, in-character thought grounded in this setback, without attribution or markup. Null if there is nothing natural to add."
  ),
});

export const StartingRelationshipSchema = z.enum([
  "devoted",
  "ally",
  "stranger",
  "complicated",
  "rival",
]);

export const WorldPacingSchema = z.enum([
  "slow-burn",
  "balanced",
  "tight-thriller",
]);

export const WorldDarknessSchema = z.enum([
  "grounded",
  "gritty-noir",
  "bleak",
  "mature-unfiltered",
]);

export const WorldProseStyleSchema = z.enum([
  "literary-disco",
  "cinematic",
  "spare-pulp",
  "poetic",
]);

export const WorldOpeningStyleSchema = z.enum([
  "in-media-res",
  "quiet-arrival",
  "interrogation",
  "waking-lost",
]);

export const WorldToneDialsSchema = z.object({
  pacing: WorldPacingSchema,
  darkness: WorldDarknessSchema,
  proseStyle: WorldProseStyleSchema,
  openingStyle: WorldOpeningStyleSchema,
});

export const CastModeSchema = z.enum(["gm-auto", "custom"]);

export const EquippedLoadoutInputSchema = z.object({
  head: z.string().trim().max(160).nullable().optional(),
  outerwear: z.string().trim().max(160).nullable().optional(),
  outfit: z.string().trim().max(160).nullable().optional(),
  accessory: z.string().trim().max(160).nullable().optional(),
  leftHand: z.string().trim().max(160).nullable().optional(),
  rightHand: z.string().trim().max(160).nullable().optional(),
});

export const StoryCastSeedSchema = z.object({
  id: z.string().max(80).optional(),
  name: z.string().trim().min(1).max(120),
  role: z.string().trim().max(160).optional(),
  bio: z.string().trim().max(800).optional(),
  visualPrompt: z.string().trim().max(1000).optional(),
  accentColor: z.string().max(16).optional(),
  relationship: StartingRelationshipSchema.optional(),
});

export const ProtagonistTraitsSchema = z.object({
  pronouns: z.string().trim().max(120).optional(),
  age: z.string().trim().max(120).optional(),
  build: z.string().trim().max(120).optional(),
  skinTone: z.string().trim().max(120).optional(),
  hairStyle: z.string().trim().max(120).optional(),
  hairColor: z.string().trim().max(120).optional(),
  eyes: z.string().trim().max(120).optional(),
  facialFeature: z.string().trim().max(120).optional(),
  distinctiveMark: z.string().trim().max(120).optional(),
  posture: z.string().trim().max(120).optional(),
  background: z.string().trim().max(120).optional(),
  vice: z.string().trim().max(120).optional(),
  extraDetails: z.string().trim().max(260).optional(),
});

export const ArtVibeCandidateSchema = z.object({
  id: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(140),
  tagline: z.string().trim().min(1).max(500),
  artStyle: z.string().trim().min(1).max(1000),
  palette: z.array(z.string().max(16)).max(6),
  imageUrl: z.string().max(2000000).optional(),
  demoArtKey: z.string().max(60).optional(),
});

export const ArtVibesRequestSchema = z.object({
  title: z.string().trim().max(160),
  genre: z.string().trim().max(140),
  premise: z.string().trim().max(2500),
  locationName: z.string().trim().max(160).optional(),
  locationDescription: z.string().trim().max(1000).optional(),
  userNote: z.string().trim().max(1000).optional(),
  likedCandidate: ArtVibeCandidateSchema.optional(),
  count: z.number().int().min(1).max(4).optional(),
  modelConfig: ModelConfigSchema,
});

// Strict-JSON-safe Art Vibes schema (no .optional(), .default(), .min(), .max(), .regex()).
export const LLMArtVibesReplySchema = z.object({
  gmReply: z.string().describe("1 to 2 crisp Art Director sentences introducing the visual directions."),
  candidates: z.array(
    z.object({
      id: z.string().describe("Short kebab-case style ID."),
      name: z.string().describe("Evocative 2 to 4 word art direction title."),
      tagline: z.string().describe("Crisp one-sentence summary of medium, lighting, brushwork, and mood."),
      artStyle: z.string().describe("Concrete painter-ready art direction prompt (20 to 45 words) used for all story images."),
      palette: z.array(z.string()).describe("Exactly 4 muted hex colors representing this style's palette."),
    })
  ).describe("3 distinct visual style candidates."),
});

export const StoryProtagonistSeedSchema = z.object({
  name: z.string().trim().max(120).optional(),
  archetype: z.string().trim().max(160).optional(),
  flaw: z.string().trim().max(240).optional(),
  appearance: z.string().trim().max(1200).optional(),
  visualPrompt: z.string().trim().max(1200).optional(),
  traits: ProtagonistTraitsSchema.optional(),
  conditionNote: z.string().trim().max(500).optional(),
  goalOrSecret: z.string().trim().max(800).optional(),
  startingGear: z.array(z.string().trim().min(1).max(160)).max(8).optional(),
  startingEquipped: EquippedLoadoutInputSchema.optional(),
});

export const StoryBlueprintSchema = z.object({
  openingHook: z.string().trim().min(1).max(1600),
  directorNotes: z.string().trim().max(2000).optional(),
  toneDials: WorldToneDialsSchema.optional(),
  castMode: CastModeSchema.optional(),
  location: z.object({
    id: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(1000),
    visualPrompt: z.string().trim().min(1).max(1200),
    moodColor: z.string().max(16),
  }),
  protagonist: z.object({
    name: z.string().trim().min(1).max(120),
    archetype: z.string().trim().min(1).max(160),
    flaw: z.string().trim().max(240).optional(),
    appearance: z.string().trim().min(1).max(1200),
    visualPrompt: z.string().trim().min(1).max(1200),
    traits: ProtagonistTraitsSchema.optional(),
    conditionNote: z.string().trim().max(500),
    goalOrSecret: z.string().trim().max(800).optional(),
    startingGear: z.array(z.string().trim().min(1).max(160)).max(8),
    startingEquipped: EquippedLoadoutInputSchema.optional(),
  }),
  cast: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(80),
        name: z.string().trim().min(1).max(120),
        role: z.string().trim().min(1).max(160),
        bio: z.string().trim().min(1).max(800),
        visualPrompt: z.string().trim().min(1).max(1000),
        accentColor: z.string().max(16),
        relationship: StartingRelationshipSchema,
      })
    )
    .max(6),
  voices: z.array(StoryVoiceSchema).min(1).max(10),
  gmQuestions: z
    .array(
      z.object({
        question: z.string().trim().min(1).max(400),
        suggestion: z.string().trim().min(1).max(400),
      })
    )
    .max(4),
  previewProtagonistUrl: z.string().max(2000000).optional(),
  previewLocationUrl: z.string().max(2000000).optional(),
});

// Strict-JSON-safe blueprint schema for LLMs (no .optional(), .default(), .regex(), .min(), .max()).
export const LLMBlueprintSchema = z.object({
  openingHook: z.string().describe("Concrete opening situation and immediate inciting tension (2-3 crisp sentences)."),
  location: LLMLocationStubSchema,
  protagonist: z.object({
    name: z.string().describe("Protagonist display name."),
    archetype: z.string().describe("Short archetype or role label."),
    appearance: z.string().describe("1-2 vivid sentences describing face, hair, build, and bearing."),
    visualPrompt: z.string().describe("Concise painter-ready prompt for full-body oil portrait."),
    conditionNote: z.string().describe("Short tactile status line describing physical state or mood."),
    goalOrSecret: z.string().describe("Personal ambition, burden, or secret driving the protagonist."),
    startingGear: z.array(z.string()).describe("3 to 5 concise worn clothing items or held objects."),
  }),
  cast: z.array(
    z.object({
      id: z.string().describe("Short kebab-case character ID."),
      name: z.string().describe("Display name."),
      role: z.string().describe("Brief role or title."),
      bio: z.string().describe("One-sentence bio and agenda."),
      visualPrompt: z.string().describe("Visual description for consistent oil portrait generation."),
      accentColor: z.string().describe("Hex accent color like #5cb6d4."),
      relationship: StartingRelationshipSchema,
    })
  ).describe("2 to 3 distinct starting NPCs."),
  voices: z.array(LLMStoryVoiceSchema).describe("3 to 6 bespoke Disco-Elysium-style inner voices."),
  gmQuestions: z.array(
    z.object({
      question: z.string().describe("Sharp Session Zero question to help the player deepen the story."),
      suggestion: z.string().describe("One concrete, clickable answer the player can adopt or remix."),
    })
  ).describe("2 to 3 optional Session Zero GM questions with concrete playable suggestions."),
});

// Strict-JSON-safe Session Zero multi-turn GM reply schema
// (no .optional(), .default(), .regex(), .min(), or .max()).
export const LLMSessionZeroReplySchema = z.object({
  gmReply: z.string().describe("2 to 4 crisp, collaborative tabletop GM sentences responding directly to the player and ending with 1 evocative follow-up question."),
  quickReplies: z.array(z.string()).describe("2 to 3 clickable player reply sparks, each under 14 words."),
  patchSummary: z.string().describe("Concise receipt summarizing what changed in the folio (e.g. 'Tightened Opening Hook, updated Outerwear & Flaw')."),
  titleSuggestion: z.string().nullable().describe("Suggested evocative title if blank or asked to rename, otherwise null."),
  genreSuggestion: z.string().nullable().describe("Suggested genre and tone if blank or asked to shift, otherwise null."),
  premiseSuggestion: z.string().nullable().describe("Suggested 2-3 sentence premise if blank or asked to rewrite, otherwise null."),
  openingHook: z.string().describe("Updated concrete opening hook (2-3 crisp sentences). Preserve existing hook if player did not ask to change it."),
  location: LLMLocationStubSchema,
  protagonist: z.object({
    name: z.string().describe("Protagonist display name."),
    archetype: z.string().describe("Short archetype or role label."),
    flaw: z.string().describe("Core personal flaw, compulsion, or burden (short phrase)."),
    appearance: z.string().describe("1-2 vivid sentences describing face, hair, build, and bearing."),
    visualPrompt: z.string().describe("Concise painter-ready prompt for full-body oil portrait."),
    conditionNote: z.string().describe("Short tactile status line describing physical state or mood."),
    goalOrSecret: z.string().describe("Personal ambition, burden, or secret driving the protagonist."),
    startingEquipped: z.array(
      z.object({
        slot: EquipmentSlotSchema.describe("Equipment slot: head, outerwear, outfit, accessory, leftHand, or rightHand."),
        itemName: z.string().describe("Concise worn or held item name, or empty string if bare/empty."),
      })
    ).describe("Equipped loadout across head, outerwear, outfit, accessory, leftHand, and rightHand."),
  }),
  cast: z.array(
    z.object({
      id: z.string().describe("Short kebab-case character ID."),
      name: z.string().describe("Display name."),
      role: z.string().describe("Brief role or title."),
      bio: z.string().describe("One-sentence bio and agenda."),
      visualPrompt: z.string().describe("Visual description for consistent oil portrait generation."),
      accentColor: z.string().describe("Hex accent color like #5cb6d4."),
      relationship: StartingRelationshipSchema,
    })
  ).describe("Pinned starting NPCs. Return empty array when castMode is gm-auto unless player explicitly asks to invent or pin specific NPCs."),
  voices: z.array(LLMStoryVoiceSchema).describe("3 to 6 bespoke Disco-Elysium-style inner voices with startingLevel between 1 and 8."),
});

export const SessionZeroMessageSchema = z.object({
  role: z.enum(["user", "gm"]),
  text: z.string().trim().min(1).max(2000),
  patchSummary: z.string().trim().max(300).optional(),
});

export const WorldSeedOptionSchema = z.object({
  id: z.string().trim().min(1).max(100),
  title: z.string().trim().min(1).max(160),
  genre: z.string().trim().min(1).max(140),
  pitch: z.string().trim().min(1).max(1500),
  openingHook: z.string().trim().min(1).max(1600),
  locationName: z.string().trim().min(1).max(160),
  locationDescription: z.string().trim().min(1).max(1000),
  locationVisualPrompt: z.string().trim().min(1).max(1200),
  moodColor: z.string().max(16),
  artStyle: z.string().trim().min(1).max(1000),
  toneDials: WorldToneDialsSchema,
  directorNotes: z.string().trim().max(2000).optional(),
});

export const CharacterConceptOptionSchema = z.object({
  id: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(120),
  archetype: z.string().trim().min(1).max(160),
  flaw: z.string().trim().max(240),
  appearance: z.string().trim().min(1).max(1200),
  visualPrompt: z.string().trim().min(1).max(1200),
  traits: ProtagonistTraitsSchema.optional(),
  conditionNote: z.string().trim().max(500),
  goalOrSecret: z.string().trim().max(800),
  startingEquipped: EquippedLoadoutInputSchema,
  voices: z.array(StoryVoiceSchema).min(1).max(10),
});

// Strict-JSON-safe LLM schemas for 4-Act Session Zero pitching
// (NO .optional(), .default(), .min(), .max(), .regex(), or dynamic dictionaries).
export const LLMWorldSeedSchema = z.object({
  id: z.string().describe("Short kebab-case world seed identifier."),
  title: z.string().describe("Evocative, memorable story title."),
  genre: z.string().describe("Specific genre & tone label (2 to 4 words)."),
  pitch: z.string().describe("Crisp 2-sentence world pitch with immediate tension."),
  openingHook: z.string().describe("Concrete opening scene situation (2 sentences)."),
  locationName: z.string().describe("Opening location display name."),
  locationDescription: z.string().describe("One-sentence sensory description of the opening location."),
  locationVisualPrompt: z.string().describe("Painter-ready prompt for 16:9 impasto oil-painted backdrop."),
  moodColor: z.string().describe("Muted impasto hex color like #d9a952 or #5cb6d4."),
  artStyle: z.string().describe("Expressive impasto oil-painting art style direction tailored to this world."),
  pacing: WorldPacingSchema,
  darkness: WorldDarknessSchema,
  proseStyle: WorldProseStyleSchema,
  openingStyle: WorldOpeningStyleSchema,
  directorNotes: z.string().describe("One crisp sentence of tone rules/motifs for this world, or empty string."),
});

export const LLMWorldPitchReplySchema = z.object({
  gmReply: z.string().describe("2 to 3 crisp, evocative tabletop GM sentences reacting to the player's spark or pitching the 5 worlds, ending with a short prompt to pick or elaborate."),
  quickReplies: z.array(z.string()).describe("2 to 3 clickable player reply sparks, each under 14 words."),
  selectedSeedId: z.string().nullable().describe("Seed id if the GM refined or highlighted a specific seed, otherwise null."),
  seeds: z.array(LLMWorldSeedSchema).describe("Exactly 5 distinct, vivid world seeds."),
});

export const LLMCharacterConceptSchema = z.object({
  id: z.string().describe("Short kebab-case character concept identifier."),
  name: z.string().describe("Evocative protagonist display name."),
  archetype: z.string().describe("Short archetype or role label."),
  flaw: z.string().describe("Core personal flaw, compulsion, or burden (2 to 5 words)."),
  appearance: z.string().describe("1 to 2 vivid sentences describing face, hair, build, and bearing."),
  visualPrompt: z.string().describe("Concise painter-ready prompt for full-body impasto oil portrait."),
  conditionNote: z.string().describe("Short tactile status line describing physical state or mood."),
  goalOrSecret: z.string().describe("Personal ambition, burden, or secret driving this protagonist."),
  startingEquipped: z.array(
    z.object({
      slot: EquipmentSlotSchema.describe("Equipment slot: head, outerwear, outfit, accessory, leftHand, or rightHand."),
      itemName: z.string().describe("Concise worn or held item name, or empty string if bare/empty."),
    })
  ).describe("All 6 equipment slots: head, outerwear, outfit, accessory, leftHand, and rightHand."),
  voices: z.array(LLMStoryVoiceSchema).describe("Exactly 4 bespoke Disco-Elysium-style inner voices whose startingLevel values sum to 18 to 22 (max 24)."),
});

export const LLMCharacterPitchReplySchema = z.object({
  gmReply: z.string().describe("2 to 3 crisp, evocative tabletop GM sentences presenting or refining the 5 protagonist concepts, ending with a short question."),
  quickReplies: z.array(z.string()).describe("2 to 3 clickable player reply sparks, each under 14 words."),
  selectedCharacterId: z.string().nullable().describe("Character id if the GM refined or highlighted a specific character, otherwise null."),
  characters: z.array(LLMCharacterConceptSchema).describe("Exactly 5 sharply distinct protagonist concepts native to the chosen world."),
});

export const SessionZeroPitchRequestSchema = z.discriminatedUnion("stage", [
  z.object({
    stage: z.literal("world"),
    prompt: z.string().trim().max(1500),
    surpriseMe: z.boolean().default(false),
    messages: z.array(SessionZeroMessageSchema).max(24).default([]),
    currentSeeds: z.array(WorldSeedOptionSchema).max(5).optional(),
    selectedSeedId: z.string().max(80).optional(),
    modelConfig: ModelConfigSchema,
  }),
  z.object({
    stage: z.literal("character"),
    selectedWorld: WorldSeedOptionSchema,
    prompt: z.string().trim().max(1500),
    surpriseMe: z.boolean().default(false),
    messages: z.array(SessionZeroMessageSchema).max(24).default([]),
    currentCharacters: z.array(CharacterConceptOptionSchema).max(5).optional(),
    selectedCharacterId: z.string().max(80).optional(),
    modelConfig: ModelConfigSchema,
  }),
]);

export const SessionZeroChatRequestSchema = z.object({
  messages: z.array(SessionZeroMessageSchema).min(1).max(24),
  title: z.string().trim().max(160),
  genre: z.string().trim().max(140),
  premise: z.string().trim().max(2500),
  artStyle: z.string().trim().max(1000),
  openingHook: z.string().trim().max(1600).optional(),
  directorNotes: z.string().trim().max(2000).optional(),
  toneDials: WorldToneDialsSchema.optional(),
  castMode: CastModeSchema.optional(),
  protagonistSeed: StoryProtagonistSeedSchema.optional(),
  castSeeds: z.array(StoryCastSeedSchema).max(6).optional(),
  customVoices: z.array(CustomVoiceInputSchema).max(10).optional(),
  existingBlueprint: StoryBlueprintSchema.optional(),
  modelConfig: ModelConfigSchema,
});

export const PreviewArtRequestSchema = z.object({
  kind: z.enum(["protagonist", "location", "voice"]),
  title: z.string().trim().max(160),
  genre: z.string().trim().max(140),
  premise: z.string().trim().max(2500).optional(),
  artStyle: z.string().trim().min(1).max(1000),
  demoArtHint: z.string().trim().max(60).optional(),
  protagonist: z
    .object({
      name: z.string().trim().max(120),
      archetype: z.string().trim().max(160),
      appearance: z.string().trim().max(1200),
      visualPrompt: z.string().trim().max(1200).optional(),
      traits: ProtagonistTraitsSchema.optional(),
      conditionNote: z.string().trim().max(500).optional(),
      equipped: EquippedLoadoutInputSchema.optional(),
    })
    .optional(),
  location: z
    .object({
      id: z.string().trim().max(80),
      name: z.string().trim().max(160),
      description: z.string().trim().max(1000),
      visualPrompt: z.string().trim().max(1200).optional(),
      moodColor: z.string().max(16).optional(),
      mood: SceneMoodSchema.optional(),
    })
    .optional(),
  voice: z
    .object({
      id: z.string().trim().min(1).max(80),
      name: z.string().trim().min(1).max(60),
      persona: z.string().trim().max(500),
      color: z.string().max(16),
      visualPrompt: z.string().trim().max(800).optional(),
    })
    .optional(),
  modelConfig: ModelConfigSchema,
});

export const BlueprintRequestSchema = z.object({
  title: z.string().trim().min(1).max(160),
  genre: z.string().trim().min(1).max(140),
  premise: z.string().trim().min(10).max(2500),
  artStyle: z.string().trim().min(1).max(1000),
  openingHook: z.string().trim().max(1600).optional(),
  directorNotes: z.string().trim().max(2000).optional(),
  toneDials: WorldToneDialsSchema.optional(),
  castMode: CastModeSchema.optional(),
  protagonistSeed: StoryProtagonistSeedSchema.optional(),
  castSeeds: z.array(StoryCastSeedSchema).max(6).optional(),
  customVoices: z.array(CustomVoiceInputSchema).max(10).optional(),
  existingBlueprint: StoryBlueprintSchema.optional(),
  refinementNote: z.string().trim().max(1000).optional(),
  rerollSection: z
    .enum(["all", "protagonist", "cast", "voices", "hook"])
    .optional(),
  modelConfig: ModelConfigSchema,
});

export const CreateStorySchema = z.object({
  title: z.string().min(1).max(160),
  genre: z.string().min(1).max(140),
  premise: z.string().min(10).max(2500),
  artStyle: z.string().min(1).max(1000),
  modelConfig: ModelConfigSchema,
  customVoices: z.array(CustomVoiceInputSchema).max(10).optional(),
  openingHook: z.string().trim().max(1600).optional(),
  directorNotes: z.string().trim().max(2000).optional(),
  toneDials: WorldToneDialsSchema.optional(),
  castMode: CastModeSchema.optional(),
  protagonistSeed: StoryProtagonistSeedSchema.optional(),
  castSeeds: z.array(StoryCastSeedSchema).max(6).optional(),
  blueprint: StoryBlueprintSchema.optional(),
});

export const PrefetchSchema = z.object({
  parentNodeId: z.string().min(1).max(100),
  choiceId: z.string().min(1).max(100),
  modelConfig: ModelConfigSchema.optional(),
  force: z.boolean().optional(),
  expectedParentRevision: z.string().min(1).max(120).optional(),
});

export const CommitSchema = z.object({
  nodeId: z.string().min(1).max(100),
  mode: z.enum(["advance", "rewind"]).optional(),
  expectedParentNodeId: z.string().min(1).max(100).optional(),
  expectedParentRevision: z.string().min(1).max(120).optional(),
});

export const GenerateAssetSchema = z.object({
  kind: z.enum(["location", "portrait", "protagonist", "voice"]),
  targetId: z.string().min(1).max(100),
  expression: ExpressionSchema.optional(),
  nodeId: z.string().min(1).max(100).optional(),
  modelConfig: ModelConfigSchema.optional(),
  force: z.boolean().optional(),
});

export const UpdateCharacterSchema = z.object({
  nodeId: z.string().min(1).max(100).optional(),
  protagonist: z
    .object({
      name: z.string().min(1).max(80),
      archetype: z.string().min(1).max(100),
      appearance: z.string().min(4).max(400),
      visualPrompt: z.string().min(4).max(500).optional(),
    })
    .optional(),
  equipped: z
    .object({
      head: z.string().nullable().optional(),
      outerwear: z.string().nullable().optional(),
      outfit: z.string().nullable().optional(),
      accessory: z.string().nullable().optional(),
      leftHand: z.string().nullable().optional(),
      rightHand: z.string().nullable().optional(),
    })
    .optional(),
  equippedItemIds: z
    .object({
      head: z.string().nullable().optional(),
      outerwear: z.string().nullable().optional(),
      outfit: z.string().nullable().optional(),
      accessory: z.string().nullable().optional(),
      leftHand: z.string().nullable().optional(),
      rightHand: z.string().nullable().optional(),
    })
    .optional(),
  voices: z.array(StoryVoiceSchema).min(1).max(10).optional(),
  characterVoicePatch: z
    .object({
      characterId: z.string().min(1).max(120),
      provider: z.enum(["elevenlabs", "fish", "google", "deepinfra", "custom"]),
      voiceId: z.string().max(160),
    })
    .optional(),
});

export const PatchStorySchema = z.object({
  modelConfig: ModelConfigSchema,
});

export const ApiKeyProviderSchema = z.enum([
  "google",
  "anthropic",
  "openai",
  "openrouter",
  "custom",
  "fal",
  "runware",
  "elevenlabs",
  "fish",
  "deepinfra",
]);

export const ApiKeyBagSchema = z.object({
  google: z.string().max(400).optional(),
  anthropic: z.string().max(400).optional(),
  openai: z.string().max(400).optional(),
  openrouter: z.string().max(400).optional(),
  custom: z.string().max(400).optional(),
  fal: z.string().max(400).optional(),
  runware: z.string().max(400).optional(),
  elevenlabs: z.string().max(400).optional(),
  fish: z.string().max(400).optional(),
  deepinfra: z.string().max(400).optional(),
});

export const PatchProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  defaultModelConfig: ModelConfigSchema.optional(),
  setKeys: ApiKeyBagSchema.optional(),
  clearKeys: z.array(ApiKeyProviderSchema).optional(),
});

export const AuthRequestSchema = z.union([
  z.object({
    action: z.literal("signin"),
    email: z.string().trim().email().max(200),
    password: z.string().min(1).max(200),
  }),
  z.object({
    action: z.literal("signup"),
    email: z.string().trim().email().max(200),
    password: z.string().min(8).max(200),
    displayName: z.string().trim().min(1).max(60).optional(),
  }),
  z.object({
    passcode: z.string().min(1).max(200),
  }),
]);

export const DiscoverModelsSchema = z.object({
  providers: z.array(ApiKeyProviderSchema).max(10).optional(),
  keyOverrides: ApiKeyBagSchema.optional(),
  customBaseUrl: z.string().max(400).optional(),
  search: z.string().max(120).optional(),
});

export const NarrateBeatSchema = z.object({
  nodeId: z.string().min(1).max(100),
  beatKey: z.string().min(1).max(100),
  text: z.string().trim().min(1).max(2500),
  speakerType: z.enum(["narration", "dialogue", "voice"]),
  speakerId: z.string().max(100).optional(),
  styleHint: z.string().max(200).optional(),
  modelConfig: ModelConfigSchema.optional(),
});

export const VoicePreviewRequestSchema = z.object({
  voiceProvider: z.enum(["elevenlabs", "fish", "google", "deepinfra", "custom"]),
  voiceModel: z.string().max(160).optional(),
  voiceId: z.string().max(160).optional(),
  voiceBaseUrl: z.string().max(400).optional(),
  text: z.string().trim().min(1).max(400).optional(),
});

export type LLMStatePatchInput = z.infer<typeof LLMStatePatchSchema>;
