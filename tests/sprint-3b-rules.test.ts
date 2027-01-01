import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeChoices } from "@/lib/ai/story-generator";
import {
  buildFailedWhiteCheckRecord,
  calculate2d6Odds,
  computeCheckModifiers,
  evaluateChoiceAction,
  evaluateWhiteCheckStatus,
  getCheckKey,
  getChoiceCheckPresentation,
  isRedCheckSpent,
  isWhiteCheckLocked,
  resolveChoiceHotkey,
  resolvePrefetchCheckRoll,
  resolveSocialTargetCharacterId,
  roll2d6Check,
} from "@/lib/game/checks";
import { DEFAULT_MODEL_CONFIG } from "@/lib/game/model-catalog";
import { applyStatePatch, createInitialGameState } from "@/lib/game/state-engine";
import { computeDraftRevisionKey } from "@/lib/game/world-lineage";
import type {
  Choice,
  ChoiceCheck,
  ModelConfig,
  OwnedItem,
  Story,
  StoryNode,
  StoryVoice,
} from "@/lib/game/types";
import { LocalFileStoryStore } from "@/lib/storage/file-store";
import { SupabaseStoryStore } from "@/lib/storage/supabase-store";
import type { StoryStore } from "@/lib/storage/types";

function clone<T>(value: T): T {
  return structuredClone(value);
}

const VOICES: StoryVoice[] = [
  { id: "insight", name: "Sharp Eye", persona: "Reads physical clues.", color: "#5cb6d4", startingLevel: 4 },
  { id: "psyche", name: "Inland Echo", persona: "Reads silence and trust.", color: "#a578d6", startingLevel: 4 },
  { id: "resolve", name: "Iron Nerve", persona: "Holds steady under threat.", color: "#d05147", startingLevel: 4 },
  { id: "clout", name: "Velvet Tongue", persona: "Persuades speakers.", color: "#d9a952", startingLevel: 4 },
];

const MODEL_CONFIG: ModelConfig = {
  ...DEFAULT_MODEL_CONFIG,
  textProvider: "mock",
  imageProvider: "mock",
  voiceProvider: "off",
  enableSkillChecks: true,
};

function makeItem(partial: Partial<OwnedItem> & { id: string; name: string }): OwnedItem {
  return {
    slot: "rightHand",
    description: partial.name,
    visualDetail: partial.name.toLowerCase(),
    ...partial,
  };
}

function makeFixtureStory(id = "story-3b"): Story {
  const now = new Date().toISOString();
  const baseState = createInitialGameState(VOICES);
  const root: StoryNode = {
    id: "node-root",
    parentNodeId: null,
    fromChoiceId: null,
    fromChoiceLabel: null,
    depth: 0,
    sceneTitle: "Harbor Archive",
    locationId: "harbor-archive",
    mood: "mysterious",
    narration: "Rain drums on the chart table beside the ledger.",
    dialogue: [
      { speakerId: "maren-vance", expression: "guarded", text: "You shouldn't touch that ledger." },
      { speakerId: "kestrel", expression: "amused", text: "Make him an offer, inspector." },
    ],
    choices: [
      {
        id: "ledger-check",
        label: "Press Maren on the missing ledger page.",
        tone: "insight",
        risk: "medium",
        check: {
          kind: "white",
          stat: "insight",
          difficulty: 10,
          difficultyLabel: "Medium",
          obstacleId: "harbor-ledger-lock",
          targetCharacterId: "maren-vance",
          relevantClueTags: ["harbor-ledger", "missing-receipt"],
        },
      },
      {
        id: "persuade-kestrel",
        label: "Win over the second speaker across the table.",
        tone: "clout",
        risk: "medium",
        check: {
          kind: "white",
          stat: "clout",
          difficulty: 10,
          difficultyLabel: "Medium",
          obstacleId: "kestrel-favor",
          targetCharacterId: "kestrel",
        },
      },
      {
        id: "skiff-run",
        label: "Take the skiff before the storm gate closes.",
        tone: "resolve",
        risk: "high",
        check: {
          kind: "red",
          stat: "resolve",
          difficulty: 12,
          difficultyLabel: "Challenging",
          obstacleId: "storm-gate-skiff",
          targetCharacterId: null,
        },
      },
      {
        id: "quiet-listen",
        label: "Stay quiet and listen.",
        tone: "psyche",
        risk: "low",
        check: null,
      },
    ],
    statePatch: {},
    stateSnapshot: {
      ...baseState,
      items: [],
      inventory: [],
      equippedItemIds: {
        head: null,
        outerwear: null,
        outfit: null,
        accessory: null,
        leftHand: null,
        rightHand: null,
      },
      equipped: {
        head: null,
        outerwear: null,
        outfit: null,
        accessory: null,
        leftHand: null,
        rightHand: null,
      },
      relationships: {
        "maren-vance": { score: 2, note: "Trusts you" },
        kestrel: { score: -2, note: "Suspicious" },
      },
    },
    memorySummary: "Opened at Harbor Archive.",
    createdAt: now,
    generatedBy: "mock/test",
    isDraft: false,
    committedAt: now,
  };

  return {
    id,
    title: "The Salt-Glass Signal",
    genre: "Coastal Noir",
    premise: "Tomorrow's ledger arrives over shortwave.",
    artStyle: "Impasto oil painting",
    createdAt: now,
    updatedAt: now,
    currentNodeId: root.id,
    rootNodeId: root.id,
    modelConfig: clone(MODEL_CONFIG),
    voices: clone(VOICES),
    characters: {
      "maren-vance": {
        id: "maren-vance",
        name: "Maren Vance",
        role: "Archivist",
        bio: "Guards the tide ledger.",
        visualPrompt: "Archivist",
        accentColor: "#5cb6d4",
        portraits: {},
      },
      kestrel: {
        id: "kestrel",
        name: "Kestrel",
        role: "Courier",
        bio: "Runs the skiff.",
        visualPrompt: "Courier",
        accentColor: "#d9a952",
        portraits: {},
      },
    },
    locations: {
      "harbor-archive": {
        id: "harbor-archive",
        name: "Harbor Archive",
        description: "Chart room.",
        visualPrompt: "Chart room",
        moodColor: "#d9a952",
      },
    },
    nodes: { [root.id]: root },
    visitedNodeIds: [root.id],
    branchProvenanceVersion: 2,
    artCache: {},
  };
}

function createSimulatedSupabaseClient3B() {
  const stories = new Map<string, Record<string, unknown>>();
  const storyNodes = new Map<string, Record<string, unknown>>();
  let lock: Promise<void> = Promise.resolve();

  const withTxLock = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    const prev = lock;
    let release!: () => void;
    lock = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };

  const createQuery = (table: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let action: "select" | "insert" | "update" | "delete" = "select";
    let payload: Record<string, unknown> | Array<Record<string, unknown>> | null =
      null;
    const getMap = () => (table === "stories" ? stories : storyNodes);
    const run = async () => {
      const map = getMap();
      if (action === "insert") {
        const items = Array.isArray(payload) ? payload : payload ? [payload] : [];
        for (const item of items) map.set(String(item.id), clone(item));
        return { data: clone(payload), error: null };
      }
      const matches = Array.from(map.values()).filter((r) =>
        filters.every((fn) => fn(r))
      );
      if (action === "update") {
        const out: Array<Record<string, unknown>> = [];
        for (const row of matches) {
          const next = { ...row, ...clone(payload as Record<string, unknown>) };
          map.set(String(row.id), next);
          out.push(clone(next));
        }
        return { data: out, error: null };
      }
      return { data: matches.map((r) => clone(r)), error: null };
    };
    const builder = {
      select: () => builder,
      insert: (v: Record<string, unknown> | Array<Record<string, unknown>>) => {
        action = "insert";
        payload = v;
        return builder;
      },
      update: (v: Record<string, unknown>) => {
        action = "update";
        payload = v;
        return builder;
      },
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return builder;
      },
      is: (col: string, val: unknown) => {
        filters.push((r) => (val === null ? r[col] == null : r[col] === val));
        return builder;
      },
      maybeSingle: async () => {
        const res = await run();
        const rows = Array.isArray(res.data) ? res.data : [];
        return { data: rows[0] ?? null, error: null };
      },
      single: async () => {
        const res = await run();
        const rows = Array.isArray(res.data) ? res.data : [];
        return { data: rows[0] ?? null, error: null };
      },
      then: (
        onFulfilled?: (v: { data: unknown; error: null }) => unknown,
        onRejected?: (e: unknown) => unknown
      ) => run().then(onFulfilled, onRejected),
    };
    return builder;
  };

  return {
    from: (table: string) => createQuery(table),
    rpc: async (name: string, args: Record<string, unknown>) =>
      withTxLock(() => {
        if (name === "loom_commit_node") {
          const story = stories.get(String(args.p_story_id));
          const node = storyNodes.get(String(args.p_node_id));
          if (!story || !node) return { data: { status: "not_found" }, error: null };
          const visited = Array.isArray(story.visited_node_ids)
            ? ([...story.visited_node_ids] as string[])
            : [];
          const committed =
            typeof node.is_draft === "boolean"
              ? !node.is_draft
              : visited.includes(String(node.id));
          if (args.p_mode === "advance") {
            if (args.p_expected_parent_id && node.parent_node_id !== args.p_expected_parent_id) {
              return {
                data: {
                  status: "conflict",
                  reason: "parent_mismatch",
                  currentNodeId: story.current_node_id,
                  visitedNodeIds: visited,
                  updatedAt: story.updated_at,
                },
                error: null,
              };
            }
            if (story.current_node_id === node.id && committed) {
              return {
                data: {
                  status: "committed",
                  wasDraft: false,
                  currentNodeId: story.current_node_id,
                  visitedNodeIds: visited,
                  updatedAt: story.updated_at,
                },
                error: null,
              };
            }
          }
          node.is_draft = false;
          node.committed_at = new Date().toISOString();
          story.current_node_id = node.id;
          if (!visited.includes(String(node.id))) visited.push(String(node.id));
          story.visited_node_id = visited;
          story.visited_node_ids = visited;
          story.updated_at = new Date().toISOString();
          return {
            data: {
              status: "committed",
              wasDraft: !committed,
              currentNodeId: story.current_node_id,
              visitedNodeIds: visited,
              updatedAt: story.updated_at,
            },
            error: null,
          };
        }
        return { data: null, error: { message: `Unknown rpc: ${name}` } };
      }),
  } as unknown as SupabaseClient;
}

describe("Sprint 3B-1 — Eligibility, socks vs clue swap, anti-cheese, and persistent obstacles", () => {
  it("socks do NOT reopen a failed ledger check; swapping socks for a relevant clue DOES reopen with constant count", () => {
    const story = makeFixtureStory();
    const root = story.nodes[story.rootNodeId];
    const ledgerChoice = root.choices[0];
    const check = ledgerChoice.check!;
    const checkKey = getCheckKey(root.id, ledgerChoice);
    assert.equal(checkKey, "obstacle::harbor-ledger-lock");

    // Pre-own a +1 insight lens stowed in pack + dry socks placeholder slot at fail time.
    const stowedLens = makeItem({
      id: "item-lens-owned",
      name: "Owned Loupe",
      slot: "rightHand",
      statBonuses: { insight: 1 },
    });
    const oldToken = makeItem({
      id: "item-old-button",
      name: "Brass Button",
      slot: "accessory",
    });
    root.stateSnapshot.items = [stowedLens, oldToken];
    root.stateSnapshot.inventory = [stowedLens.name, oldToken.name];

    const failRecord = buildFailedWhiteCheckRecord(
      story,
      root,
      ledgerChoice,
      check,
      2,
      VOICES
    );
    const failedState = applyStatePatch(
      root.stateSnapshot,
      {},
      "Missed the ledger crease.",
      2,
      {
        checkKey,
        result: roll2d6Check(check, 4, [], [1, 1]),
        failedWhiteRecord: failRecord,
      },
      VOICES
    );
    const failedNode: StoryNode = { ...clone(root), stateSnapshot: failedState };
    const lockedGate = evaluateChoiceAction(story, failedNode, ledgerChoice.id, true);
    assert.equal(lockedGate.blockReason, "locked_white_check");
    assert.equal(
      lockedGate.unlockHint,
      "needs relevant clue (Harbor ledger / Missing receipt) or +stat"
    );

    // 1. Add wool socks -> inventory grows (2 -> 3), yet check stays LOCKED!
    const withSocks = applyStatePatch(
      failedState,
      {
        addItems: [
          {
            name: "Dry Wool Socks",
            slot: "accessory",
            description: "Warm dry socks.",
            visualDetail: "folded wool socks",
            clueTags: [],
          },
        ],
      },
      "Found socks.",
      3,
      undefined,
      VOICES
    );
    assert.equal(withSocks.items?.length, 3);
    assert.equal(
      isWhiteCheckLocked(withSocks, checkKey, check, VOICES, story),
      true
    );

    // 2. Anti-cheese: equipping already-owned loupe (+1 insight) does NOT unlock!
    const withOwnedGear = clone(withSocks);
    withOwnedGear.equippedItemIds = {
      ...withOwnedGear.equippedItemIds,
      rightHand: stowedLens.id,
    };
    assert.equal(
      isWhiteCheckLocked(withOwnedGear, checkKey, check, VOICES, story),
      true
    );

    // 3. Swap out socks for a relevant clue (`missing-receipt`): pack count stays CONSTANT (3 -> 3) yet UNLOCKS!
    const swappedState = applyStatePatch(
      withSocks,
      {
        removeInventory: ["Dry Wool Socks"],
        addItems: [
          {
            name: "Torn Archive Receipt",
            slot: "leftHand",
            description: "Dated page matching the missing ledger margin.",
            visualDetail: "folded torn paper slip",
            clueTags: ["missing-receipt"],
          },
        ],
      },
      "Traded socks for receipt.",
      4,
      undefined,
      VOICES
    );
    assert.equal(swappedState.items?.length, 3);
    const statusAfterSwap = evaluateWhiteCheckStatus(
      story,
      swappedState,
      checkKey,
      check,
      undefined,
      VOICES
    );
    assert.equal(statusAfterSwap.locked, false);
    assert.equal(statusAfterSwap.unlockedBy, "clue");

    // 4. Raising base stat unlocks; equipping a brand-new +1 item also unlocks.
    const statUp = clone(failedState);
    statUp.stats.insight = 5;
    assert.equal(
      evaluateWhiteCheckStatus(story, statUp, checkKey, check, undefined, VOICES)
        .unlockedBy,
      "stat"
    );
    const withBrandNewLens = applyStatePatch(
      failedState,
      {
        addItems: [
          {
            id: "item-new-prism",
            name: "New Signal Prism",
            slot: "rightHand",
            description: "Fresh optics.",
            visualDetail: "amber glass prism",
            statBonuses: { insight: 1 },
          },
        ],
        equipChanges: { rightHand: "item-new-prism" },
      },
      "Found new prism.",
      3,
      undefined,
      VOICES
    );
    assert.equal(
      evaluateWhiteCheckStatus(
        story,
        withBrandNewLens,
        checkKey,
        check,
        undefined,
        VOICES
      ).unlockedBy,
      "gear"
    );
  });

  it("persists spent red checks across scenes with same obstacleId while keeping unrelated checks with identical wording open", () => {
    const story = makeFixtureStory();
    const root = story.nodes[story.rootNodeId];
    const skiffChoice = root.choices[2];
    const checkKey = getCheckKey(root.id, skiffChoice);
    assert.equal(checkKey, "obstacle::storm-gate-skiff");

    const afterRedState = applyStatePatch(
      root.stateSnapshot,
      {},
      "Tried the skiff.",
      2,
      { checkKey, result: roll2d6Check(skiffChoice.check!, 4, [], [2, 2]) },
      VOICES
    );

    const laterNode: StoryNode = {
      ...clone(root),
      id: "node-later-pier",
      parentNodeId: root.id,
      depth: 1,
      stateSnapshot: afterRedState,
      choices: [
        {
          id: "skiff-again",
          label: skiffChoice.label,
          tone: "resolve",
          check: {
            kind: "red",
            stat: "resolve",
            difficulty: 12,
            difficultyLabel: "Challenging",
            obstacleId: "storm-gate-skiff",
          },
        },
        {
          id: "other-skiff",
          label: skiffChoice.label, // Identical wording, DIFFERENT obstacle!
          tone: "resolve",
          check: {
            kind: "red",
            stat: "resolve",
            difficulty: 12,
            difficultyLabel: "Challenging",
            obstacleId: "north-cove-dinghy",
          },
        },
      ],
    };

    assert.equal(
      isRedCheckSpent(laterNode.stateSnapshot, getCheckKey(laterNode.id, laterNode.choices[0]), laterNode.choices[0].check!),
      true
    );
    assert.equal(
      evaluateChoiceAction(story, laterNode, "skiff-again", true).blockReason,
      "spent_red_check"
    );
    assert.equal(
      evaluateChoiceAction(story, laterNode, "other-skiff", true).allowed,
      true
    );

    // Timeline isolation: root node (alternate branch) stays available!
    assert.equal(
      evaluateChoiceAction(story, root, skiffChoice.id, true).allowed,
      true
    );
  });

  it("preserves legacy pre-3B failed white check inventory fallback & normalizeChoices metadata", () => {
    const story = makeFixtureStory();
    const legacyChoice: Choice = {
      id: "old-check",
      label: "Inspect the lock.",
      tone: "insight",
      check: { kind: "white", stat: "insight", difficulty: 10, difficultyLabel: "Medium" },
    };
    const legacyState = {
      ...createInitialGameState(VOICES),
      failedWhiteChecks: {
        "node-root::old-check": {
          failedAtTurn: 2,
          statAtFail: 4,
          inventoryCountAtFail: 0,
        },
      },
    };
    assert.equal(
      isWhiteCheckLocked(legacyState, "node-root::old-check", legacyChoice.check!, VOICES, story),
      true
    );
    const withOneItem = { ...legacyState, inventory: ["Any Clue"] };
    assert.equal(
      isWhiteCheckLocked(withOneItem, "node-root::old-check", legacyChoice.check!, VOICES, story),
      false
    );

    const normalized = normalizeChoices(
      [
        {
          id: "talk-kestrel",
          label: "Lean past Maren and ask Kestrel directly.",
          tone: "clout",
          hint: null,
          risk: "medium",
          checkKind: "white",
          checkStat: "clout",
          checkDifficulty: "Medium",
          obstacleId: "Kestrel Deal!",
          targetCharacterId: "kestrel",
          relevantClueTags: ["Harbor Authority", "harbor-authority"],
        },
        {
          id: "non-social",
          label: "Walk away.",
          tone: "resolve",
          hint: null,
          risk: "low",
          checkKind: "none",
          checkStat: null,
          checkDifficulty: null,
          obstacleId: "ignored",
          targetCharacterId: null,
          relevantClueTags: [],
        },
      ],
      true,
      VOICES
    );
    assert.equal(normalized[0].check?.obstacleId, "kestrel-deal");
    assert.equal(normalized[0].check?.targetCharacterId, "kestrel");
    assert.deepEqual(normalized[0].check?.relevantClueTags, ["harbor-authority"]);
    assert.equal(normalized[1].check, null);
  });

  it("QA-3B: computeDraftRevisionKey is immune to Postgres jsonb key reordering in v2 failedWhiteChecks", () => {
    const a = makeFixtureStory("rev-a");
    const b = makeFixtureStory("rev-b");
    a.nodes["node-root"].stateSnapshot.failedWhiteChecks = {
      "obstacle::lock": {
        rulesVersion: 2,
        failedAtTurn: 2,
        attemptCount: 1,
        statAtFail: 4,
        effectiveStatAtFail: 5,
        inventoryCountAtFail: 2,
        ownedItemIdsAtFail: ["id-b", "id-a"],
        relevantCluesAtFail: ["tag-2", "tag-1"],
        expectedClueTags: ["exp-2", "exp-1"],
      },
    };
    b.nodes["node-root"].stateSnapshot.failedWhiteChecks = {
      "obstacle::lock": {
        expectedClueTags: ["exp-1", "exp-2"],
        relevantCluesAtFail: ["tag-1", "tag-2"],
        ownedItemIdsAtFail: ["id-a", "id-b"],
        inventoryCountAtFail: 2,
        effectiveStatAtFail: 5,
        statAtFail: 4,
        attemptCount: 1,
        failedAtTurn: 2,
        rulesVersion: 2,
      },
    };
    assert.equal(
      computeDraftRevisionKey(a, a.nodes["node-root"], a.modelConfig),
      computeDraftRevisionKey(b, b.nodes["node-root"], b.modelConfig)
    );
  });
});

describe("Sprint 3B-2 — Explainable modifiers, target NPC trust, and 36-pair dice verification", () => {
  it("removes keyword and inventory-size 'Field evidence' guesses; applies only explicit gear, clue tags, and target NPC trust", () => {
    const story = makeFixtureStory();
    const root = story.nodes[story.rootNodeId];

    // Pack 5 unrelated items whose names contain old keywords ("receiver", "ledger", "badge", "coat", "lantern")
    // but have NO clueTags and are NOT equipped.
    const unrelatedItems: OwnedItem[] = [
      makeItem({ id: "i1", name: "Broken Receiver" }),
      makeItem({ id: "i2", name: "Old Ledger" }),
      makeItem({ id: "i3", name: "Tarnished Badge" }),
      makeItem({ id: "i4", name: "Wet Coat", slot: "outerwear" }),
      makeItem({ id: "i5", name: "Brass Lantern" }),
    ];
    root.stateSnapshot.items = unrelatedItems;
    root.stateSnapshot.inventory = unrelatedItems.map((i) => i.name);

    const plainCheck: ChoiceCheck = {
      kind: "white",
      stat: "insight",
      difficulty: 10,
      difficultyLabel: "Medium",
      obstacleId: "untagged-door",
      targetCharacterId: null,
    };
    assert.deepEqual(
      computeCheckModifiers(story, root, { id: "c1", label: "Check the lock.", tone: "insight", check: plainCheck }, plainCheck),
      []
    );

    // Add an explicit clue item matching `harbor-ledger` -> explains `+1 (clue)`.
    root.stateSnapshot.items.push(
      makeItem({
        id: "i-clue",
        name: "Torn Tide Sheet",
        clueTags: ["harbor-ledger"],
      })
    );
    const ledgerMods = computeCheckModifiers(
      story,
      root,
      root.choices[0],
      root.choices[0].check!
    );
    assert.deepEqual(ledgerMods, [
      { label: "Torn Tide Sheet (clue)", delta: 1 },
      { label: "Maren's trust", delta: 1 },
    ]);

    // Persuading the 2nd speaker (Kestrel, score -2) uses Kestrel's trust (-1), NOT Maren's (+2)!
    const kestrelMods = computeCheckModifiers(
      story,
      root,
      root.choices[1],
      root.choices[1].check!
    );
    assert.deepEqual(kestrelMods, [{ label: "Kestrel wary", delta: -1 }]);

    // Legacy omitted targetCharacterId: unique mention of "Kestrel" resolves Kestrel;
    // multi-speaker choice naming nobody returns null (never blindly picks dialogue[0]!).
    const omittedNamed: Choice = {
      id: "legacy-kestrel",
      label: "Charm Kestrel into lending the skiff.",
      tone: "clout",
      check: { kind: "white", stat: "clout", difficulty: 10, difficultyLabel: "Medium" },
    };
    assert.equal(
      resolveSocialTargetCharacterId(story, root, omittedNamed, omittedNamed.check!, VOICES[3]),
      "kestrel"
    );
    const omittedAmbiguous: Choice = {
      id: "legacy-ambig",
      label: "Demand the truth from everyone in the room.",
      tone: "clout",
      check: { kind: "white", stat: "clout", difficulty: 10, difficultyLabel: "Medium" },
    };
    assert.equal(
      resolveSocialTargetCharacterId(story, root, omittedAmbiguous, omittedAmbiguous.check!, VOICES[3]),
      null
    );
  });

  it("QA-3B: clue- prefix alias BOTH unlocks a failed check AND grants +1 (clue) modifier consistently", () => {
    const story = makeFixtureStory("story-clue-alias");
    const root = story.nodes[story.rootNodeId];
    const ledgerChoice = root.choices[0];
    const check = ledgerChoice.check!;
    const checkKey = getCheckKey(root.id, ledgerChoice);

    const failRecord = buildFailedWhiteCheckRecord(
      story,
      root,
      ledgerChoice,
      check,
      2,
      VOICES
    );
    const failedState = applyStatePatch(
      root.stateSnapshot,
      {
        addItems: [
          {
            id: "item-prefixed-clue",
            name: "Annotated Harbor Folio",
            slot: "leftHand",
            description: "Tagged with clue- prefix.",
            visualDetail: "annotated folio",
            clueTags: ["clue-harbor-ledger"],
          },
        ],
      },
      "Failed then gained clue-harbor-ledger.",
      2,
      {
        checkKey,
        result: roll2d6Check(check, 4, [], [1, 1]),
        failedWhiteRecord: failRecord,
      },
      VOICES
    );
    const status = evaluateWhiteCheckStatus(
      story,
      failedState,
      checkKey,
      check,
      undefined,
      VOICES
    );
    assert.equal(status.locked, false);
    assert.equal(status.unlockedBy, "clue");

    const updatedNode: StoryNode = { ...clone(root), stateSnapshot: failedState };
    const mods = computeCheckModifiers(story, updatedNode, ledgerChoice, check);
    assert.ok(
      mods.some((m) => m.label === "Annotated Harbor Folio (clue)" && m.delta === 1),
      `expected clue- prefix alias to grant +1 clue modifier, got ${JSON.stringify(mods)}`
    );
  });

  it("exhaustively verifies all 36 dice pairs, Snake Eyes, Boxcars, rounding, and display/server parity", () => {
    const expectedDiff12Table: Array<[number, number]> = [
      [-2, 3],
      [-1, 3],
      [0, 3],
      [1, 8],
      [2, 17],
      [3, 28],
      [4, 42],
      [5, 58],
      [6, 72],
      [7, 83],
      [8, 92],
      [9, 97],
      [10, 97],
    ];
    for (const [bonus, expected] of expectedDiff12Table) {
      assert.equal(
        calculate2d6Odds(12, bonus),
        expected,
        `difficulty 12 with bonus ${bonus} should be ${expected}%`
      );
    }

    for (const difficulty of [8, 10, 12, 14]) {
      for (let totalBonus = -6; totalBonus <= 14; totalBonus += 1) {
        let passes = 0;
        for (let d1 = 1; d1 <= 6; d1 += 1) {
          for (let d2 = 1; d2 <= 6; d2 += 1) {
            const check: ChoiceCheck = {
              kind: "white",
              stat: "insight",
              difficulty,
              difficultyLabel: "Medium",
            };
            const res = roll2d6Check(check, totalBonus, [], [d1, d2]);
            if (d1 === 1 && d2 === 1) {
              assert.equal(res.passed, false);
              assert.equal(res.critical, "failure");
            } else if (d1 === 6 && d2 === 6) {
              assert.equal(res.passed, true);
              assert.equal(res.critical, "success");
            } else {
              assert.equal(res.passed, d1 + d2 + totalBonus >= difficulty);
              assert.equal(res.critical, null);
            }
            if (res.passed) passes += 1;
          }
        }
        const computedOdds = calculate2d6Odds(difficulty, totalBonus);
        assert.equal(computedOdds, Math.round((passes / 36) * 100));
        assert.ok(computedOdds >= 3 && computedOdds <= 97);
      }
    }

    // Exact parity between displayed presentation and server-side prefetch roll.
    const story = makeFixtureStory();
    const root = story.nodes[story.rootNodeId];
    for (const choice of root.choices) {
      const pres = getChoiceCheckPresentation(story, root, choice, true);
      const rolled = resolvePrefetchCheckRoll(story, root, choice, true);
      if (!pres.check) {
        assert.equal(rolled, undefined);
      } else {
        assert.ok(rolled);
        assert.equal(rolled.oddsPercent, pres.oddsPercent);
        assert.deepEqual(rolled.modifiers, pres.modifiers);
        assert.equal(rolled.statValue, pres.statValue);
      }
    }
  });
});

describe("Sprint 3B — Unified rules gate, hotkey bypass & server/store duplicate guards", () => {
  let tmpDir = "";
  let prevBackend: string | undefined;
  let prevDataDir: string | undefined;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "loom-3b-routes-"));
    prevBackend = process.env.LOOM_STORAGE_BACKEND;
    prevDataDir = process.env.LOOM_DATA_DIR;
    process.env.LOOM_STORAGE_BACKEND = "local";
    process.env.LOOM_DATA_DIR = tmpDir;
  });

  after(async () => {
    if (prevBackend === undefined) delete process.env.LOOM_STORAGE_BACKEND;
    else process.env.LOOM_STORAGE_BACKEND = prevBackend;
    if (prevDataDir === undefined) delete process.env.LOOM_DATA_DIR;
    else process.env.LOOM_DATA_DIR = prevDataDir;
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("blocks number-key hotkeys on locked white checks, spent red checks, open modal, or busy requests", () => {
    const story = makeFixtureStory();
    const root = story.nodes[story.rootNodeId];
    root.stateSnapshot.failedWhiteChecks = {
      "obstacle::harbor-ledger-lock": {
        rulesVersion: 2,
        failedAtTurn: 2,
        attemptCount: 1,
        statAtFail: 4,
        effectiveStatAtFail: 4,
        inventoryCountAtFail: 0,
        ownedItemIdsAtFail: [],
        relevantCluesAtFail: [],
        expectedClueTags: ["harbor-ledger"],
      },
    };
    root.stateSnapshot.spentRedChecks = {
      "obstacle::storm-gate-skiff": true,
    };

    const open = { enableSkillChecks: true, hasHiddenBeats: false, modalOpen: false, busy: false };
    assert.equal(resolveChoiceHotkey(story, root, "1", open), null); // locked white
    assert.equal(resolveChoiceHotkey(story, root, "2", open), "persuade-kestrel"); // allowed
    assert.equal(resolveChoiceHotkey(story, root, "3", open), "quiet-listen"); // spent skiff hidden
    assert.equal(resolveChoiceHotkey(story, root, "4", open), null); // only three visible rows
    assert.equal(resolveChoiceHotkey(story, root, "2", { ...open, modalOpen: true }), null);
    assert.equal(resolveChoiceHotkey(story, root, "2", { ...open, busy: true }), null);
    assert.equal(resolveChoiceHotkey(story, root, "2", { ...open, hasHiddenBeats: true }), null);
  });

  it("real prefetch & commit routes return 409 on locked/spent checks and deduplicate concurrent commits", async () => {
    const { getStoryStore } = await import("@/lib/storage");
    const { POST: prefetchPost } = await import("@/app/api/stories/[id]/prefetch/route");
    const { POST: commitPost } = await import("@/app/api/stories/[id]/commit/route");
    const store = getStoryStore();

    const story = makeFixtureStory("story-route-3b");
    const root = story.nodes[story.rootNodeId];
    root.stateSnapshot.failedWhiteChecks = {
      "obstacle::harbor-ledger-lock": {
        rulesVersion: 2,
        failedAtTurn: 2,
        attemptCount: 1,
        statAtFail: 4,
        effectiveStatAtFail: 4,
        inventoryCountAtFail: 0,
        ownedItemIdsAtFail: [],
        relevantCluesAtFail: [],
        expectedClueTags: ["harbor-ledger"],
      },
    };
    root.stateSnapshot.spentRedChecks = {
      "obstacle::storm-gate-skiff": true,
    };

    // Seed pre-existing uncommitted drafts for locked & spent choices (simulating stale drafts).
    story.nodes["draft-locked"] = {
      ...clone(root),
      id: "draft-locked",
      parentNodeId: root.id,
      fromChoiceId: "ledger-check",
      depth: 1,
      isDraft: true,
      committedAt: null,
    };
    story.nodes["draft-spent"] = {
      ...clone(root),
      id: "draft-spent",
      parentNodeId: root.id,
      fromChoiceId: "skiff-run",
      depth: 1,
      isDraft: true,
      committedAt: null,
    };
    story.nodes["draft-ok"] = {
      ...clone(root),
      id: "draft-ok",
      parentNodeId: root.id,
      fromChoiceId: "quiet-listen",
      depth: 1,
      isDraft: true,
      committedAt: null,
    };
    await store.createStory(story, "local-default");

    const lockedPrefetch = await prefetchPost(
      new Request("http://127.0.0.1/api/stories/story-route-3b/prefetch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentNodeId: root.id, choiceId: "ledger-check" }),
      }),
      { params: Promise.resolve({ id: "story-route-3b" }) }
    );
    assert.equal(lockedPrefetch.status, 409);

    const spentPrefetch = await prefetchPost(
      new Request("http://127.0.0.1/api/stories/story-route-3b/prefetch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentNodeId: root.id, choiceId: "skiff-run" }),
      }),
      { params: Promise.resolve({ id: "story-route-3b" }) }
    );
    assert.equal(spentPrefetch.status, 409);

    const lockedCommit = await commitPost(
      new Request("http://127.0.0.1/api/stories/story-route-3b/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nodeId: "draft-locked", mode: "advance", expectedParentNodeId: root.id }),
      }),
      { params: Promise.resolve({ id: "story-route-3b" }) }
    );
    assert.equal(lockedCommit.status, 409);
    const lockedBody = (await lockedCommit.json()) as { code?: string };
    assert.equal(lockedBody.code, "check_unavailable");

    const spentCommit = await commitPost(
      new Request("http://127.0.0.1/api/stories/story-route-3b/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nodeId: "draft-spent", mode: "advance", expectedParentNodeId: root.id }),
      }),
      { params: Promise.resolve({ id: "story-route-3b" }) }
    );
    assert.equal(spentCommit.status, 409);

    // Duplicate concurrent commits on an eligible draft promote at most once.
    const [c1, c2] = await Promise.all([
      commitPost(
        new Request("http://127.0.0.1/api/stories/story-route-3b/commit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nodeId: "draft-ok", mode: "advance", expectedParentNodeId: root.id }),
        }),
        { params: Promise.resolve({ id: "story-route-3b" }) }
      ),
      commitPost(
        new Request("http://127.0.0.1/api/stories/story-route-3b/commit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nodeId: "draft-ok", mode: "advance", expectedParentNodeId: root.id }),
        }),
        { params: Promise.resolve({ id: "story-route-3b" }) }
      ),
    ]);
    assert.equal(c1.status, 200);
    assert.equal(c2.status, 200);
    const b1 = (await c1.json()) as { wasDraft: boolean; visitedNodeIds: string[] };
    const b2 = (await c2.json()) as { wasDraft: boolean; visitedNodeIds: string[] };
    assert.equal([b1.wasDraft, b2.wasDraft].filter(Boolean).length, 1);
    assert.equal(
      b2.visitedNodeIds.filter((id) => id === "draft-ok").length,
      1
    );
  });

  it("blocks uncommitted locked/spent drafts on simulated SupabaseStoryStore as well", async () => {
    const sbStore: StoryStore = new SupabaseStoryStore(
      "https://sim.invalid",
      "sim-key",
      createSimulatedSupabaseClient3B()
    );
    const story = makeFixtureStory("story-sb-3b");
    const root = story.nodes[story.rootNodeId];
    root.stateSnapshot.spentRedChecks = { "obstacle::storm-gate-skiff": true };
    story.nodes["draft-spent"] = {
      ...clone(root),
      id: "draft-spent",
      parentNodeId: root.id,
      fromChoiceId: "skiff-run",
      depth: 1,
      isDraft: true,
      committedAt: null,
    };
    await sbStore.createStory(story, "user-1");

    const blocked = await sbStore.commitNode(
      story.id,
      { nodeId: "draft-spent", mode: "advance", expectedParentNodeId: root.id },
      "user-1"
    );
    assert.equal(blocked.status, "conflict");
    if (blocked.status === "conflict") {
      assert.equal(blocked.reason, "check_unavailable");
    }
  });
});
