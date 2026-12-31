import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildOpenRouterEffortIndex,
  classifyAnthropicModels,
  classifyGoogleModels,
  classifyOpenRouterModels,
  classifyRunwareModels,
  enrichModelsWithKnownEfforts,
} from "@/lib/ai/model-discovery";
import {
  buildTextProviderOptions,
  formatEffortSummary,
  getReasoningEffortOptionsForModel,
  hasKnownSdkEffortRule,
  normalizeReasoningEffortForModel,
  normalizeSupportedEffortsList,
} from "@/lib/ai/reasoning-options";
import {
  filterCuratedModels,
  pickPreferredModelForProvider,
  toggleCuratedModelId,
} from "@/lib/client-model-catalog";
import { DEFAULT_MODEL_CONFIG } from "@/lib/game/model-catalog";
import { ModelConfigSchema } from "@/lib/game/schema";
import { createInitialGameState } from "@/lib/game/state-engine";
import { computeDraftRevisionKey } from "@/lib/game/world-lineage";
import type { Story, StoryNode } from "@/lib/game/types";

describe("Sprint 3.6 — Auto-Populated Reasoning Efforts & SDK Rules", () => {
  it("normalizes and formats supported effort lists canonically", () => {
    assert.deepEqual(
      normalizeSupportedEffortsList(["max", "low", "off", "HIGH", "none"]),
      ["none", "low", "high", "max"]
    );
    assert.equal(
      formatEffortSummary(["default", "none", "low", "high", "max"], true),
      "off · low · high · max"
    );
    assert.equal(
      formatEffortSummary(["default"], false),
      "No reasoning controls"
    );
  });

  it("extracts exact reasoning efforts from OpenRouter, Anthropic, Google, and Runware API payloads", () => {
    const orResult = classifyOpenRouterModels(
      [
        {
          id: "deepseek/deepseek-v4.1-flash-1214",
          name: "DeepSeek V4.1 Flash",
          context_length: 1000000,
          supported_parameters: ["reasoning", "reasoning_effort"],
          reasoning: {
            supported_efforts: ["max", "high", "low", "none"],
            default_effort: "high",
          },
        },
        {
          id: "example/plain-chat",
          name: "Plain Chat",
          supported_parameters: ["temperature", "max_tokens"],
        },
      ],
      []
    );

    assert.deepEqual(orResult.textModels[0].reasoningEfforts, [
      "none",
      "low",
      "high",
      "max",
    ]);
    assert.equal(orResult.textModels[0].reasoningDefault, "high");
    assert.equal(orResult.textModels[0].effortSource, "provider-api");
    assert.deepEqual(orResult.textModels[1].reasoningEfforts, []);
    assert.equal(orResult.textModels[1].effortSource, "provider-api");

    const anthropicModels = classifyAnthropicModels([
      {
        id: "claude-sonnet-5-6",
        display_name: "Claude Sonnet 5.6",
        capabilities: {
          effort: {
            low: { supported: true },
            medium: { supported: true },
            high: { supported: true },
            xhigh: { supported: true },
            max: { supported: true },
          },
        },
      },
      {
        id: "claude-opus-4-6",
        display_name: "Claude Opus 4.6",
        capabilities: {
          thinking: {
            supported_effort_values: ["low", "medium", "high", "max"],
          },
        },
      },
      {
        id: "claude-haiku-4-5",
        display_name: "Claude Haiku 4.5",
        capabilities: {
          effort: { supported: false },
        },
      },
    ]);

    assert.deepEqual(anthropicModels[0].reasoningEfforts, [
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    assert.equal(anthropicModels[0].effortSource, "provider-api");
    assert.deepEqual(anthropicModels[1].reasoningEfforts, [
      "low",
      "medium",
      "high",
      "max",
    ]);
    assert.deepEqual(anthropicModels[2].reasoningEfforts, []);
    assert.equal(anthropicModels[2].effortSource, "provider-api");

    const googleResult = classifyGoogleModels([
      { name: "models/gemini-3.8-flash", displayName: "Gemini 3.8 Flash", thinking: true },
      { name: "models/gemini-2.0-flash", displayName: "Gemini 2.0 Flash", thinking: false },
    ]);
    assert.equal(googleResult.textModels[0].reasoningEfforts, undefined);
    assert.deepEqual(googleResult.textModels[1].reasoningEfforts, []);
    assert.equal(googleResult.textModels[1].effortSource, "provider-api");

    const runwareResult = classifyRunwareModels([
      {
        air: "acme:chat@v1",
        name: "Acme Chat",
        category: "llm",
        capabilities: ["chat", "tools"],
      },
      {
        air: "google:gemini@3.1-pro",
        name: "Gemini 3.1 Pro",
        category: "llm",
        capabilities: ["chat", "reasoning"],
      },
    ]);
    assert.deepEqual(runwareResult.textModels[0].reasoningEfforts, []);
    assert.equal(runwareResult.textModels[0].effortSource, "provider-api");
    assert.equal(runwareResult.textModels[1].reasoningEfforts, undefined);
  });

  it("matches official SDK reasoning effort matrices across Google, OpenAI, Anthropic, OpenRouter, and Runware", () => {
    // Google
    assert.deepEqual(
      getReasoningEffortOptionsForModel("google", "gemini-4-argon").levels,
      ["default", "low", "medium", "high"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("google", "gemini-4-carbon").levels,
      ["default", "low", "medium", "high"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("google", "gemini-4-hydrogen").levels,
      ["default", "low", "medium", "high", "xhigh"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("google", "gemini-4-neon").levels,
      ["default", "low", "medium", "high", "xhigh"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("google", "gemini-helium").levels,
      ["default", "minimal", "low", "medium", "high", "xhigh"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("google", "gemini-3.8-flash").levels,
      ["default", "low", "medium", "high"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("google", "gemini-3.7-flash").levels,
      ["default", "low", "medium", "high"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("google", "gemini-3.5-flash-lite").levels,
      ["default", "minimal", "low", "medium", "high"]
    );
    assert.equal(
      getReasoningEffortOptionsForModel("google", "gemini-2.0-flash").supported,
      false
    );
    assert.equal(
      buildTextProviderOptions("google", "gemini-2.0-flash", "high"),
      undefined
    );

    // gemini-4-carbon does NOT support xhigh (clamps to high)
    assert.deepEqual(
      buildTextProviderOptions("google", "gemini-4-carbon", "xhigh"),
      { google: { thinkingConfig: { thinkingLevel: "high" } } }
    );

    // OpenAI
    assert.deepEqual(
      getReasoningEffortOptionsForModel("openai", "gpt-6.3-astra").levels,
      ["default", "low", "medium", "high", "xhigh", "max"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("openai", "gpt-6-luna").levels,
      ["default", "none", "low", "medium", "high", "xhigh", "max"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("openai", "gpt-5.4").levels,
      ["default", "none", "low", "medium", "high", "xhigh"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("openai", "gpt-5.4-pro").levels,
      ["default", "medium", "high", "xhigh"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("openai", "gpt-5").levels,
      ["default", "minimal", "low", "medium", "high"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("openai", "o3-mini").levels,
      ["default", "low", "medium", "high"]
    );
    assert.equal(
      getReasoningEffortOptionsForModel("openai", "gpt-4o").supported,
      false
    );
    assert.equal(
      buildTextProviderOptions("openai", "gpt-4o", "high"),
      undefined
    );

    // Anthropic
    assert.deepEqual(
      getReasoningEffortOptionsForModel("anthropic", "claude-sonnet-5-6").levels,
      ["default", "low", "medium", "high", "xhigh", "max"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("anthropic", "claude-sonnet-4-6").levels,
      ["default", "low", "medium", "high", "max"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("anthropic", "claude-opus-4-5").levels,
      ["default", "low", "medium", "high"]
    );
    assert.equal(
      getReasoningEffortOptionsForModel("anthropic", "claude-haiku-4-5").supported,
      false
    );
    assert.equal(
      buildTextProviderOptions("anthropic", "claude-haiku-4-5", "high"),
      undefined
    );

    // OpenRouter & Runware prefix/AIR delegation before live scan
    assert.deepEqual(
      getReasoningEffortOptionsForModel("openrouter", "deepseek/deepseek-v4.1-flash-1214").levels,
      ["default", "none", "low", "high", "max"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("openrouter", "anthropic/claude-sonnet-5-6").levels,
      ["default", "low", "medium", "high", "xhigh", "max"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("runware", "anthropic:claude@opus-4.8").levels,
      ["default", "low", "medium", "high", "xhigh", "max"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("runware", "google:gemini@3.1-pro").levels,
      ["default", "low", "medium", "high"]
    );

    // Live provider-supplied empty array disables controls & normalizes to default
    assert.equal(
      getReasoningEffortOptionsForModel("openrouter", "vendor/custom-model", {
        supportedEfforts: [],
      }).supported,
      false
    );
    assert.equal(
      normalizeReasoningEffortForModel("openrouter", "vendor/custom-model", "high", {
        supportedEfforts: [],
      }),
      "default"
    );
  });

  it("enriches unknown new model IDs from the public OpenRouter catalog index", () => {
    const index = buildOpenRouterEffortIndex([
      {
        id: "openai/gpt-7-omega",
        reasoning: {
          supported_efforts: ["max", "high", "low"],
          default_effort: "low",
        },
      },
      {
        id: "google/gemini-5-nova",
        reasoning: {
          supported_efforts: ["xhigh", "high", "medium", "low"],
          default_effort: "medium",
        },
      },
    ]);

    assert.equal(hasKnownSdkEffortRule("openai", "gpt-7-omega"), false);
    assert.equal(hasKnownSdkEffortRule("google", "gemini-5-nova"), false);

    const enrichedOpenAI = enrichModelsWithKnownEfforts(
      "openai",
      [
        { id: "gpt-7-omega", label: "GPT-7 Omega", source: "live" },
        { id: "gpt-6-luna", label: "GPT-6 Luna", source: "live" },
      ],
      index
    );
    assert.deepEqual(enrichedOpenAI[0].reasoningEfforts, ["low", "high", "max"]);
    assert.equal(enrichedOpenAI[0].reasoningDefault, "low");
    assert.equal(enrichedOpenAI[0].effortSource, "openrouter-catalog");
    assert.deepEqual(enrichedOpenAI[1].reasoningEfforts, [
      "none",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    assert.equal(enrichedOpenAI[1].effortSource, "sdk-table");

    const enrichedGoogle = enrichModelsWithKnownEfforts(
      "google",
      [{ id: "gemini-5-nova", label: "Gemini 5 Nova", source: "live" }],
      index
    );
    assert.deepEqual(enrichedGoogle[0].reasoningEfforts, [
      "low",
      "medium",
      "high",
      "xhigh",
    ]);
    assert.equal(enrichedGoogle[0].effortSource, "openrouter-catalog");
  });
});

describe("Sprint 3.6 — Model Curation & Revision Invariance", () => {
  it("filters, toggles, and selects preferred curated models cleanly", () => {
    const models = [
      { id: "model-a" },
      { id: "model-b" },
      { id: "model-c" },
    ];

    // Uncurated returns everything
    assert.deepEqual(filterCuratedModels(models, undefined, "model-a", "curated"), models);
    assert.equal(pickPreferredModelForProvider(models, undefined), "model-a");

    // First toggle on uncurated starts explicit list with just that model
    const afterFirst = toggleCuratedModelId(undefined, "openrouter", "model-b");
    assert.deepEqual(afterFirst.openrouter, ["model-b"]);

    // Second toggle adds another
    const afterSecond = toggleCuratedModelId(afterFirst, "openrouter", "model-c");
    assert.deepEqual(afterSecond.openrouter, ["model-b", "model-c"]);

    // Curated view keeps selected models + active model
    assert.deepEqual(
      filterCuratedModels(models, afterSecond.openrouter, "model-a", "curated").map((m) => m.id),
      ["model-a", "model-b", "model-c"]
    );
    assert.deepEqual(
      filterCuratedModels(models, afterSecond.openrouter, "model-b", "curated").map((m) => m.id),
      ["model-b", "model-c"]
    );
    // "all" mode ignores filter
    assert.deepEqual(
      filterCuratedModels(models, afterSecond.openrouter, "model-b", "all").map((m) => m.id),
      ["model-a", "model-b", "model-c"]
    );

    assert.equal(pickPreferredModelForProvider(models, afterSecond.openrouter), "model-b");

    // Toggling existing removes it
    const afterRemove = toggleCuratedModelId(afterSecond, "openrouter", "model-b");
    assert.deepEqual(afterRemove.openrouter, ["model-c"]);
  });

  it("validates enabledTextModels/enabledImageModels in schema and leaves draft revision keys unchanged", () => {
    const parsed = ModelConfigSchema.parse({
      ...DEFAULT_MODEL_CONFIG,
      enabledTextModels: {
        openrouter: ["anthropic/claude-sonnet-5-6", "deepseek/deepseek-v4.1-flash-1214"],
      },
      enabledImageModels: {
        google: ["gemini-nano-banana-3"],
      },
    });
    assert.deepEqual(parsed.enabledTextModels?.openrouter, [
      "anthropic/claude-sonnet-5-6",
      "deepseek/deepseek-v4.1-flash-1214",
    ]);

    const node: StoryNode = {
      id: "n1",
      parentNodeId: null,
      fromChoiceId: null,
      fromChoiceLabel: null,
      depth: 0,
      sceneTitle: "Opening",
      locationId: "loc1",
      mood: "calm",
      narration: "Rain.",
      dialogue: [],
      choices: [],
      statePatch: {},
      stateSnapshot: createInitialGameState([]),
      memorySummary: "Opening",
      createdAt: "2026-12-31T00:00:00.000Z",
      generatedBy: "mock",
      isDraft: false,
    };
    const story: Story = {
      id: "s1",
      title: "Test",
      genre: "Noir",
      premise: "Test",
      artStyle: "Oil",
      createdAt: "2026-12-31T00:00:00.000Z",
      updatedAt: "2026-12-31T00:00:00.000Z",
      currentNodeId: "n1",
      rootNodeId: "n1",
      modelConfig: DEFAULT_MODEL_CONFIG,
      characters: {},
      locations: {
        loc1: { id: "loc1", name: "Dock", description: "Dock", visualPrompt: "Dock", moodColor: "#334155" },
      },
      nodes: { n1: node },
      visitedNodeIds: ["n1"],
    };

    const baseRev = computeDraftRevisionKey(story, node, DEFAULT_MODEL_CONFIG);
    const curatedRev = computeDraftRevisionKey(story, node, parsed);
    assert.equal(curatedRev, baseRev);
  });
});
