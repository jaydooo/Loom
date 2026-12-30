import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { coerceJsonForSchema } from "@/lib/ai/json-repair";
import { buildMockContinuation, buildMockOpening } from "@/lib/ai/mock-story";
import { normalizeChoices } from "@/lib/ai/story-generator";
import {
  getChoiceCheckPresentation,
  getEffectiveCheck,
  isCachedBranchStaleForChecksMode,
  resolvePrefetchCheckRoll,
} from "@/lib/game/checks";
import { DEFAULT_MODEL_CONFIG } from "@/lib/game/model-catalog";
import { LLMChoiceSchema } from "@/lib/game/schema";
import { applyStatePatch, createInitialGameState } from "@/lib/game/state-engine";
import type { Choice, Story, StoryNode, StoryVoice } from "@/lib/game/types";
import { LocalFileStoryStore } from "@/lib/storage/file-store";

const TEST_VOICES: StoryVoice[] = [
  {
    id: "sharp-eye",
    name: "Sharp Eye",
    persona: "Notices inconsistencies in ink, glass, and breathing.",
    color: "#5cb6d4",
    startingLevel: 5,
  },
  {
    id: "iron-nerve",
    name: "Iron Nerve",
    persona: "Holds steady when a situation turns violent or irreversible.",
    color: "#d05147",
    startingLevel: 4,
  },
];

function makeTestStory(choices: Choice[], enableSkillChecks = true): Story {
  const createdAt = "2026-12-30T20:00:00.000Z";
  const initialState = createInitialGameState(TEST_VOICES);
  initialState.inventory = ["Maren's Letter"];
  initialState.flags = { letter_present: true };

  const rootNode: StoryNode = {
    id: "node-root",
    parentNodeId: null,
    fromChoiceId: null,
    fromChoiceLabel: null,
    depth: 0,
    sceneTitle: "Harbor Archive",
    locationId: "harbor-archive",
    mood: "tense",
    narration: "Rain ticks against the iron stove while Maren reaches across the chart table.",
    dialogue: [
      {
        speakerId: "maren-vance",
        expression: "tense",
        text: "Give me the letter before the harbor clerk unlocks that door.",
      },
    ],
    innerVoices: [],
    choices,
    statePatch: {},
    stateSnapshot: initialState,
    memorySummary: "Confronted Maren over the letter.",
    createdAt,
    generatedBy: "mock/loom-demo-v1",
  };

  return {
    id: "story-test-1a",
    title: "Broadcast From Tomorrow",
    genre: "Coastal Literary Noir",
    premise: "A dead lighthouse broadcasts tomorrow's casualty ledger.",
    artStyle: "Impasto oil painting.",
    createdAt,
    updatedAt: createdAt,
    currentNodeId: rootNode.id,
    rootNodeId: rootNode.id,
    modelConfig: {
      ...DEFAULT_MODEL_CONFIG,
      textProvider: "mock",
      textModel: "loom-demo-v1",
      imageProvider: "mock",
      imageModel: "svg-procedural",
      enableSkillChecks,
      mockLatencyMs: 100,
    },
    voices: TEST_VOICES,
    characters: {
      "maren-vance": {
        id: "maren-vance",
        name: "Maren Vance",
        role: "Harbor Archivist",
        bio: "Guards tonight's tide ledger.",
        visualPrompt: "Weary archivist in damp navy coat.",
        accentColor: "#5cb6d4",
        portraits: {},
      },
    },
    locations: {
      "harbor-archive": {
        id: "harbor-archive",
        name: "Harbor Archive",
        description: "Salt-timber chart room.",
        visualPrompt: "Coastal harbor archive at dusk.",
        moodColor: "#d9a952",
      },
    },
    nodes: {
      [rootNode.id]: rootNode,
    },
    visitedNodeIds: [rootNode.id],
  };
}

let tempDir = "";
let store: LocalFileStoryStore;

before(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "loom-test-1a-"));
  store = new LocalFileStoryStore(tempDir);
});

after(async () => {
  if (tempDir) {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

describe("Sprint 1A — Risk and dice checks are distinct", () => {
  it("Fixture 1: explicit none with low, medium, and high risk produces no check or roll", async () => {
    const rawChoices = [
      {
        id: "listen-rain",
        label: "Wait quietly and listen to the stove cool.",
        tone: "sharp-eye",
        hint: null,
        risk: "low" as const,
        checkKind: "none" as const,
        checkStat: null,
        checkDifficulty: null,
        obstacleId: null,
        targetCharacterId: null,
        relevantClueTags: [],
      },
      {
        id: "pocket-ledger",
        label: "Slide the damp ledger beneath your coat cuff.",
        tone: "sharp-eye",
        hint: "Bold move, no roll",
        risk: "medium" as const,
        checkKind: "none" as const,
        checkStat: null,
        checkDifficulty: null,
        obstacleId: null,
        targetCharacterId: null,
        relevantClueTags: [],
      },
      {
        id: "burn-letter",
        label: "Burn the letter before Maren can read it",
        tone: "iron-nerve",
        hint: "Destroys evidence automatically",
        risk: "high" as const,
        checkKind: "none" as const,
        checkStat: null,
        checkDifficulty: null,
        obstacleId: null,
        targetCharacterId: null,
        relevantClueTags: [],
      },
    ];

    const parsed = rawChoices.map((raw) => LLMChoiceSchema.parse(raw));
    const coerced = rawChoices.map((raw) =>
      coerceJsonForSchema(raw, LLMChoiceSchema)
    );
    const normalized = normalizeChoices(parsed, true, TEST_VOICES);
    const normalizedFromCoerced = normalizeChoices(coerced, true, TEST_VOICES);

    for (const list of [normalized, normalizedFromCoerced]) {
      assert.equal(list.length, 3);
      for (const choice of list) {
        assert.equal(
          choice.check,
          null,
          `expected explicit check: null for "${choice.id}" (risk=${choice.risk})`
        );
        assert.equal(
          getEffectiveCheck(choice, TEST_VOICES),
          null,
          `expected getEffectiveCheck to return null for "${choice.id}" (risk=${choice.risk})`
        );
      }
    }

    assert.equal(normalized[0].risk, "low");
    assert.equal(normalized[1].risk, "medium");
    assert.equal(normalized[2].risk, "high");

    const story = makeTestStory(normalized);
    const rootNode = story.nodes[story.rootNodeId];
    for (const choice of normalized) {
      assert.deepEqual(
        getChoiceCheckPresentation(story, rootNode, choice, true),
        {
          check: null,
          checkKey: `${rootNode.id}::${choice.id}`,
          locked: false,
          spent: false,
          modifiers: [],
          statValue: 0,
          oddsPercent: null,
        }
      );
      const checkResult = resolvePrefetchCheckRoll(
        story,
        rootNode,
        choice,
        true,
        [3, 4]
      );
      assert.equal(
        checkResult,
        undefined,
        `expected no roll for explicit-none choice "${choice.id}"`
      );
      const beat = await buildMockContinuation(
        story,
        rootNode,
        choice,
        10,
        undefined,
        checkResult,
        true
      );
      assert.equal(beat.node.checkResult, undefined);
    }

    // Fewer than 2 model choices triggers safe fallback choices with explicit check: null.
    const withFallback = normalizeChoices([parsed[0]], true, TEST_VOICES);
    assert.equal(withFallback.length, 2);
    assert.equal(withFallback[1].check, null);
    assert.equal(getEffectiveCheck(withFallback[1], TEST_VOICES, true), null);
  });

  it("Fixture 2: explicit high-risk none survives LocalFileStoryStore save and reload", async () => {
    const [burnChoice] = normalizeChoices(
      [
        LLMChoiceSchema.parse({
          id: "burn-letter",
          label: "Burn the letter before Maren can read it",
          tone: "iron-nerve",
          hint: null,
          risk: "high",
          checkKind: "none",
          checkStat: null,
          checkDifficulty: null,
          obstacleId: null,
          targetCharacterId: null,
          relevantClueTags: [],
        }),
        LLMChoiceSchema.parse({
          id: "leave-it",
          label: "Leave the letter unopened on the table",
          tone: "sharp-eye",
          hint: null,
          risk: "low",
          checkKind: "none",
          checkStat: null,
          checkDifficulty: null,
          obstacleId: null,
          targetCharacterId: null,
          relevantClueTags: [],
        }),
      ],
      true,
      TEST_VOICES
    );

    const story = makeTestStory([burnChoice]);
    await store.createStory(story);

    const rawOnDisk = JSON.parse(
      await fs.readFile(path.join(tempDir, "stories", `${story.id}.json`), "utf8")
    ) as Story;
    const rawSavedChoice = rawOnDisk.nodes[story.rootNodeId].choices[0];
    assert.equal(
      Object.prototype.hasOwnProperty.call(rawSavedChoice, "check"),
      true,
      'saved JSON must preserve explicit "check" property'
    );
    assert.equal(rawSavedChoice.check, null);

    const reloaded = await store.getStory(story.id);
    assert.ok(reloaded);
    const reloadedRoot = reloaded.nodes[reloaded.rootNodeId];
    const reloadedChoice = reloadedRoot.choices[0];
    assert.equal(reloadedChoice.risk, "high");
    assert.equal(reloadedChoice.check, null);
    assert.equal(getEffectiveCheck(reloadedChoice, reloaded.voices, true), null);
    assert.equal(
      getChoiceCheckPresentation(reloaded, reloadedRoot, reloadedChoice, true).check,
      null
    );
    assert.equal(
      resolvePrefetchCheckRoll(reloaded, reloadedRoot, reloadedChoice, true, [4, 4]),
      undefined
    );
  });

  it("Fixture 3: explicit white or red check wins over contradictory risk", () => {
    const normalized = normalizeChoices(
      [
        LLMChoiceSchema.parse({
          id: "low-risk-red",
          label: "Force the iron stove latch while she watches.",
          tone: "sharp-eye",
          hint: null,
          risk: "low",
          checkKind: "red",
          checkStat: "iron-nerve",
          checkDifficulty: "Hard",
          obstacleId: null,
          targetCharacterId: null,
          relevantClueTags: [],
        }),
        LLMChoiceSchema.parse({
          id: "high-risk-white",
          label: "Read the smudge beneath her thumb before she closes it.",
          tone: "iron-nerve",
          hint: null,
          risk: "high",
          checkKind: "white",
          checkStat: "sharp-eye",
          checkDifficulty: "Easy",
          obstacleId: null,
          targetCharacterId: null,
          relevantClueTags: [],
        }),
      ],
      true,
      TEST_VOICES
    );

    assert.deepEqual(getEffectiveCheck(normalized[0], TEST_VOICES, true), {
      kind: "red",
      stat: "iron-nerve",
      difficulty: 14,
      difficultyLabel: "Hard",
      targetCharacterId: null,
    });
    assert.deepEqual(getEffectiveCheck(normalized[1], TEST_VOICES, true), {
      kind: "white",
      stat: "sharp-eye",
      difficulty: 8,
      difficultyLabel: "Easy",
      targetCharacterId: null,
    });

    const story = makeTestStory(normalized);
    const rootNode = story.nodes[story.rootNodeId];
    const redPresentation = getChoiceCheckPresentation(
      story,
      rootNode,
      normalized[0],
      true
    );
    assert.equal(redPresentation.check?.kind, "red");
    assert.equal(redPresentation.check?.stat, "iron-nerve");
    assert.equal(redPresentation.check?.difficulty, 14);
    assert.equal(typeof redPresentation.oddsPercent, "number");

    const whiteRoll = resolvePrefetchCheckRoll(
      story,
      rootNode,
      normalized[1],
      true,
      [3, 4]
    );
    assert.equal(whiteRoll?.kind, "white");
    assert.equal(whiteRoll?.stat, "sharp-eye");
    assert.equal(whiteRoll?.difficulty, 8);
    assert.equal(whiteRoll?.difficultyLabel, "Easy");
  });

  it("Fixture 4: legacy save without check declaration preserves compatible fallback", async () => {
    const legacyChoices: Choice[] = [
      { id: "legacy-high", label: "Jump to the skiff", tone: "iron-nerve", risk: "high" },
      { id: "legacy-medium", label: "Press Maren", tone: "sharp-eye", risk: "medium" },
      { id: "legacy-low", label: "Step back", tone: "sharp-eye", risk: "low" },
      { id: "legacy-none", label: "Wait", tone: "sharp-eye" },
    ];
    for (const c of legacyChoices) {
      assert.equal(Object.prototype.hasOwnProperty.call(c, "check"), false);
    }

    const story = makeTestStory(legacyChoices);
    story.id = "story-legacy-1a";
    await store.createStory(story);
    const reloaded = await store.getStory(story.id);
    assert.ok(reloaded);
    const loadedChoices = reloaded.nodes[reloaded.rootNodeId].choices;

    assert.deepEqual(getEffectiveCheck(loadedChoices[0], TEST_VOICES), {
      kind: "red",
      stat: "iron-nerve",
      difficulty: 12,
      difficultyLabel: "Challenging",
    });
    assert.deepEqual(getEffectiveCheck(loadedChoices[1], TEST_VOICES), {
      kind: "white",
      stat: "sharp-eye",
      difficulty: 10,
      difficultyLabel: "Medium",
    });
    assert.equal(getEffectiveCheck(loadedChoices[2], TEST_VOICES), null);
    assert.equal(getEffectiveCheck(loadedChoices[3], TEST_VOICES), null);
  });

  it("Fixture 5: checks disabled suppresses explicit red check", async () => {
    const explicitRedChoice: Choice = {
      id: "risky-red",
      label: "Vault the archive railing.",
      tone: "iron-nerve",
      risk: "high",
      check: {
        kind: "red",
        stat: "iron-nerve",
        difficulty: 12,
        difficultyLabel: "Challenging",
      },
    };
    const story = makeTestStory([explicitRedChoice], false);
    const rootNode = story.nodes[story.rootNodeId];
    const normalized = normalizeChoices(
      [
        {
          id: "risky-red",
          label: "Vault the archive railing.",
          tone: "iron-nerve",
          hint: null,
          risk: "high",
          checkKind: "red",
          checkStat: "iron-nerve",
          checkDifficulty: "Challenging",
        },
      ],
      false,
      TEST_VOICES
    );
    assert.equal(normalized[0].check, null);
    assert.equal(normalized[0].risk, undefined);

    const effective = getEffectiveCheck(explicitRedChoice, TEST_VOICES, false);
    assert.equal(effective, null);
    assert.equal(
      getChoiceCheckPresentation(story, rootNode, explicitRedChoice, false).check,
      null
    );
    assert.equal(
      resolvePrefetchCheckRoll(story, rootNode, explicitRedChoice, false, [6, 6]),
      undefined
    );

    const beat = await buildMockContinuation(
      story,
      rootNode,
      explicitRedChoice,
      10,
      undefined,
      undefined,
      false
    );
    assert.equal(beat.node.checkResult, undefined);
    for (const c of beat.node.choices) {
      assert.equal(c.check, null);
      assert.equal(c.risk, undefined);
    }

    const openingOn = buildMockOpening(
      {
        title: "Broadcast From Tomorrow",
        genre: "Coastal Literary Noir",
        premise: "A dead lighthouse broadcasts tomorrow's ledger.",
        artStyle: "Impasto oil painting.",
      },
      true
    );
    assert.equal(openingOn.rootNode.choices[0].check, null);

    const openingOff = buildMockOpening(
      {
        title: "Broadcast From Tomorrow",
        genre: "Coastal Literary Noir",
        premise: "A dead lighthouse broadcasts tomorrow's ledger.",
        artStyle: "Impasto oil painting.",
      },
      false
    );
    for (const c of openingOff.rootNode.choices) {
      assert.equal(c.check, null);
      assert.equal(c.risk, undefined);
    }
  });

  it("Fixture 6: direct high-risk no-roll action persists destroyed evidence without dice", async () => {
    const [burnChoice] = normalizeChoices(
      [
        LLMChoiceSchema.parse({
          id: "burn-letter",
          label: "Burn the letter before Maren can read it",
          tone: "iron-nerve",
          hint: null,
          risk: "high",
          checkKind: "none",
          checkStat: null,
          checkDifficulty: null,
          obstacleId: null,
          targetCharacterId: null,
          relevantClueTags: [],
        }),
        LLMChoiceSchema.parse({
          id: "keep-letter",
          label: "Fold the letter back inside your sleeve",
          tone: "sharp-eye",
          hint: null,
          risk: "low",
          checkKind: "none",
          checkStat: null,
          checkDifficulty: null,
          obstacleId: null,
          targetCharacterId: null,
          relevantClueTags: [],
        }),
      ],
      true,
      TEST_VOICES
    );

    const story = makeTestStory([burnChoice]);
    story.id = "story-burn-1a";
    const rootNode = story.nodes[story.rootNodeId];
    await store.createStory(story);

    assert.equal(getEffectiveCheck(burnChoice, TEST_VOICES), null);

    const statePatch = {
      removeInventory: ["Maren's Letter"],
      setFlags: { letter_burned: true, letter_present: false },
    };
    const nextSnapshot = applyStatePatch(
      rootNode.stateSnapshot,
      statePatch,
      "Dropped the letter straight into the iron stove.",
      2,
      undefined,
      TEST_VOICES
    );
    const nextNode: StoryNode = {
      ...rootNode,
      id: "node-burned",
      parentNodeId: rootNode.id,
      fromChoiceId: burnChoice.id,
      fromChoiceLabel: burnChoice.label,
      depth: 1,
      checkResult: undefined,
      statePatch,
      stateSnapshot: nextSnapshot,
      memorySummary: "Burned Maren's letter before she could read it.",
    };

    await store.saveDraftNode(story.id, nextNode);
    const committed = await store.commitNode(story.id, {
      nodeId: nextNode.id,
      mode: "advance",
      expectedParentNodeId: rootNode.id,
    });
    assert.equal(committed.status, "committed");

    const reloaded = await store.getStory(story.id);
    assert.ok(reloaded);
    const savedNode = reloaded.nodes["node-burned"];
    assert.equal(savedNode.checkResult, undefined);
    assert.equal(savedNode.stateSnapshot.inventory.includes("Maren's Letter"), false);
    assert.equal(savedNode.stateSnapshot.flags.letter_burned, true);
    assert.equal(savedNode.stateSnapshot.flags.letter_present, false);
    assert.deepEqual(savedNode.stateSnapshot.failedWhiteChecks, {});
    assert.deepEqual(savedNode.stateSnapshot.spentRedChecks, {});
  });
});

describe("Sprint 1A QA — Edge cases, model inconsistencies, and concurrent writes", () => {
  it("QA-1: whitespace or sentinel checkStat falls back to resolvedTone, not voices[0]", () => {
    const normalized = normalizeChoices(
      [
        {
          id: "ws-stat",
          label: "Force the storm gate lever.",
          tone: "iron-nerve",
          hint: null,
          risk: "low",
          checkKind: "red",
          checkStat: "   ",
          checkDifficulty: "Hard",
        },
        {
          id: "null-stat",
          label: "Hold your nerve under the lantern.",
          tone: "iron-nerve",
          hint: null,
          risk: "low",
          checkKind: "red",
          checkStat: "null",
          checkDifficulty: "Challenging",
        },
        {
          id: "none-stat",
          label: "Brace against the breaker door.",
          tone: "iron-nerve",
          hint: null,
          risk: "low",
          checkKind: "white",
          checkStat: "none",
          checkDifficulty: "Medium",
        },
        {
          id: "na-stat",
          label: "Stand your ground before Solis.",
          tone: "iron-nerve",
          hint: null,
          risk: "low",
          checkKind: "white",
          checkStat: "n/a",
          checkDifficulty: "Easy",
        },
      ],
      true,
      TEST_VOICES
    );

    assert.equal(normalized[0].check?.stat, "iron-nerve");
    assert.equal(normalized[1].check?.stat, "iron-nerve");
    assert.equal(normalized[2].check?.stat, "iron-nerve");
    assert.equal(normalized[3].check?.stat, "iron-nerve");
  });

  it("QA-2: duplicate choice IDs from model are deduplicated while keeping distinct check rules", () => {
    const normalized = normalizeChoices(
      [
        {
          id: "burn",
          label: "Burn the letter before Maren can read it",
          tone: "iron-nerve",
          hint: null,
          risk: "high",
          checkKind: "none",
          checkStat: null,
          checkDifficulty: null,
        },
        {
          id: "burn",
          label: "Burn the ledger while guarding the stove",
          tone: "sharp-eye",
          hint: null,
          risk: "high",
          checkKind: "red",
          checkStat: "sharp-eye",
          checkDifficulty: "Hard",
        },
        {
          id: "burn",
          label: "Drop the match into the ash tray",
          tone: "iron-nerve",
          hint: null,
          risk: "low",
          checkKind: "none",
          checkStat: null,
          checkDifficulty: null,
        },
      ],
      true,
      TEST_VOICES
    );

    assert.deepEqual(
      normalized.map((c) => c.id),
      ["burn", "burn-2", "burn-3"]
    );
    assert.equal(normalized[0].check, null);
    assert.deepEqual(normalized[1].check, {
      kind: "red",
      stat: "sharp-eye",
      difficulty: 14,
      difficultyLabel: "Hard",
    });
    assert.equal(normalized[2].check, null);
  });

  it("QA-3: negated checkKind strings coerce to none and stale checkStat/checkDifficulty are ignored", () => {
    const negatedCases = [
      {
        id: "not-red",
        label: "Burn the letter before Maren can read it",
        tone: "iron-nerve",
        hint: null,
        risk: "high",
        checkKind: "not red",
        checkStat: null,
        checkDifficulty: null,
      },
      {
        id: "no-red",
        label: "Snap the telegraph fuse by hand",
        tone: "iron-nerve",
        hint: null,
        risk: "high",
        checkKind: "no red check",
        checkStat: "iron-nerve",
        checkDifficulty: "Hard",
      },
      {
        id: "none-with-stale",
        label: "Tear the page clean out of the book",
        tone: "iron-nerve",
        hint: null,
        risk: "high",
        checkKind: "none",
        checkStat: "iron-nerve",
        checkDifficulty: "Hard",
      },
    ];

    const coerced = negatedCases.map((raw) =>
      coerceJsonForSchema(raw, LLMChoiceSchema)
    );
    const normalized = normalizeChoices(coerced, true, TEST_VOICES);

    assert.equal(coerced[0].checkKind, "none");
    assert.equal(coerced[1].checkKind, "none");
    assert.equal(coerced[2].checkKind, "none");
    for (const c of normalized) {
      assert.equal(c.check, null, `expected check: null for "${c.id}"`);
      assert.equal(getEffectiveCheck(c, TEST_VOICES, true), null);
    }
  });

  it("QA-4: stale unvisited rolled draft is ignored when checks are disabled, while visited rewind history stays intact", () => {
    const story = makeTestStory([], false);
    const root = story.nodes[story.rootNodeId];
    const rolledChild: StoryNode = {
      ...root,
      id: "node-rolled-draft",
      parentNodeId: root.id,
      fromChoiceId: "take-skiff",
      fromChoiceLabel: "Take the skiff",
      depth: 1,
      checkResult: {
        kind: "red",
        stat: "iron-nerve",
        difficulty: 12,
        difficultyLabel: "Challenging",
        die1: 4,
        die2: 3,
        statValue: 4,
        modifiers: [],
        totalBonus: 4,
        total: 11,
        oddsPercent: 42,
        passed: false,
        critical: null,
      },
    };
    const rollFreeChild: StoryNode = {
      ...rolledChild,
      id: "node-roll-free-draft",
      checkResult: undefined,
    };

    assert.equal(
      isCachedBranchStaleForChecksMode(rolledChild, [root.id], false),
      true
    );
    assert.equal(
      isCachedBranchStaleForChecksMode(rolledChild, [root.id, rolledChild.id], false),
      false
    );
    assert.equal(
      isCachedBranchStaleForChecksMode(rollFreeChild, [root.id], false),
      false
    );
    assert.equal(
      isCachedBranchStaleForChecksMode(rolledChild, [root.id], true),
      false
    );
  });

  it("QA-5: concurrent LocalFileStoryStore sibling writes preserve all 3 branches without clobbering", async () => {
    const story = makeTestStory([
      { id: "c-a", label: "Path A", tone: "sharp-eye", risk: "low", check: null },
      { id: "c-b", label: "Path B", tone: "iron-nerve", risk: "high", check: null },
      { id: "c-c", label: "Path C", tone: "sharp-eye", risk: "medium", check: null },
    ]);
    story.id = "story-concurrent-1a";
    await store.createStory(story);
    const root = story.nodes[story.rootNodeId];

    await Promise.all(
      ["c-a", "c-b", "c-c"].map((choiceId, idx) =>
        store.saveDraftNode(story.id, {
          ...root,
          id: `node-branch-${idx}`,
          parentNodeId: root.id,
          fromChoiceId: choiceId,
          fromChoiceLabel: `Choice ${choiceId}`,
          depth: 1,
          checkResult: undefined,
          memorySummary: `Branch ${choiceId}`,
        })
      )
    );

    const reloaded = await store.getStory(story.id);
    assert.ok(reloaded);
    assert.equal(Object.keys(reloaded.nodes).length, 4);
    assert.ok(reloaded.nodes["node-branch-0"]);
    assert.ok(reloaded.nodes["node-branch-1"]);
    assert.ok(reloaded.nodes["node-branch-2"]);
  });
});
