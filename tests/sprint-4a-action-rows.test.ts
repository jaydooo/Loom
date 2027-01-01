import assert from "node:assert/strict";
import { test } from "node:test";
import { getDecisionRows, getCheckKey, resolvePrefetchCheckRoll, resolveChoiceHotkey, reflectionVoice } from "@/lib/game/checks";
import { getChoiceBadge, difficultyColors } from "@/lib/game/choice-details";
import { DEFAULT_MODEL_CONFIG } from "@/lib/game/model-catalog";
import { generateBeat } from "@/lib/ai/story-generator";
import { buildContinuationPrompt, createInitialGameState, readFailureReflection } from "@/lib/game/state-engine";
import type { Story, StoryNode } from "@/lib/game/types";

function harbor() {
  const voices = [
    { id: "echo", name: "Inland Echo", startingLevel: 5, persona: "Listen", color: "#a78bfa" },
    { id: "nerve", name: "Iron Nerve", startingLevel: 3, persona: "Act", color: "#e07a5f" },
  ];
  const stateSnapshot = createInitialGameState(voices);
  stateSnapshot.items = [{
    id: "boots", name: "Oilskin Boots", slot: "outerwear", description: "Warm",
    visualDetail: "Dark", statBonuses: { nerve: 1 },
  }];
  stateSnapshot.equippedItemIds = { outerwear: "boots" };
  const createdAt = "2026-12-31T08:00:00.000Z";
  const node: StoryNode = {
    id: "harbor", parentNodeId: null, fromChoiceId: null, fromChoiceLabel: null, depth: 0,
    sceneTitle: "Listening Post", locationId: "archive", mood: "tense", narration: "Salt fog.",
    dialogue: [], innerVoices: [], stateSnapshot, statePatch: {}, memorySummary: "",
    createdAt, generatedBy: "mock",
    choices: [
      { id: "tune", label: "Tune the receiver.", tone: "analytical", risk: "low", check: null },
      { id: "ask", label: "Maren, move your hand.", tone: "psyche", risk: "medium",
        check: { kind: "white", stat: "echo", difficulty: 10, difficultyLabel: "Medium",
          obstacleId: "maren-hand", relevantClueTags: ["harbor-ledger"] } },
      { id: "skiff", label: "Take the skiff.", tone: "visceral", risk: "high",
        check: { kind: "red", stat: "nerve", difficulty: 12, difficultyLabel: "Challenging",
          obstacleId: "storm-gate" } },
    ],
  };
  const story: Story = {
    id: "story", title: "Broadcast", genre: "Noir", premise: "", artStyle: "Oil",
    createdAt, updatedAt: createdAt, rootNodeId: node.id, currentNodeId: node.id,
    modelConfig: { ...DEFAULT_MODEL_CONFIG }, voices, characters: {}, locations: {},
    nodes: { [node.id]: node }, visitedNodeIds: [node.id],
  };
  return { story, node };
}

const open = { modalOpen: false, hasHiddenBeats: false, busy: false, enableSkillChecks: true };

test("choices expose difficulty and odds independently of the hidden retry rule", () => {
  const { story, node } = harbor();
  const before = structuredClone(story);
  const rows = getDecisionRows(story, node, true);
  const badges = rows.map(row => getChoiceBadge(story, row, true));
  assert.equal(story.modelConfig.showLookaheadPips, false);
  assert.deepEqual(badges, [
    null,
    { stat: "echo", difficulty: "Medium", odds: 83, outcome: null },
    { stat: "nerve", difficulty: "Challenging", odds: 42, outcome: null },
  ]);
  assert.equal(rows[2].gate?.presentation?.modifiers[0].delta, 1);
  assert.equal(getChoiceBadge(story, rows[2], false), null);
  assert.deepEqual(story, before);
  node.choices[2].check!.kind = "white";
  assert.deepEqual(getChoiceBadge(story, getDecisionRows(story, node, true)[2], true), badges[2]);
  assert.equal(difficultyColors.Challenging, difficultyColors.Hard);
  assert.equal(new Set(Object.values(difficultyColors)).size, 3);
});

test("a spent action disappears and the next displayed number selects the correct branch", () => {
  const { story, node } = harbor();
  node.stateSnapshot.spentRedChecks = { "obstacle::storm-gate": true };
  node.choices.push({ ...node.choices[0], id: "listen", label: "Listen." });
  const rows = getDecisionRows(story, node, true);
  assert.deepEqual(rows.map(r => r.choice.id), ["tune", "ask", "listen"]);
  assert.equal(resolveChoiceHotkey(story, node, "3", open), "listen");
  assert.equal(resolveChoiceHotkey(story, node, "4", open), null);
  node.choices[2].check!.kind = "white";
  assert.deepEqual(getDecisionRows(story, node, true).map(r => r.choice.id), ["tune", "ask", "listen"]);
  assert.equal(resolveChoiceHotkey(story, node, "3", { ...open, busy: true }), null);
});

test("draft rolls stay private and replays retain their original outcome and odds", () => {
  const { story, node } = harbor();
  const choice = node.choices[2];
  const child: StoryNode = {
    ...node, id: "child", parentNodeId: node.id, fromChoiceId: choice.id, isDraft: true,
    checkResult: resolvePrefetchCheckRoll(story, node, choice, true, [2, 3]),
  };
  story.nodes.child = child;
  node.stateSnapshot.stats.nerve++;
  const badge = () => getChoiceBadge(story, getDecisionRows(story, node, true)[2], true);
  assert.notEqual(badge()?.odds, 42);
  assert.equal(badge()?.outcome, null);
  child.isDraft = false;
  assert.deepEqual(badge(), { stat: "nerve", difficulty: "Challenging", odds: 42, outcome: "Failed" });
  child.checkResult = undefined;
  assert.equal(badge(), null);
});

test("writer receives one request, a failed action stays dim, and new evidence removes the thought", async t => {
  const { story, node } = harbor();
  const choice = node.choices[1];
  const result = resolvePrefetchCheckRoll(story, node, choice, true, [1, 2])!;
  const thought = "His signature might change her mind.";
  const config = { ...story.modelConfig, textProvider: "custom" as const,
    textModel: "local-test", customBaseUrl: "http://127.0.0.1:3311/v1", enableInnerVoices: false };
  const prompts: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    prompts.push(String(init.body));
    const data = {
      sceneTitle: "Listening Post", locationId: node.locationId, mood: "tense",
      narration: "Maren holds the dial still.", dialogue: [], innerVoices: [],
      failureReflection: thought, memorySummary: "Maren wants proof.",
      choices: ["Look for the ledger.", "Wait."].map((label, i) => ({
        id: "move-" + i, label, tone: "echo", hint: null, risk: null, checkKind: "none",
        checkStat: null, checkDifficulty: null, obstacleId: null, targetCharacterId: null, relevantClueTags: [],
      })),
      statePatch: { addInventory: [], removeInventory: [], setFlags: [], relationshipDeltas: [],
        statDeltas: [], equipChanges: [], itemDetails: [], conditionNote: null },
      newCharacters: [], newLocations: [], newVoices: [],
    };
    return Response.json({ id: "offline", model: "local-test", created: 1, object: "chat.completion",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(data) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 100, completion_tokens: 90, total_tokens: 190 } });
  });
  const beat = await generateBeat(story, node, choice, config, "local", undefined, result);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /failureReflection/);
  assert.match(prompts[0], /private, unspoken thought/);
  const child: StoryNode = JSON.parse(JSON.stringify(beat.node));
  const nextPrompt = buildContinuationPrompt(story, child, child.choices[0]);
  assert.match(nextPrompt, /maren-hand \(clue tags: [^)]*harbor-ledger/);
  assert.doesNotMatch(nextPrompt, /obstacle::maren-hand/);
  const rows = () => getDecisionRows(story, child, true);
  assert.equal(rows()[1].reflection?.text, thought);
  assert.equal(rows()[1].reflection?.voiceId, undefined);
  assert.equal(rows()[1].gate, null);
  assert.equal(resolveChoiceHotkey(story, child, "2", open), null);
  assert.equal(resolveChoiceHotkey(story, child, "3", open), child.choices[1].id);
  assert.equal(getDecisionRows(story, child, false).length, 2);
  assert.deepEqual(node.stateSnapshot.failedWhiteChecks, {});
  child.choices.splice(1, 0, { ...choice, id: "ask-again" });
  assert.equal(rows().length, 3);
  assert.equal(rows()[1].gate?.allowed, false);
  assert.equal(rows()[1].reflection?.text, thought);
  assert.equal(getChoiceBadge(story, rows()[1], true), null);
  child.stateSnapshot.flags["harbor-ledger"] = true;
  assert.equal(rows()[1].reflection, undefined);
  assert.equal(resolveChoiceHotkey(story, child, "2", open), "ask-again");
  assert.equal(getChoiceBadge(story, rows()[1], true)?.odds, 97);
  const red = node.choices[2];
  const miss = resolvePrefetchCheckRoll(story, node, red, true, [2, 2]);
  const other = await generateBeat(story, node, red, config, "local", undefined, miss);
  assert.equal(prompts.length, 2);
  assert.doesNotMatch(prompts[1], /failureReflection/);
  assert.match(prompts[1], /This action is spent/);
  assert.deepEqual(other.node.stateSnapshot.failedWhiteChecks, {});
  assert.equal(other.node.stateSnapshot.spentRedChecks?.[getCheckKey(node.id, red)], true);
  const laterPrompt = buildContinuationPrompt(story, other.node, other.node.choices[0]);
  assert.match(laterPrompt, /Spent red checks.*storm-gate/);
  assert.doesNotMatch(laterPrompt, /obstacle::storm-gate/);

  const aside = Array.from({ length: 16 }, (_, i) => ({ ...choice, id: "ask-" + i }))
    .find(candidate => reflectionVoice(node.id, candidate.id, result, true))!;
  node.choices[1] = aside;
  const voiced = await generateBeat(story, node, aside, { ...config, enableInnerVoices: true }, "local", undefined, result);
  assert.equal(prompts.length, 3);
  assert.match(prompts[2], /aside from inner voice/);
  assert.deepEqual(getDecisionRows(story, voiced.node, true)[1].reflection, { text: thought, voiceId: "echo" });
});

test("occasional voice interventions are stable, opt out cleanly and never announce a retry", () => {
  const { story, node } = harbor();
  const c = node.choices[1];
  const result = resolvePrefetchCheckRoll(story, node, c, true, [1, 2])!;
  const speakers = Array.from({ length: 100 }, (_, i) => reflectionVoice(String(i), c.id, result, true));
  const count = speakers.filter(Boolean).length;
  assert.ok(count >= 15 && count <= 35);
  const id = String(speakers.indexOf("echo"));
  assert.equal(reflectionVoice(id, c.id, result, true), "echo");
  assert.equal(reflectionVoice(id, c.id, result, false), undefined);
  assert.equal(reflectionVoice(id, c.id, { ...result, kind: "red" }, true), undefined);
  assert.equal(reflectionVoice(id, c.id, { ...result, passed: true }, true), undefined);
  assert.match(buildContinuationPrompt(story, node, c, result, true, "echo"), /aside from inner voice "echo"/);
  assert.doesNotMatch(buildContinuationPrompt(story, node, c, { ...result, passed: true }), /failureReflection/);
  assert.deepEqual(readFailureReflection("You saw which drawer she closed.", "echo"),
    { text: "You saw which drawer she closed.", voiceId: "echo" });
  for (const bad of [null, "", "Try again later.", "Roll again", "+2 stats", "One attempt", "Repeatable", "x".repeat(200)]) {
    assert.equal(readFailureReflection(bad), undefined);
  }
});
