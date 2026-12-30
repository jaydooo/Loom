import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as checksModule from "@/lib/game/checks";
import { DEFAULT_MODEL_CONFIG } from "@/lib/game/model-catalog";
import { createInitialGameState } from "@/lib/game/state-engine";
import * as worldLineageModule from "@/lib/game/world-lineage";
import type {
  CharacterProfile,
  LocationProfile,
  ModelConfig,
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

/**
 * Simulated in-memory transactional Supabase client mirroring `supabase/schema.sql`
 * Sprint 2A + 2B RPC semantics (including `parent_state_revision` guards).
 * Does NOT replace verification against a live PostgreSQL / Supabase database.
 */
function createSimulatedSupabaseClient2B() {
  const stories = new Map<string, Record<string, unknown>>();
  const storyNodes = new Map<string, Record<string, unknown>>();
  let lastLock: Promise<void> = Promise.resolve();

  const withTxLock = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    const prev = lastLock;
    let release!: () => void;
    lastLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };

  const hasBranchConflict = (
    storyId: string,
    parentId: unknown,
    choiceId: unknown,
    excludeId?: string
  ): boolean => {
    if (!parentId || !choiceId) return false;
    for (const row of storyNodes.values()) {
      if (
        row.story_id === storyId &&
        row.parent_node_id === parentId &&
        row.from_choice_id === choiceId &&
        row.id !== excludeId
      ) {
        return true;
      }
    }
    return false;
  };

  const createQuery = (table: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let action: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    let payload: Record<string, unknown> | Array<Record<string, unknown>> | null =
      null;
    let orderCol: string | null = null;
    let orderAsc = true;

    const getMap = () => {
      if (table === "stories") return stories;
      if (table === "story_nodes") return storyNodes;
      throw new Error(`Unsupported simulated table: ${table}`);
    };

    const run = async (): Promise<{
      data: unknown;
      error: { message: string; code?: string } | null;
    }> => {
      const map = getMap();

      if (action === "insert") {
        const items = Array.isArray(payload) ? payload : payload ? [payload] : [];
        for (const item of items) {
          const id = String(item.id);
          if (map.has(id)) {
            return {
              data: null,
              error: { message: "duplicate key value", code: "23505" },
            };
          }
          if (
            table === "story_nodes" &&
            hasBranchConflict(
              String(item.story_id),
              item.parent_node_id,
              item.from_choice_id
            )
          ) {
            return {
              data: null,
              error: {
                message:
                  'duplicate key value violates unique constraint "story_nodes_branch_unique"',
                code: "23505",
              },
            };
          }
        }
        for (const item of items) {
          map.set(String(item.id), clone(item));
        }
        return { data: items.map(clone), error: null };
      }

      if (action === "upsert") {
        const items = Array.isArray(payload) ? payload : payload ? [payload] : [];
        for (const item of items) {
          const id = String(item.id);
          if (
            table === "story_nodes" &&
            hasBranchConflict(
              String(item.story_id),
              item.parent_node_id,
              item.from_choice_id,
              id
            )
          ) {
            return {
              data: null,
              error: { message: "branch conflict", code: "23505" },
            };
          }
          map.set(id, clone(item));
        }
        return { data: items.map(clone), error: null };
      }

      const matches = Array.from(map.values()).filter((row) =>
        filters.every((fn) => fn(row))
      );

      if (action === "update") {
        const patch = (payload ?? {}) as Record<string, unknown>;
        const updated: Array<Record<string, unknown>> = [];
        for (const row of matches) {
          const next = { ...row, ...clone(patch) };
          map.set(String(row.id), next);
          updated.push(clone(next));
        }
        return { data: updated, error: null };
      }

      if (action === "delete") {
        for (const row of matches) {
          map.delete(String(row.id));
        }
        return { data: null, error: null };
      }

      const rows = matches.map(clone);
      if (orderCol) {
        rows.sort((a, b) => {
          const av = String(a[orderCol!] ?? "");
          const bv = String(b[orderCol!] ?? "");
          return orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      return { data: rows, error: null };
    };

    const builder = {
      select() {
        if (action !== "update" && action !== "insert" && action !== "upsert") {
          action = "select";
        }
        return builder;
      },
      insert(val: Record<string, unknown> | Array<Record<string, unknown>>) {
        action = "insert";
        payload = val;
        return builder;
      },
      upsert(val: Record<string, unknown> | Array<Record<string, unknown>>) {
        action = "upsert";
        payload = val;
        return builder;
      },
      update(val: Record<string, unknown>) {
        action = "update";
        payload = val;
        return builder;
      },
      delete() {
        action = "delete";
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((row) => row[col] === val);
        return builder;
      },
      is(col: string, val: unknown) {
        filters.push((row) =>
          val === null
            ? row[col] === null || row[col] === undefined
            : row[col] === val
        );
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return builder;
      },
      async maybeSingle() {
        const res = await run();
        if (res.error) return res;
        const arr = res.data as Array<Record<string, unknown>>;
        return { data: arr[0] ?? null, error: null };
      },
      then(
        onFulfilled?: (val: {
          data: unknown;
          error: { message: string; code?: string } | null;
        }) => unknown,
        onRejected?: (reason: unknown) => unknown
      ) {
        return run().then(onFulfilled, onRejected);
      },
    };
    return builder;
  };

  const client = {
    from(table: string) {
      return createQuery(table);
    },
    async rpc(name: string, args: Record<string, unknown>) {
      return withTxLock(() => {
        if (name !== "loom_commit_node") {
          return { data: null, error: { message: `Unknown RPC ${name}` } };
        }
        const storyId = String(args.p_story_id);
        const userId = args.p_user_id ? String(args.p_user_id) : null;
        const nodeId = String(args.p_node_id);
        const mode = String(args.p_mode ?? "advance");
        const expectedParent = args.p_expected_parent_id
          ? String(args.p_expected_parent_id)
          : null;
        const expectedParentRev = args.p_expected_parent_revision
          ? String(args.p_expected_parent_revision)
          : null;
        const liveParentRev = args.p_live_parent_revision
          ? String(args.p_live_parent_revision)
          : null;

        const story = stories.get(storyId);
        if (!story || (userId && story.user_id !== userId)) {
          return { data: { status: "not_found" }, error: null };
        }
        const node = storyNodes.get(nodeId);
        if (!node || node.story_id !== storyId) {
          return { data: { status: "not_found" }, error: null };
        }

        const visited = Array.isArray(story.visited_node_ids)
          ? [...(story.visited_node_ids as string[])]
          : [];
        const alreadyCommitted =
          typeof node.is_draft === "boolean"
            ? !node.is_draft
            : visited.includes(nodeId);
        const now = new Date().toISOString();

        if (mode === "rewind") {
          if (!alreadyCommitted) {
            return {
              data: {
                status: "conflict",
                reason: "uncommitted_rewind_target",
                currentNodeId: story.current_node_id,
                visitedNodeIds: visited,
                updatedAt: story.updated_at,
              },
              error: null,
            };
          }
          if (story.current_node_id !== nodeId) {
            story.current_node_id = nodeId;
            story.updated_at = now;
          }
          return {
            data: {
              status: "committed",
              wasDraft: false,
              currentNodeId: nodeId,
              visitedNodeIds: visited,
              updatedAt: story.updated_at,
            },
            error: null,
          };
        }

        if (expectedParent && node.parent_node_id !== expectedParent) {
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
        if (story.current_node_id === nodeId && alreadyCommitted) {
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
        if (expectedParent && story.current_node_id !== expectedParent) {
          return {
            data: {
              status: "conflict",
              reason: "cursor_mismatch",
              currentNodeId: story.current_node_id,
              visitedNodeIds: visited,
              updatedAt: story.updated_at,
            },
            error: null,
          };
        }
        if (!expectedParent && node.parent_node_id !== story.current_node_id) {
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

        if (!alreadyCommitted) {
          const nodeRev = node.parent_state_revision
            ? String(node.parent_state_revision)
            : null;
          if (expectedParentRev && nodeRev !== expectedParentRev) {
            return {
              data: {
                status: "conflict",
                reason: "stale_draft_revision",
                currentNodeId: story.current_node_id,
                visitedNodeIds: visited,
                updatedAt: story.updated_at,
              },
              error: null,
            };
          }
          if (liveParentRev && nodeRev && nodeRev !== liveParentRev) {
            return {
              data: {
                status: "conflict",
                reason: "stale_draft_revision",
                currentNodeId: story.current_node_id,
                visitedNodeIds: visited,
                updatedAt: story.updated_at,
              },
              error: null,
            };
          }
        }

        node.is_draft = false;
        node.committed_at = node.committed_at ?? now;
        if (!visited.includes(nodeId)) visited.push(nodeId);
        story.visited_node_ids = visited;
        story.current_node_id = nodeId;
        story.updated_at = now;

        return {
          data: {
            status: "committed",
            wasDraft: !alreadyCommitted,
            currentNodeId: nodeId,
            visitedNodeIds: visited,
            updatedAt: now,
          },
          error: null,
        };
      });
    },
  };

  return client as unknown as SupabaseClient;
}

const OILSKIN_ITEM = "Salt-Stiffened Oilskin";

function makeGearTestStory(storyId: string): Story {
  const now = "2026-12-30T23:00:00.000Z";
  const voices: StoryVoice[] = [
    {
      id: "iron-nerve",
      name: "Iron Nerve",
      persona: "Steadies hands when the water climbs.",
      color: "#d05147",
      startingLevel: 4,
    },
    {
      id: "sharp-ledger",
      name: "Sharp Ledger",
      persona: "Reads sums, timestamps, and seals.",
      color: "#5cb6d4",
      startingLevel: 5,
    },
  ];
  const baseState = createInitialGameState(voices);
  baseState.inventory = [OILSKIN_ITEM];
  baseState.equipped = {
    head: null,
    outerwear: null,
    outfit: null,
    accessory: null,
    leftHand: null,
    rightHand: null,
  };
  baseState.itemCatalog = {
    [OILSKIN_ITEM]: {
      name: OILSKIN_ITEM,
      slot: "outerwear",
      description: "Heavy oiled canvas that shrugs off harbor spray.",
      visualDetail: "dark oilskin storm slicker with brass toggles",
      statBonuses: { "iron-nerve": 1 },
    },
  };
  baseState.flags = { harbor_open: true };
  baseState.relationships = {
    "maren-vance": { score: 0, note: "Neutral" },
  };

  const rootNode: StoryNode = {
    id: "node-root",
    parentNodeId: null,
    fromChoiceId: null,
    fromChoiceLabel: null,
    depth: 0,
    sceneTitle: "Harbor Archive",
    locationId: "harbor-archive",
    mood: "tense",
    narration: "Rain rattles the storm gate while the skiff bumps the pilings.",
    dialogue: [
      {
        speakerId: "maren-vance",
        expression: "tense",
        text: "You're soaked already. Decide before the gate drops.",
      },
    ],
    innerVoices: [],
    choices: [
      {
        id: "choice-skiff",
        label: "Take the skiff before the storm gate closes.",
        tone: "iron-nerve",
        risk: "high",
        check: {
          kind: "red",
          stat: "iron-nerve",
          difficulty: 12,
          difficultyLabel: "Challenging",
        },
      },
      {
        id: "choice-clinic",
        label: "Visit the dockside infirmary.",
        tone: "sharp-ledger",
        risk: "low",
        check: null,
      },
      {
        id: "choice-road",
        label: "Take the upper coastal road.",
        tone: "sharp-ledger",
        risk: "low",
        check: null,
      },
    ],
    statePatch: {},
    stateSnapshot: baseState,
    memorySummary: "Stood inside Harbor Archive deciding the next move.",
    createdAt: now,
    generatedBy: "mock/loom-demo-v1",
    isDraft: false,
    committedAt: now,
  };

  return {
    id: storyId,
    title: "Broadcast From Tomorrow",
    genre: "Coastal Literary Noir",
    premise: "A dead lighthouse broadcasts tomorrow's casualty ledger.",
    artStyle: "Impasto oil painting.",
    createdAt: now,
    updatedAt: now,
    currentNodeId: rootNode.id,
    rootNodeId: rootNode.id,
    modelConfig: {
      ...DEFAULT_MODEL_CONFIG,
      textProvider: "mock",
      textModel: "loom-demo-v1",
      imageProvider: "mock",
      enableSkillChecks: true,
    },
    voices,
    characters: {
      "maren-vance": {
        id: "maren-vance",
        name: "Maren Vance",
        role: "Harbor Archivist",
        bio: "Guards tonight's ledger.",
        visualPrompt: "Weary archivist in navy coat.",
        accentColor: "#5cb6d4",
        portraits: {},
      },
    },
    locations: {
      "harbor-archive": {
        id: "harbor-archive",
        name: "Harbor Archive",
        description: "Salt-timber chart room.",
        visualPrompt: "Harbor archive at dusk.",
        moodColor: "#d9a952",
      },
    },
    nodes: { [rootNode.id]: rootNode },
    visitedNodeIds: [rootNode.id],
    branchProvenanceVersion: 2,
    artCache: {},
  };
}

function getComputeDraftRevisionKey() {
  const fn = (worldLineageModule as Record<string, unknown>)
    .computeDraftRevisionKey as
    | ((story: Story, parentNode: StoryNode, modelConfig?: ModelConfig) => string)
    | undefined;
  assert.equal(
    typeof fn,
    "function",
    "world-lineage must export computeDraftRevisionKey"
  );
  return fn!;
}

function getDeriveAttemptDice() {
  const fn = (checksModule as Record<string, unknown>).deriveAttemptDice as
    | ((
        storyId: string,
        storyCreatedAt: string,
        parentNodeId: string,
        choiceId: string,
        attemptTag?: string | number
      ) => [number, number])
    | undefined;
  assert.equal(
    typeof fn,
    "function",
    "checks must export deriveAttemptDice"
  );
  return fn!;
}

let tempDir = "";

before(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "loom-test-2b-"));
});

after(async () => {
  if (tempDir) {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

describe("Sprint 2B — Odds math, attempt-locked dice, and revision-key rules", () => {
  it("equipping +1 outerwear shifts +4 vs 12 (42%) to +5 vs 12 (58%) with no other modifiers", () => {
    const story = makeGearTestStory("s-2b-odds");
    const root = story.nodes["node-root"];
    const skiffChoice = root.choices[0];

    const bareView = checksModule.getChoiceCheckPresentation(
      story,
      root,
      skiffChoice,
      true
    );
    assert.equal(bareView.statValue, 4);
    assert.deepEqual(bareView.modifiers, []);
    assert.equal(bareView.oddsPercent, 42);

    const equippedStory = clone(story);
    equippedStory.nodes["node-root"].stateSnapshot.equipped = {
      ...equippedStory.nodes["node-root"].stateSnapshot.equipped,
      outerwear: OILSKIN_ITEM,
    };
    const equippedView = checksModule.getChoiceCheckPresentation(
      equippedStory,
      equippedStory.nodes["node-root"],
      skiffChoice,
      true
    );
    assert.equal(equippedView.statValue, 4);
    assert.deepEqual(equippedView.modifiers, [
      { label: `${OILSKIN_ITEM} (worn)`, delta: 1 },
    ]);
    assert.equal(equippedView.oddsPercent, 58);

    const computeRev = getComputeDraftRevisionKey();
    assert.notEqual(
      computeRev(story, root, story.modelConfig),
      computeRev(
        equippedStory,
        equippedStory.nodes["node-root"],
        equippedStory.modelConfig
      ),
      "equipping +1 outerwear must change the draft revision key"
    );
  });

  it("audio/voice/UI settings and NPC voice recasting NEVER invalidate drafts or buy a new roll", () => {
    const computeRev = getComputeDraftRevisionKey();
    const story = makeGearTestStory("s-2b-audio-stable");
    const root = story.nodes["node-root"];
    const baselineRev = computeRev(story, root, story.modelConfig);

    const mutatedConfig: ModelConfig = {
      ...story.modelConfig,
      enableVoiceNarration: true,
      voiceProvider: "fish",
      voiceModel: "s3-pro-free",
      voiceScope: "dialogue-only",
      voiceAutoPlay: false,
      narratorVoiceId: "narrator-alt",
      innerVoicesUseNarrator: false,
      imageProvider: "google",
      imageModel: "alt-image",
      presentationMode: "vn-sprite",
      dialogueLayout: "sleeper-feed",
      visualTheme: "scifi-hud",
      stepReveal: false,
      showLookaheadPips: false,
      mockLatencyMs: 900,
    };
    assert.equal(computeRev(story, root, mutatedConfig), baselineRev);

    const recastStory = clone(story);
    recastStory.characters["maren-vance"].voiceAssignments = {
      fish: "alt-maren-voice",
    };
    assert.equal(
      computeRev(recastStory, recastStory.nodes["node-root"], mutatedConfig),
      baselineRev
    );

    const taggedDraft: StoryNode = {
      ...root,
      id: "node-skiff-draft",
      parentNodeId: root.id,
      fromChoiceId: "choice-skiff",
      depth: 1,
      isDraft: true,
      committedAt: null,
      parentStateRevision: baselineRev,
    };
    story.nodes[taggedDraft.id] = taggedDraft;
    recastStory.nodes[taggedDraft.id] = taggedDraft;

    const decision = (
      worldLineageModule.resolvePrefetchDecision as (
        s: Story,
        p: string,
        c: string,
        checksOn: boolean,
        force: boolean,
        rev?: string
      ) => { kind: string; node?: StoryNode }
    )(
      recastStory,
      root.id,
      "choice-skiff",
      true,
      false,
      computeRev(recastStory, recastStory.nodes["node-root"], mutatedConfig)
    );
    assert.equal(decision.kind, "reuse");
  });

  it("unequip/re-equip restores revision key and attempt-locked dice prevent roll-scumming while covering all 36 outcomes", () => {
    const computeRev = getComputeDraftRevisionKey();
    const deriveDice = getDeriveAttemptDice();
    const story = makeGearTestStory("s-2b-unequip-reequip");
    const root = story.nodes["node-root"];
    const skiff = root.choices[0];

    const bareRev = computeRev(story, root, story.modelConfig);
    const equippedStory = clone(story);
    equippedStory.nodes["node-root"].stateSnapshot.equipped = {
      ...root.stateSnapshot.equipped,
      outerwear: OILSKIN_ITEM,
    };
    const equippedRev = computeRev(
      equippedStory,
      equippedStory.nodes["node-root"],
      equippedStory.modelConfig
    );
    const unequippedAgain = clone(equippedStory);
    unequippedAgain.nodes["node-root"].stateSnapshot.equipped = {
      ...root.stateSnapshot.equipped,
      outerwear: null,
    };
    const bareRevAgain = computeRev(
      unequippedAgain,
      unequippedAgain.nodes["node-root"],
      unequippedAgain.modelConfig
    );
    assert.notEqual(bareRev, equippedRev);
    assert.equal(bareRev, bareRevAgain);

    // Same story/node/choice always rolls identical raw dice across gear toggles.
    const bareRoll = checksModule.resolvePrefetchCheckRoll(story, root, skiff, true);
    const equippedRoll = checksModule.resolvePrefetchCheckRoll(
      equippedStory,
      equippedStory.nodes["node-root"],
      skiff,
      true
    );
    assert.ok(bareRoll && equippedRoll);
    assert.deepEqual(
      [bareRoll.die1, bareRoll.die2],
      [equippedRoll.die1, equippedRoll.die2],
      "toggling gear must never reroll raw dice for the same attempt"
    );
    assert.equal(bareRoll.totalBonus, 4);
    assert.equal(equippedRoll.totalBonus, 5);
    assert.equal(bareRoll.oddsPercent, 42);
    assert.equal(equippedRoll.oddsPercent, 58);

    // Verify uniform coverage across all 36 dice pairs over varied inputs.
    const seenPairs = new Set<string>();
    for (let i = 0; i < 600; i += 1) {
      const [d1, d2] = deriveDice(`story-${i}`, "2026-12-30", `node-${i % 17}`, `choice-${i}`);
      assert.ok(d1 >= 1 && d1 <= 6 && d2 >= 1 && d2 <= 6);
      seenPairs.add(`${d1},${d2}`);
    }
    assert.equal(seenPairs.size, 36, "deriveAttemptDice must span all 36 2d6 pairs");
  });

  it("QA-2B: computeDraftRevisionKey is immune to Postgres jsonb key reordering in failedWhiteChecks", () => {
    const computeRev = getComputeDraftRevisionKey();
    const storyA = makeGearTestStory("s-2b-jsonb-order");
    const storyB = clone(storyA);
    storyA.nodes["node-root"].stateSnapshot.failedWhiteChecks = {
      "node-root::c1": { failedAtTurn: 1, statAtFail: 4, inventoryCountAtFail: 1 },
    };
    storyB.nodes["node-root"].stateSnapshot.failedWhiteChecks = {
      "node-root::c1": { inventoryCountAtFail: 1, statAtFail: 4, failedAtTurn: 1 },
    };
    assert.equal(
      computeRev(storyA, storyA.nodes["node-root"], storyA.modelConfig),
      computeRev(storyB, storyB.nodes["node-root"], storyB.modelConfig),
      "reordered jsonb object keys must produce identical revision fingerprint"
    );
  });
});

function register2BStoreSuite(label: string, createStore: () => StoryStore) {
  describe(`Sprint 2B store contract — ${label}`, () => {
    it("stale old draft delivered last is rejected, stale commit returns conflict, and rev2 commits with 58% and coat", async () => {
      const computeRev = getComputeDraftRevisionKey();
      const store = createStore();
      const fx = makeGearTestStory(`s-2b-stale-${label.replace(/\W+/g, "-")}`);
      await store.createStory(fx);
      const root = fx.nodes["node-root"];
      const rev1 = computeRev(fx, root, fx.modelConfig);

      // Equip +1 oilskin -> rev2 (58%).
      const eqRes = await store.updateCharacterState(fx.id, {
        nodeId: root.id,
        equipped: { ...root.stateSnapshot.equipped, outerwear: OILSKIN_ITEM },
        addInventory: [OILSKIN_ITEM],
      });
      assert.ok(eqRes?.stateSnapshot);
      const afterEquip = await store.getStory(fx.id);
      assert.ok(afterEquip);
      const rev2 = computeRev(
        afterEquip,
        afterEquip.nodes[root.id],
        afterEquip.modelConfig
      );
      assert.notEqual(rev1, rev2);

      const rev2Roll = checksModule.resolvePrefetchCheckRoll(
        afterEquip,
        afterEquip.nodes[root.id],
        root.choices[0],
        true,
        [4, 3] // 4+3+5 = 12 PASS (would fail at +4: 4+3+4 = 11)
      );
      const rev1Roll = checksModule.resolvePrefetchCheckRoll(
        fx,
        root,
        root.choices[0],
        true,
        [4, 3]
      );
      assert.equal(rev1Roll?.passed, false);
      assert.equal(rev2Roll?.passed, true);

      const rev2Draft: StoryNode = {
        ...root,
        id: "node-skiff-rev2",
        parentNodeId: root.id,
        fromChoiceId: "choice-skiff",
        fromChoiceLabel: root.choices[0].label,
        depth: 1,
        sceneTitle: "Cleared the Gate in Oilskin",
        checkResult: rev2Roll,
        stateSnapshot: {
          ...clone(afterEquip.nodes[root.id].stateSnapshot),
          turn: 2,
        },
        isDraft: true,
        committedAt: null,
        parentStateRevision: rev2,
      };
      const savedRev2 = await store.saveDraftNode(fx.id, rev2Draft, {
        replaceExisting: true,
        expectedParentRevision: rev2,
      } as { replaceExisting?: boolean });
      assert.ok(savedRev2);
      assert.equal(savedRev2.sceneTitle, "Cleared the Gate in Oilskin");

      // Late stale rev1 draft arrives LAST — MUST be rejected without overwriting rev2.
      const staleRev1Draft: StoryNode = {
        ...root,
        id: "node-skiff-rev1",
        parentNodeId: root.id,
        fromChoiceId: "choice-skiff",
        fromChoiceLabel: root.choices[0].label,
        depth: 1,
        sceneTitle: "STALE BARE-COAT FAILURE",
        checkResult: rev1Roll,
        stateSnapshot: { ...clone(root.stateSnapshot), turn: 2 },
        isDraft: true,
        committedAt: null,
        parentStateRevision: rev1,
      };
      const lateResult = await store.saveDraftNode(fx.id, staleRev1Draft, {
        replaceExisting: true,
        expectedParentRevision: rev1,
      } as { replaceExisting?: boolean });
      assert.equal(
        lateResult,
        null,
        "stale draft arriving after gear change must be rejected cleanly"
      );

      // Trying to commit rev2 draft with stale expectedParentRevision=rev1 MUST return stale_draft_revision.
      const badCommit = await (
        store.commitNode as (
          id: string,
          p: {
            nodeId: string;
            mode: "advance" | "rewind";
            expectedParentNodeId?: string;
            expectedParentRevision?: string;
          }
        ) => Promise<{ status: string; reason?: string }>
      )(fx.id, {
        nodeId: savedRev2.id,
        mode: "advance",
        expectedParentNodeId: root.id,
        expectedParentRevision: rev1,
      });
      assert.equal(badCommit.status, "conflict");
      assert.equal(badCommit.reason, "stale_draft_revision");

      // Commit with matching rev2 succeeds with +5 / 58% and coat equipped.
      const okCommit = await (
        store.commitNode as (
          id: string,
          p: {
            nodeId: string;
            mode: "advance" | "rewind";
            expectedParentNodeId?: string;
            expectedParentRevision?: string;
          }
        ) => Promise<{ status: string; node?: StoryNode }>
      )(fx.id, {
        nodeId: savedRev2.id,
        mode: "advance",
        expectedParentNodeId: root.id,
        expectedParentRevision: rev2,
      });
      assert.equal(okCommit.status, "committed");
      assert.equal(okCommit.node?.checkResult?.totalBonus, 5);
      assert.equal(okCommit.node?.checkResult?.oddsPercent, 58);
      assert.equal(okCommit.node?.checkResult?.passed, true);
      assert.equal(okCommit.node?.stateSnapshot.equipped?.outerwear, OILSKIN_ITEM);

      const persisted = await store.getStory(fx.id);
      assert.ok(persisted);
      assert.equal(persisted.nodes[savedRev2.id].sceneTitle, "Cleared the Gate in Oilskin");
    });

    it("editing ancestor preserves visited child, roll, inventory, prose, and descendants while new sibling uses new coat", async () => {
      const computeRev = getComputeDraftRevisionKey();
      const store = createStore();
      const fx = makeGearTestStory(`s-2b-history-${label.replace(/\W+/g, "-")}`);
      await store.createStory(fx);
      const root = fx.nodes["node-root"];
      const bareRev = computeRev(fx, root, fx.modelConfig);
      const bareRoll = checksModule.resolvePrefetchCheckRoll(
        fx,
        root,
        root.choices[0],
        true,
        [4, 3] // fails at +4 (42%)
      );

      // Commit Choice 1 (bare coat, 42%, fail) and advance to Turn 3 descendant.
      const child1: StoryNode = {
        ...root,
        id: "node-child-1",
        parentNodeId: root.id,
        fromChoiceId: "choice-skiff",
        fromChoiceLabel: root.choices[0].label,
        depth: 1,
        sceneTitle: "Original Wet Crossing",
        narration: "Original Turn 2 bare-coat prose.",
        checkResult: bareRoll,
        stateSnapshot: { ...clone(root.stateSnapshot), turn: 2 },
        isDraft: true,
        committedAt: null,
        parentStateRevision: bareRev,
      };
      await store.saveDraftNode(fx.id, child1);
      await store.commitNode(fx.id, {
        nodeId: child1.id,
        mode: "advance",
        expectedParentNodeId: root.id,
      });
      const afterChild1 = await store.getStory(fx.id);
      assert.ok(afterChild1);
      const child1Rev = computeRev(
        afterChild1,
        afterChild1.nodes[child1.id],
        afterChild1.modelConfig
      );
      const grandchild1: StoryNode = {
        ...child1,
        id: "node-grandchild-1",
        parentNodeId: child1.id,
        fromChoiceId: "keep-rowing",
        fromChoiceLabel: "Keep rowing",
        depth: 2,
        sceneTitle: "Original Outer Breakwater",
        narration: "Original Turn 3 descendant prose.",
        stateSnapshot: { ...clone(root.stateSnapshot), turn: 3 },
        parentStateRevision: child1Rev,
      };
      await store.saveDraftNode(fx.id, grandchild1);
      await store.commitNode(fx.id, {
        nodeId: grandchild1.id,
        mode: "advance",
        expectedParentNodeId: child1.id,
      });

      // Rewind to root and equip +1 oilskin.
      await store.commitNode(fx.id, { nodeId: root.id, mode: "rewind" });
      await store.updateCharacterState(fx.id, {
        nodeId: root.id,
        equipped: { ...root.stateSnapshot.equipped, outerwear: OILSKIN_ITEM },
        addInventory: [OILSKIN_ITEM],
      });

      // Revisiting visited child1 must succeed WITHOUT revision mismatch and preserve everything!
      const revisit = await store.commitNode(fx.id, {
        nodeId: child1.id,
        mode: "advance",
        expectedParentNodeId: root.id,
      });
      assert.equal(revisit.status, "committed");
      if (revisit.status === "committed") {
        assert.equal(revisit.wasDraft, false);
        assert.equal(revisit.node.sceneTitle, "Original Wet Crossing");
        assert.equal(revisit.node.narration, "Original Turn 2 bare-coat prose.");
        assert.equal(revisit.node.checkResult?.oddsPercent, 42);
        assert.equal(revisit.node.checkResult?.passed, false);
        assert.equal(revisit.node.stateSnapshot.equipped?.outerwear, null);
      }

      const checkFuture = await store.getStory(fx.id);
      assert.ok(checkFuture);
      assert.equal(
        checkFuture.nodes["node-grandchild-1"].narration,
        "Original Turn 3 descendant prose."
      );
      assert.equal(
        checkFuture.nodes["node-grandchild-1"].stateSnapshot.equipped?.outerwear,
        null
      );

      // Rewind to root and commit unvisited sibling Choice 3 -> uses the new oilskin coat cleanly.
      await store.commitNode(fx.id, { nodeId: root.id, mode: "rewind" });
      const withCoat = await store.getStory(fx.id);
      assert.ok(withCoat);
      const coatRev = computeRev(
        withCoat,
        withCoat.nodes[root.id],
        withCoat.modelConfig
      );
      const roadDraft: StoryNode = {
        ...root,
        id: "node-road-coat",
        parentNodeId: root.id,
        fromChoiceId: "choice-road",
        fromChoiceLabel: root.choices[2].label,
        depth: 1,
        sceneTitle: "Dry Climb Along the Cliffs",
        stateSnapshot: {
          ...clone(withCoat.nodes[root.id].stateSnapshot),
          turn: 2,
        },
        isDraft: true,
        committedAt: null,
        parentStateRevision: coatRev,
      };
      await store.saveDraftNode(fx.id, roadDraft);
      const commitRoad = await store.commitNode(fx.id, {
        nodeId: roadDraft.id,
        mode: "advance",
        expectedParentNodeId: root.id,
      });
      assert.equal(commitRoad.status, "committed");
      if (commitRoad.status === "committed") {
        assert.equal(commitRoad.node.stateSnapshot.equipped?.outerwear, OILSKIN_ITEM);
      }
      const afterBoth = await store.getStory(fx.id);
      assert.ok(afterBoth);
      assert.equal(afterBoth.nodes["node-child-1"].stateSnapshot.equipped?.outerwear, null);
    });

    it("integrated 2A + 2B: branch discoveries stay isolated across gear edits and rewinds", async () => {
      const computeRev = getComputeDraftRevisionKey();
      const store = createStore();
      const fx = makeGearTestStory(`s-2ab-int-${label.replace(/\W+/g, "-")}`);
      await store.createStory(fx);
      const root = fx.nodes["node-root"];
      const rev1 = computeRev(fx, root, fx.modelConfig);

      const physician: CharacterProfile = {
        id: "dr-sable",
        name: "Dr. Sable",
        role: "Physician",
        bio: "Clinic keeper.",
        visualPrompt: "Older physician.",
        accentColor: "#7f9468",
        portraits: {},
      };
      const clinic: LocationProfile = {
        id: "dockside-clinic",
        name: "Dockside Clinic",
        description: "Carbolic steam.",
        visualPrompt: "Clinic.",
        moodColor: "#7f9468",
      };
      const road: LocationProfile = {
        id: "coastal-road",
        name: "Old Coastal Road",
        description: "Wet gravel.",
        visualPrompt: "Cliff road.",
        moodColor: "#5cb6d4",
      };

      const clinicDraft: StoryNode = {
        ...root,
        id: "node-clinic",
        parentNodeId: root.id,
        fromChoiceId: "choice-clinic",
        depth: 1,
        locationId: clinic.id,
        stateSnapshot: { ...clone(root.stateSnapshot), turn: 2 },
        isDraft: true,
        committedAt: null,
        parentStateRevision: rev1,
        discoveries: {
          characters: { [physician.id]: physician },
          locations: { [clinic.id]: clinic },
        },
      };
      await store.saveDraftNode(fx.id, clinicDraft);
      await store.commitNode(fx.id, {
        nodeId: clinicDraft.id,
        mode: "advance",
        expectedParentNodeId: root.id,
      });

      // Rewind, equip coat, commit road branch -> neither clinic nor physician leaks into road!
      await store.commitNode(fx.id, { nodeId: root.id, mode: "rewind" });
      await store.updateCharacterState(fx.id, {
        nodeId: root.id,
        equipped: { ...root.stateSnapshot.equipped, outerwear: OILSKIN_ITEM },
        addInventory: [OILSKIN_ITEM],
      });
      const equippedRoot = await store.getStory(fx.id);
      assert.ok(equippedRoot);
      const rev2 = computeRev(
        equippedRoot,
        equippedRoot.nodes[root.id],
        equippedRoot.modelConfig
      );
      const roadDraft: StoryNode = {
        ...root,
        id: "node-road",
        parentNodeId: root.id,
        fromChoiceId: "choice-road",
        depth: 1,
        locationId: road.id,
        stateSnapshot: {
          ...clone(equippedRoot.nodes[root.id].stateSnapshot),
          turn: 2,
        },
        isDraft: true,
        committedAt: null,
        parentStateRevision: rev2,
        discoveries: { locations: { [road.id]: road } },
      };
      await store.saveDraftNode(fx.id, roadDraft);
      const roadCommit = await store.commitNode(fx.id, {
        nodeId: roadDraft.id,
        mode: "advance",
        expectedParentNodeId: root.id,
      });
      assert.equal(roadCommit.status, "committed");
      if (roadCommit.status === "committed") {
        assert.equal(roadCommit.activeWorld.characters["dr-sable"], undefined);
        assert.equal(roadCommit.activeWorld.locations["dockside-clinic"], undefined);
        assert.ok(roadCommit.activeWorld.locations["coastal-road"]);
        assert.equal(roadCommit.node.stateSnapshot.equipped?.outerwear, OILSKIN_ITEM);
      }

      // Clinic still preserves its original bare-coat snapshot & discoveries.
      const loaded = await store.getStory(fx.id);
      assert.ok(loaded);
      assert.equal(loaded.nodes["node-clinic"].stateSnapshot.equipped?.outerwear, null);
      assert.ok(loaded.nodes["node-clinic"].discoveries?.characters?.["dr-sable"]);
    });
  });
}

register2BStoreSuite("LocalFileStoryStore (real)", () => {
  const dir = path.join(tempDir, `local-${Math.random().toString(36).slice(2, 8)}`);
  return new LocalFileStoryStore(dir);
});

register2BStoreSuite("SupabaseStoryStore (simulated)", () => {
  return new SupabaseStoryStore(
    "https://simulated.local",
    "simulated-key",
    createSimulatedSupabaseClient2B()
  );
});

describe("Sprint 2B — Real prefetch and commit route handler revision guards", () => {
  it("real prefetch & commit routes reject stale expectedParentRevision with 409 stale_draft_revision", async () => {
    const computeRev = getComputeDraftRevisionKey();
    const routeDataDir = path.join(tempDir, "route-2b");
    const savedEnv = {
      LOOM_STORAGE_BACKEND: process.env.LOOM_STORAGE_BACKEND,
      LOOM_DATA_DIR: process.env.LOOM_DATA_DIR,
      NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
      APP_PASSCODE: process.env.APP_PASSCODE,
    };
    process.env.LOOM_STORAGE_BACKEND = "local";
    process.env.LOOM_DATA_DIR = routeDataDir;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.APP_PASSCODE;

    try {
      const { getStoryStore } = await import("@/lib/storage");
      const prefetchRoute = await import("@/app/api/stories/[id]/prefetch/route");
      const commitRoute = await import("@/app/api/stories/[id]/commit/route");

      const store = getStoryStore();
      const fx = makeGearTestStory("s-route-2b");
      await store.createStory(fx);
      const rev1 = computeRev(fx, fx.nodes["node-root"], fx.modelConfig);

      // Equip oilskin so live parent revision becomes rev2.
      await store.updateCharacterState(fx.id, {
        nodeId: "node-root",
        equipped: { ...fx.nodes["node-root"].stateSnapshot.equipped, outerwear: OILSKIN_ITEM },
        addInventory: [OILSKIN_ITEM],
      });
      const updated = await store.getStory(fx.id);
      assert.ok(updated);
      const rev2 = computeRev(updated, updated.nodes["node-root"], updated.modelConfig);
      const params = Promise.resolve({ id: fx.id });

      // Stale prefetch with expectedParentRevision=rev1 -> 409 stale_draft_revision.
      const stalePrefetchRes = await prefetchRoute.POST(
        new Request("http://localhost/api/stories/s-route-2b/prefetch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            parentNodeId: "node-root",
            choiceId: "choice-skiff",
            expectedParentRevision: rev1,
          }),
        }),
        { params }
      );
      assert.equal(stalePrefetchRes.status, 409);
      const stalePrefetchBody = (await stalePrefetchRes.json()) as { code?: string };
      assert.equal(stalePrefetchBody.code, "stale_draft_revision");

      // Fresh prefetch with rev2 -> 200 with 58% odds & matching parentStateRevision.
      const freshPrefetchRes = await prefetchRoute.POST(
        new Request("http://localhost/api/stories/s-route-2b/prefetch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            parentNodeId: "node-root",
            choiceId: "choice-skiff",
            expectedParentRevision: rev2,
          }),
        }),
        { params }
      );
      assert.equal(freshPrefetchRes.status, 200);
      const freshBody = (await freshPrefetchRes.json()) as {
        nodeId: string;
        parentStateRevision?: string;
        checkResult?: { oddsPercent: number; totalBonus: number };
      };
      assert.equal(freshBody.parentStateRevision, rev2);
      assert.equal(freshBody.checkResult?.oddsPercent, 58);
      assert.equal(freshBody.checkResult?.totalBonus, 5);

      // Commit with stale rev1 -> 409 stale_draft_revision.
      const staleCommitRes = await commitRoute.POST(
        new Request("http://localhost/api/stories/s-route-2b/commit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            nodeId: freshBody.nodeId,
            mode: "advance",
            expectedParentNodeId: "node-root",
            expectedParentRevision: rev1,
          }),
        }),
        { params }
      );
      assert.equal(staleCommitRes.status, 409);
      const staleCommitBody = (await staleCommitRes.json()) as { code?: string };
      assert.equal(staleCommitBody.code, "stale_draft_revision");

      // Commit with rev2 -> 200.
      const okCommitRes = await commitRoute.POST(
        new Request("http://localhost/api/stories/s-route-2b/commit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            nodeId: freshBody.nodeId,
            mode: "advance",
            expectedParentNodeId: "node-root",
            expectedParentRevision: rev2,
          }),
        }),
        { params }
      );
      assert.equal(okCommitRes.status, 200);
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
