import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_MODEL_CONFIG } from "@/lib/game/model-catalog";
import {
  buildContinuationPrefix,
  createInitialGameState,
} from "@/lib/game/state-engine";
import {
  computeVisualPromptHash,
  isNodeCommitted,
  projectStoryForClient,
  resolveActiveWorld,
  resolveNodeLocationLabel,
} from "@/lib/game/world-lineage";
import type {
  CharacterProfile,
  LocationProfile,
  Story,
  StoryNode,
  StoryVoice,
} from "@/lib/game/types";
import { LocalFileStoryStore } from "@/lib/storage/file-store";
import { SupabaseStoryStore } from "@/lib/storage/supabase-store";
import type { StoryStore } from "@/lib/storage/types";

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

/**
 * Mirrors PostgreSQL `jsonb_set(target, path, new_value, create_missing)`.
 * Crucially, `create_missing = true` ONLY creates the final leaf key — if any
 * intermediate key in `path` is missing or non-object, PostgreSQL returns `target` unchanged.
 */
function pgJsonbSet(
  target: unknown,
  pathKeys: string[],
  newValue: unknown,
  createMissing = true
): unknown {
  if (pathKeys.length === 0) return clone(newValue);
  if (target === null || typeof target !== "object" || Array.isArray(target)) {
    return clone(target);
  }
  const root = clone(target) as Record<string, unknown>;
  let cursor: Record<string, unknown> = root;
  for (let i = 0; i < pathKeys.length - 1; i += 1) {
    const key = pathKeys[i];
    const next = cursor[key];
    if (next === null || typeof next !== "object" || Array.isArray(next)) {
      return root;
    }
    cursor = next as Record<string, unknown>;
  }
  const leaf = pathKeys[pathKeys.length - 1];
  if (!createMissing && !(leaf in cursor)) {
    return root;
  }
  cursor[leaf] = clone(newValue);
  return root;
}

/**
 * Simulated in-memory transactional Supabase client for contract testing the real
 * `SupabaseStoryStore` offline. Does NOT replace verification against a live Postgres DB.
 */
function createSimulatedSupabaseClient(options?: {
  failNextCommitRpc?: boolean;
}) {
  const stories = new Map<string, Record<string, unknown>>();
  const storyNodes = new Map<string, Record<string, unknown>>();
  let failCommitRpc = Boolean(options?.failNextCommitRpc);
  let onBeforeStoryNodesWrite: (() => Promise<void>) | null = null;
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
        if (table === "story_nodes" && onBeforeStoryNodesWrite) {
          const hook = onBeforeStoryNodesWrite;
          onBeforeStoryNodesWrite = null;
          await hook();
        }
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
        if (table === "story_nodes" && onBeforeStoryNodesWrite) {
          const hook = onBeforeStoryNodesWrite;
          onBeforeStoryNodesWrite = null;
          await hook();
        }
        const rechecked = Array.from(map.values()).filter((row) =>
          filters.every((fn) => fn(row))
        );
        const patch = (payload ?? {}) as Record<string, unknown>;
        const updated: Array<Record<string, unknown>> = [];
        for (const row of rechecked) {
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

      let rows = matches.map(clone);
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
      select(_cols?: string, _opts?: Record<string, unknown>) {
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
      upsert(
        val: Record<string, unknown> | Array<Record<string, unknown>>,
        _opts?: Record<string, unknown>
      ) {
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
          val === null ? row[col] === null || row[col] === undefined : row[col] === val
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
        if (name === "loom_commit_node") {
          if (failCommitRpc) {
            failCommitRpc = false;
            return {
              data: null,
              error: { message: "Simulated transaction failure" },
            };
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
        }

        if (name === "loom_upsert_art_cache") {
          const storyId = String(args.p_story_id);
          const userId = args.p_user_id ? String(args.p_user_id) : null;
          const kind = String(args.p_kind);
          const targetId = String(args.p_target_id);
          const expression = args.p_expression ? String(args.p_expression) : null;
          const url = String(args.p_url);
          const promptHash = args.p_prompt_hash
            ? String(args.p_prompt_hash)
            : undefined;

          const story = stories.get(storyId);
          if (!story || (userId && story.user_id !== userId)) {
            return { data: false, error: null };
          }
          let cache = (clone(story.art_cache) ?? {}) as Record<string, unknown>;
          const entry = promptHash ? { url, promptHash } : { url };

          if (kind === "location") {
            const prevLocs =
              cache.locations && typeof cache.locations === "object" && !Array.isArray(cache.locations)
                ? (cache.locations as Record<string, unknown>)
                : {};
            cache = pgJsonbSet(
              cache,
              ["locations"],
              { ...prevLocs, [targetId]: entry },
              true
            ) as Record<string, unknown>;
            const locs = story.locations as Record<string, LocationProfile>;
            if (locs[targetId]) {
              story.locations = pgJsonbSet(
                locs,
                [targetId, "imageUrl"],
                url,
                true
              );
            }
          } else if (kind === "voice") {
            const prevVoices =
              cache.voices && typeof cache.voices === "object" && !Array.isArray(cache.voices)
                ? (cache.voices as Record<string, unknown>)
                : {};
            cache = pgJsonbSet(
              cache,
              ["voices"],
              { ...prevVoices, [targetId]: entry },
              true
            ) as Record<string, unknown>;
            if (Array.isArray(story.voices)) {
              story.voices = (story.voices as StoryVoice[]).map((v) =>
                v.id === targetId ? { ...v, portraitUrl: url } : v
              );
            }
          } else if (kind === "portrait") {
            if (!expression) return { data: false, error: null };
            const prevPortraits =
              cache.portraits && typeof cache.portraits === "object" && !Array.isArray(cache.portraits)
                ? (cache.portraits as Record<string, unknown>)
                : {};
            const existingChar =
              prevPortraits[targetId] &&
              typeof prevPortraits[targetId] === "object" &&
              !Array.isArray(prevPortraits[targetId])
                ? (prevPortraits[targetId] as Record<string, unknown>)
                : {};
            cache = pgJsonbSet(
              cache,
              ["portraits"],
              { ...prevPortraits, [targetId]: { ...existingChar, [expression]: entry } },
              true
            ) as Record<string, unknown>;
            const chars = story.characters as Record<string, CharacterProfile>;
            if (chars[targetId]) {
              const prevCharPortraits =
                chars[targetId].portraits &&
                typeof chars[targetId].portraits === "object"
                  ? chars[targetId].portraits
                  : {};
              story.characters = pgJsonbSet(
                chars,
                [targetId, "portraits"],
                { ...prevCharPortraits, [expression]: url },
                true
              );
            }
          } else {
            return { data: false, error: null };
          }

          story.art_cache = cache;
          story.updated_at = new Date().toISOString();
          return { data: true, error: null };
        }

        return { data: null, error: { message: `Unknown RPC ${name}` } };
      });
    },
  };

  return {
    client: client as unknown as SupabaseClient,
    setFailNextCommitRpc(val: boolean) {
      failCommitRpc = val;
    },
    setOnBeforeStoryNodesWrite(hook: (() => Promise<void>) | null) {
      onBeforeStoryNodesWrite = hook;
    },
  };
}

function makeNineBaselineVoices(): StoryVoice[] {
  return Array.from({ length: 9 }, (_, i) => ({
    id: `base-voice-${i + 1}`,
    name: `Baseline Voice ${i + 1}`,
    persona: `Baseline faculty ${i + 1}.`,
    color: "#5cb6d4",
    startingLevel: 4,
  }));
}

function makeThreeBranchStory(storyId: string): {
  story: Story;
  nodeA: StoryNode;
  nodeB: StoryNode;
  nodeC: StoryNode;
  assassin: CharacterProfile;
  physician: CharacterProfile;
  clinic: LocationProfile;
  road: LocationProfile;
  voiceA: StoryVoice;
  voiceB: StoryVoice;
} {
  const now = "2026-12-30T22:00:00.000Z";
  const voices = makeNineBaselineVoices();
  const baseState = createInitialGameState(voices);
  baseState.flags = { common_fact: "harbor-fog" };

  const rootNode: StoryNode = {
    id: "node-root",
    parentNodeId: null,
    fromChoiceId: null,
    fromChoiceLabel: null,
    depth: 0,
    sceneTitle: "Harbor Archive",
    locationId: "harbor-archive",
    mood: "mysterious",
    narration: "Rain drums on the chart room glass. Three paths split before midnight.",
    dialogue: [
      {
        speakerId: "maren-vance",
        expression: "tense",
        text: "Decide where you go before the storm gate drops.",
      },
    ],
    innerVoices: [],
    choices: [
      { id: "choice-a", label: "Slip down the alley", tone: "base-voice-1", risk: "high", check: null },
      { id: "choice-b", label: "Visit the dockside infirmary", tone: "base-voice-2", risk: "low", check: null },
      { id: "choice-c", label: "Leave town by the coastal road", tone: "base-voice-3", risk: "low", check: null },
    ],
    statePatch: {},
    stateSnapshot: baseState,
    memorySummary: "Three routes open from Harbor Archive.",
    createdAt: now,
    generatedBy: "mock/loom-demo-v1",
    isDraft: false,
    committedAt: now,
  };

  const assassin: CharacterProfile = {
    id: "pale-assassin",
    name: "Pale Assassin",
    role: "Hired Blade",
    bio: "Waits beneath the jetty with a wet stiletto.",
    visualPrompt: "Lean hooded assassin under blue harbor rain.",
    accentColor: "#d05147",
    portraits: {},
  };
  const voiceA: StoryVoice = {
    id: "paranoia-whisper",
    name: "Paranoia Whisper",
    persona: "Counts knives in every doorway.",
    color: "#d05147",
    startingLevel: 5,
  };

  const physician: CharacterProfile = {
    id: "dr-sable",
    name: "Dr. Sable",
    role: "Harbor Physician",
    bio: "Stitches dockhands and keeps quiet records.",
    visualPrompt: "Tired older physician with brass spectacles and wool shawl.",
    accentColor: "#7f9468",
    portraits: {},
  };
  const clinic: LocationProfile = {
    id: "dockside-clinic",
    name: "Dockside Clinic",
    description: "Carbolic steam and flickering amber gas lamps.",
    visualPrompt: "Cramped coastal clinic room with glass jars and amber lamp.",
    moodColor: "#7f9468",
  };
  const voiceB: StoryVoice = {
    id: "clinical-mercy",
    name: "Clinical Mercy",
    persona: "Measures fevers, trembling hands, and salvageable lives.",
    color: "#7f9468",
    startingLevel: 5,
  };

  const road: LocationProfile = {
    id: "coastal-road",
    name: "Old Coastal Road",
    description: "Wet gravel climbing away from the breakwater.",
    visualPrompt: "Rain-swept cliffside road disappearing into fog.",
    moodColor: "#5cb6d4",
  };

  const story: Story = {
    id: storyId,
    title: "Broadcast From Tomorrow",
    genre: "Coastal Literary Noir",
    premise: "A dead lighthouse broadcasts tomorrow's ledger.",
    artStyle: "Impasto oil painting.",
    createdAt: now,
    updatedAt: now,
    currentNodeId: rootNode.id,
    rootNodeId: rootNode.id,
    modelConfig: {
      ...DEFAULT_MODEL_CONFIG,
      textProvider: "mock",
      imageProvider: "mock",
      enableSkillChecks: true,
    },
    voices,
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
        visualPrompt: "Dusk harbor archive.",
        moodColor: "#d9a952",
        imageUrl: "/demo-art/harbor-archive.jpg",
      },
    },
    nodes: { [rootNode.id]: rootNode },
    visitedNodeIds: [rootNode.id],
    branchProvenanceVersion: 2,
    artCache: {
      locations: {
        "harbor-archive": {
          url: "/demo-art/harbor-archive.jpg",
          promptHash: computeVisualPromptHash("Dusk harbor archive."),
        },
      },
    },
  };

  const nodeA: StoryNode = {
    ...rootNode,
    id: "node-a",
    parentNodeId: rootNode.id,
    fromChoiceId: "choice-a",
    fromChoiceLabel: "Slip down the alley",
    depth: 1,
    sceneTitle: "Knife Under the Jetty",
    dialogue: [
      { speakerId: "pale-assassin", expression: "guarded", text: "You took the wrong turn." },
    ],
    stateSnapshot: { ...clone(baseState), turn: 2, flags: { ...baseState.flags, met_assassin: true } },
    memorySummary: "Ambushed by Pale Assassin.",
    isDraft: true,
    committedAt: null,
    discoveries: {
      characters: { [assassin.id]: assassin },
      voices: [voiceA],
    },
  };

  const nodeB: StoryNode = {
    ...rootNode,
    id: "node-b",
    parentNodeId: rootNode.id,
    fromChoiceId: "choice-b",
    fromChoiceLabel: "Visit the dockside infirmary",
    depth: 1,
    sceneTitle: "Carbolic & Secrets",
    locationId: clinic.id,
    dialogue: [
      { speakerId: "dr-sable", expression: "warm", text: "Sit before your hands freeze." },
    ],
    stateSnapshot: { ...clone(baseState), turn: 2, flags: { ...baseState.flags, met_physician: true } },
    memorySummary: "Met Dr. Sable at Dockside Clinic.",
    isDraft: true,
    committedAt: null,
    discoveries: {
      characters: { [physician.id]: physician },
      locations: { [clinic.id]: clinic },
    },
  };

  const nodeC: StoryNode = {
    ...rootNode,
    id: "node-c",
    parentNodeId: rootNode.id,
    fromChoiceId: "choice-c",
    fromChoiceLabel: "Leave town by the coastal road",
    depth: 1,
    sceneTitle: "Leaving the Fog",
    locationId: road.id,
    dialogue: [
      { speakerId: "maren-vance", expression: "neutral", text: "Don't look back at the beacon." },
    ],
    stateSnapshot: { ...clone(baseState), turn: 2, flags: { ...baseState.flags, left_town: true } },
    memorySummary: "Left town along the Old Coastal Road.",
    isDraft: true,
    committedAt: null,
    discoveries: {
      locations: { [road.id]: road },
    },
  };

  return { story, nodeA, nodeB, nodeC, assassin, physician, clinic, road, voiceA, voiceB };
}

let tempDir = "";

before(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "loom-test-2a-"));
});

after(async () => {
  if (tempDir) {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

function registerStoreContractSuite(
  label: string,
  createStore: (opts?: { failNextCommit?: boolean }) => {
    store: StoryStore;
    setFailNextCommit?: (val: boolean) => void;
    makeHalfwayFailStore?: () => StoryStore;
  }
) {
  describe(`Sprint 2A contract — ${label}`, () => {
    it("3-branch isolation (finish B -> A -> C): C knows neither A nor B; rewind to B isolates A & C; voice slot cap stays free", async () => {
      const { store } = createStore();
      const fx = makeThreeBranchStory(`s-3branch-${label.replace(/\W+/g, "-")}`);
      await store.createStory(fx.story);

      const dA = makeDeferred<StoryNode | null>();
      const dB = makeDeferred<StoryNode | null>();
      const dC = makeDeferred<StoryNode | null>();

      const saveInOrder = async () => {
        const pB = dB.promise.then((n) => store.saveDraftNode(fx.story.id, n!));
        const pA = dA.promise.then((n) => store.saveDraftNode(fx.story.id, n!));
        const pC = dC.promise.then((n) => store.saveDraftNode(fx.story.id, n!));

        // Finish in exact required order: B, then A, then C.
        dB.resolve(fx.nodeB);
        await pB;
        dA.resolve(fx.nodeA);
        await pA;
        dC.resolve(fx.nodeC);
        await pC;
      };
      await saveInOrder();

      // Choose C.
      const commitC = await store.commitNode(fx.story.id, {
        nodeId: fx.nodeC.id,
        mode: "advance",
        expectedParentNodeId: "node-root",
      });
      assert.equal(commitC.status, "committed");
      if (commitC.status !== "committed") return;

      const loadedAtC = await store.getStory(fx.story.id);
      assert.ok(loadedAtC);
      const clientAtC = projectStoryForClient(loadedAtC);
      const promptAtC = buildContinuationPrefix(loadedAtC, loadedAtC.nodes[fx.nodeC.id]);

      // Client & writer prompt on C know baseline + road ONLY.
      assert.ok(clientAtC.characters["maren-vance"]);
      assert.equal(clientAtC.characters["pale-assassin"], undefined);
      assert.equal(clientAtC.characters["dr-sable"], undefined);
      assert.ok(clientAtC.locations["coastal-road"]);
      assert.equal(clientAtC.locations["dockside-clinic"], undefined);
      assert.equal(clientAtC.voices?.length, 9);
      assert.equal(
        clientAtC.voices?.some((v) => v.id === "paranoia-whisper"),
        false
      );
      assert.equal(clientAtC.nodes["node-a"], undefined);
      assert.equal(clientAtC.nodes["node-b"], undefined);
      assert.equal(clientAtC.artCache, undefined);

      assert.equal(promptAtC.includes("pale-assassin"), false);
      assert.equal(promptAtC.includes("paranoia-whisper"), false);
      assert.equal(promptAtC.includes("dr-sable"), false);
      assert.equal(promptAtC.includes("dockside-clinic"), false);
      assert.equal(promptAtC.includes("coastal-road"), true);

      // Rewind to root and choose B.
      const rewound = await store.commitNode(fx.story.id, {
        nodeId: "node-root",
        mode: "rewind",
      });
      assert.equal(rewound.status, "committed");
      if (rewound.status === "committed") {
        assert.equal(rewound.activeWorld.locations["coastal-road"], undefined);
        assert.equal(rewound.activeWorld.characters["dr-sable"], undefined);
      }

      const commitB = await store.commitNode(fx.story.id, {
        nodeId: fx.nodeB.id,
        mode: "advance",
        expectedParentNodeId: "node-root",
      });
      assert.equal(commitB.status, "committed");

      const loadedAtB = await store.getStory(fx.story.id);
      assert.ok(loadedAtB);
      const clientAtB = projectStoryForClient(loadedAtB);
      const promptAtB = buildContinuationPrefix(loadedAtB, loadedAtB.nodes[fx.nodeB.id]);

      assert.ok(clientAtB.characters["dr-sable"]);
      assert.ok(clientAtB.locations["dockside-clinic"]);
      assert.equal(clientAtB.characters["pale-assassin"], undefined);
      assert.equal(clientAtB.locations["coastal-road"], undefined);
      assert.equal(clientAtB.voices?.length, 9);
      assert.equal(
        clientAtB.voices?.some((v) => v.id === "paranoia-whisper"),
        false
      );
      assert.equal(promptAtB.includes("pale-assassin"), false);
      assert.equal(promptAtB.includes("paranoia-whisper"), false);
      assert.equal(promptAtB.includes("coastal-road"), false);
      assert.equal(promptAtB.includes("dr-sable"), true);
      assert.equal(promptAtB.includes("dockside-clinic"), true);

      // A's speculative 10th voice never consumed an active slot — B can awaken its own 10th voice.
      const childOfB: StoryNode = {
        ...fx.nodeB,
        id: "node-b-2",
        parentNodeId: fx.nodeB.id,
        fromChoiceId: "b-follow",
        fromChoiceLabel: "Examine the fever chart",
        depth: 2,
        isDraft: true,
        committedAt: null,
        discoveries: { voices: [fx.voiceB] },
      };
      await store.saveDraftNode(fx.story.id, childOfB);
      const commitB2 = await store.commitNode(fx.story.id, {
        nodeId: childOfB.id,
        mode: "advance",
        expectedParentNodeId: fx.nodeB.id,
      });
      assert.equal(commitB2.status, "committed");
      if (commitB2.status === "committed") {
        assert.equal(commitB2.activeWorld.voices.length, 10);
        assert.equal(
          commitB2.activeWorld.voices.some((v) => v.id === "clinical-mercy"),
          true
        );
        assert.equal(
          commitB2.activeWorld.voices.some((v) => v.id === "paranoia-whisper"),
          false
        );
      }

      // Chronicle still resolves location title for visited sibling node C cleanly.
      assert.equal(
        resolveNodeLocationLabel(clientAtB, clientAtB.nodes["node-c"]),
        "Old Coastal Road"
      );
    });

    it("art cache is reusable independent of story knowledge and rejects mismatched promptHash", async () => {
      const { store } = createStore();
      const fx = makeThreeBranchStory(`s-art-${label.replace(/\W+/g, "-")}`);
      await store.createStory(fx.story);
      await store.saveDraftNode(fx.story.id, fx.nodeB);
      await store.saveDraftNode(fx.story.id, fx.nodeC);
      await store.commitNode(fx.story.id, {
        nodeId: fx.nodeB.id,
        mode: "advance",
        expectedParentNodeId: "node-root",
      });

      const clinicHash = computeVisualPromptHash(fx.clinic.visualPrompt);
      const physicianHash = computeVisualPromptHash(fx.physician.visualPrompt);
      await Promise.all([
        store.updateAssetUrl(fx.story.id, {
          kind: "location",
          targetId: fx.clinic.id,
          promptHash: clinicHash,
        }, "/api/assets/test/clinic.jpg"),
        store.updateAssetUrl(fx.story.id, {
          kind: "portrait",
          targetId: fx.physician.id,
          expression: "warm",
          promptHash: physicianHash,
        }, "/api/assets/test/dr-sable-warm.jpg"),
        store.updateAssetUrl(fx.story.id, {
          kind: "voice",
          targetId: "base-voice-1",
          promptHash: computeVisualPromptHash("Baseline faculty 1."),
        }, "/api/assets/test/voice-1.jpg"),
      ]);

      // Rewind to root and visit C — clinic & physician stay hidden from knowledge & client payload.
      await store.commitNode(fx.story.id, { nodeId: "node-root", mode: "rewind" });
      await store.commitNode(fx.story.id, {
        nodeId: fx.nodeC.id,
        mode: "advance",
        expectedParentNodeId: "node-root",
      });
      const atC = await store.getStory(fx.story.id);
      assert.ok(atC);
      const clientAtC = projectStoryForClient(atC);
      assert.equal(clientAtC.locations["dockside-clinic"], undefined);
      assert.equal(clientAtC.characters["dr-sable"], undefined);
      assert.equal(clientAtC.artCache, undefined);

      // Return to B — both painted art URLs restore immediately.
      await store.commitNode(fx.story.id, { nodeId: fx.nodeB.id, mode: "rewind" });
      const atB = await store.getStory(fx.story.id);
      assert.ok(atB);
      const worldB = resolveActiveWorld(atB, fx.nodeB.id);
      assert.equal(worldB.locations["dockside-clinic"].imageUrl, "/api/assets/test/clinic.jpg");
      assert.equal(worldB.characters["dr-sable"].portraits.warm, "/api/assets/test/dr-sable-warm.jpg");
      assert.equal(worldB.voices[0].portraitUrl, "/api/assets/test/voice-1.jpg");

      // A different branch reusing slug "dr-sable" with a DIFFERENT visualPrompt must NOT inherit B's face.
      const altNode: StoryNode = {
        ...fx.nodeC,
        id: "node-c-alt",
        parentNodeId: fx.nodeC.id,
        fromChoiceId: "c-alt",
        depth: 2,
        isDraft: false,
        discoveries: {
          characters: {
            "dr-sable": {
              ...fx.physician,
              name: "Other Sable",
              visualPrompt: "Young clean-shaven courier in red cloak.",
              portraits: {},
            },
          },
        },
      };
      atB.nodes[altNode.id] = altNode;
      const worldAlt = resolveActiveWorld(atB, altNode.id);
      assert.equal(worldAlt.characters["dr-sable"].portraits.warm, undefined);
    });

    it("stress: commit twice (idempotent), two-tab conflict (409), rewind guard, late draft, racing sibling writes, and committed-node protection", async () => {
      const { store } = createStore();
      const fx = makeThreeBranchStory(`s-stress-${label.replace(/\W+/g, "-")}`);
      await store.createStory(fx.story);

      // Race two sibling draft writes concurrently + duplicate identical prefetch race.
      const [rA, rB, rADup] = await Promise.all([
        store.saveDraftNode(fx.story.id, fx.nodeA),
        store.saveDraftNode(fx.story.id, fx.nodeB),
        store.saveDraftNode(fx.story.id, { ...fx.nodeA, id: "node-a-dup" }),
      ]);
      assert.ok(rA && rB && rADup);
      assert.equal(rADup.id, rA.id);

      // Rewind onto uncommitted draft must be rejected.
      const badRewind = await store.commitNode(fx.story.id, {
        nodeId: fx.nodeA.id,
        mode: "rewind",
      });
      assert.equal(badRewind.status, "conflict");
      if (badRewind.status === "conflict") {
        assert.equal(badRewind.reason, "uncommitted_rewind_target");
      }

      // Tab 1 commits C; Tab 2 tries to commit A from root -> cursor_mismatch.
      await store.saveDraftNode(fx.story.id, fx.nodeC);
      const tab1First = await store.commitNode(fx.story.id, {
        nodeId: fx.nodeC.id,
        mode: "advance",
        expectedParentNodeId: "node-root",
      });
      assert.equal(tab1First.status, "committed");

      // Commit twice -> idempotent, no duplicate visitedNodeIds.
      const tab1Second = await store.commitNode(fx.story.id, {
        nodeId: fx.nodeC.id,
        mode: "advance",
        expectedParentNodeId: "node-root",
      });
      assert.equal(tab1Second.status, "committed");
      if (tab1Second.status === "committed") {
        assert.equal(tab1Second.wasDraft, false);
        assert.deepEqual(tab1Second.visitedNodeIds, ["node-root", "node-c"]);
      }

      const tab2 = await store.commitNode(fx.story.id, {
        nodeId: fx.nodeA.id,
        mode: "advance",
        expectedParentNodeId: "node-root",
      });
      assert.equal(tab2.status, "conflict");
      if (tab2.status === "conflict") {
        assert.equal(tab2.reason, "cursor_mismatch");
        assert.equal(tab2.currentNodeId, "node-c");
      }

      // Late saveDraftNode(A) after cursor moved to C never touches C or baseline registries.
      await store.saveDraftNode(
        fx.story.id,
        { ...fx.nodeA, sceneTitle: "Late A Revision" },
        { replaceExisting: true }
      );
      // Attempting replaceExisting on committed C must leave C completely untouched.
      const preservedC = await store.saveDraftNode(
        fx.story.id,
        { ...fx.nodeC, sceneTitle: "CORRUPTED C" },
        { replaceExisting: true }
      );
      assert.equal(preservedC?.sceneTitle, "Leaving the Fog");

      const afterStress = await store.getStory(fx.story.id);
      assert.ok(afterStress);
      assert.equal(afterStress.currentNodeId, "node-c");
      assert.equal(afterStress.nodes["node-a"].isDraft, true);
      assert.equal(afterStress.nodes["node-a"].sceneTitle, "Late A Revision");
      assert.equal(afterStress.nodes["node-c"].sceneTitle, "Leaving the Fog");
      assert.equal(afterStress.characters["pale-assassin"], undefined);
      assert.equal(afterStress.characters["dr-sable"], undefined);
    });

    it("stress: halfway failure leaves cursor, visited list, and draft flag unchanged", async () => {
      const { store, setFailNextCommit, makeHalfwayFailStore } = createStore({
        failNextCommit: true,
      });
      const fx = makeThreeBranchStory(`s-fail-${label.replace(/\W+/g, "-")}`);
      await store.createStory(fx.story);
      await store.saveDraftNode(fx.story.id, fx.nodeC);

      const failStore = makeHalfwayFailStore ? makeHalfwayFailStore() : store;
      if (setFailNextCommit) setFailNextCommit(true);

      await assert.rejects(() =>
        failStore.commitNode(fx.story.id, {
          nodeId: fx.nodeC.id,
          mode: "advance",
          expectedParentNodeId: "node-root",
        })
      );

      const afterFail = await store.getStory(fx.story.id);
      assert.ok(afterFail);
      assert.equal(afterFail.currentNodeId, "node-root");
      assert.deepEqual(afterFail.visitedNodeIds, ["node-root"]);
      assert.equal(afterFail.nodes["node-c"].isDraft, true);
    });

    it("provenance routing: recasting voice on branch-discovered NPC stays scoped to that branch", async () => {
      const { store } = createStore();
      const fx = makeThreeBranchStory(`s-cast-${label.replace(/\W+/g, "-")}`);
      await store.createStory(fx.story);
      await store.saveDraftNode(fx.story.id, fx.nodeB);
      await store.commitNode(fx.story.id, {
        nodeId: fx.nodeB.id,
        mode: "advance",
        expectedParentNodeId: "node-root",
      });

      const updated = await store.updateCharacterState(fx.story.id, {
        nodeId: fx.nodeB.id,
        characterVoicePatch: {
          characterId: "dr-sable",
          provider: "fish",
          voiceId: "custom-sable-voice",
        },
      });
      assert.equal(
        updated?.characters?.["dr-sable"]?.voiceAssignments?.fish,
        "custom-sable-voice"
      );

      const raw = await store.getStory(fx.story.id);
      assert.ok(raw);
      assert.equal(raw.characters["dr-sable"], undefined);
      assert.equal(
        raw.nodes["node-b"].discoveries?.characters?.["dr-sable"]?.voiceAssignments
          ?.fish,
        "custom-sable-voice"
      );
    });

    it("QA regression #1: updateAssetUrl writes cleanly onto fresh empty artCache ({})", async () => {
      const { store } = createStore();
      const fx = makeThreeBranchStory(`s-empty-cache-${label.replace(/\W+/g, "-")}`);
      fx.story.artCache = {};
      fx.story.characters["maren-vance"].portraits = undefined as unknown as Record<string, string>;
      await store.createStory(fx.story);

      await store.updateAssetUrl(fx.story.id, {
        kind: "location",
        targetId: "harbor-archive",
        promptHash: computeVisualPromptHash("Dusk harbor archive."),
      }, "/api/assets/test/fresh-loc.jpg");
      await store.updateAssetUrl(fx.story.id, {
        kind: "voice",
        targetId: "base-voice-1",
        promptHash: computeVisualPromptHash("Baseline faculty 1."),
      }, "/api/assets/test/fresh-voice.jpg");
      await store.updateAssetUrl(fx.story.id, {
        kind: "portrait",
        targetId: "maren-vance",
        expression: "tense",
        promptHash: computeVisualPromptHash("Weary archivist in damp navy coat."),
      }, "/api/assets/test/fresh-maren.jpg");

      const loaded = await store.getStory(fx.story.id);
      assert.ok(loaded);
      assert.equal(loaded.artCache?.locations?.["harbor-archive"]?.url, "/api/assets/test/fresh-loc.jpg");
      assert.equal(loaded.artCache?.voices?.["base-voice-1"]?.url, "/api/assets/test/fresh-voice.jpg");
      assert.equal(loaded.artCache?.portraits?.["maren-vance"]?.tense?.url, "/api/assets/test/fresh-maren.jpg");
    });

    it("QA regression #4: deleting a branch-introduced voice persists without resurrection, and removing all baseline voices avoids classic fallback", async () => {
      const { store } = createStore();
      const fx = makeThreeBranchStory(`s-voice-del-${label.replace(/\W+/g, "-")}`);
      await store.createStory(fx.story);
      const branchVoiceNode: StoryNode = {
        ...fx.nodeB,
        discoveries: {
          ...fx.nodeB.discoveries,
          voices: [fx.voiceB],
        },
      };
      await store.saveDraftNode(fx.story.id, branchVoiceNode);
      await store.commitNode(fx.story.id, {
        nodeId: branchVoiceNode.id,
        mode: "advance",
        expectedParentNodeId: "node-root",
      });

      // Delete the branch-awakened voice by sending only the 9 baseline voices.
      const afterDelete = await store.updateCharacterState(fx.story.id, {
        nodeId: branchVoiceNode.id,
        voices: fx.story.voices,
      });
      assert.equal(
        afterDelete?.voices?.some((v) => v.id === fx.voiceB.id),
        false,
        "Deleted branch voice must not appear in updateCharacterState response"
      );

      const reloadedAfterDelete = await store.getStory(fx.story.id);
      assert.ok(reloadedAfterDelete);
      assert.equal(
        resolveActiveWorld(reloadedAfterDelete, branchVoiceNode.id).voices.some(
          (v) => v.id === fx.voiceB.id
        ),
        false,
        "Deleted branch voice must not resurrect on reload"
      );

      // Re-add clinical-mercy on branch node, then delete ALL baseline voices keeping only clinical-mercy.
      await store.saveDraftNode(
        fx.story.id,
        {
          ...fx.nodeC,
          discoveries: {
            ...fx.nodeC.discoveries,
            voices: [fx.voiceB],
          },
        }
      );
      await store.commitNode(fx.story.id, { nodeId: "node-root", mode: "rewind" });
      await store.commitNode(fx.story.id, {
        nodeId: fx.nodeC.id,
        mode: "advance",
        expectedParentNodeId: "node-root",
      });
      await store.updateCharacterState(fx.story.id, {
        nodeId: fx.nodeC.id,
        voices: [fx.voiceB],
      });
      const afterKeepOnlyBranch = await store.getStory(fx.story.id);
      assert.ok(afterKeepOnlyBranch);
      const voicesAfterKeep = resolveActiveWorld(
        afterKeepOnlyBranch,
        fx.nodeC.id
      ).voices;
      assert.deepEqual(
        voicesAfterKeep.map((v) => v.id),
        [fx.voiceB.id],
        "Keeping only a branch voice must not resurrect CLASSIC_DEFAULT_VOICES"
      );
    });

    it("QA regression #5: listStories enforces promptHash on coverImageUrl and resolves ancestor branch locations", async () => {
      const { store } = createStore();
      const fx = makeThreeBranchStory(`s-list-hash-${label.replace(/\W+/g, "-")}`);
      await store.createStory(fx.story);

      const sharedDockA: LocationProfile = {
        id: "shared-dock",
        name: "Snowy Wharf",
        description: "Frozen timber.",
        visualPrompt: "snowy wharf",
        moodColor: "#5cb6d4",
      };
      const sharedDockB: LocationProfile = {
        id: "shared-dock",
        name: "Burning Depot",
        description: "Roaring embers.",
        visualPrompt: "burning depot",
        moodColor: "#d05147",
      };
      const nodeADock: StoryNode = {
        ...fx.nodeA,
        locationId: "shared-dock",
        discoveries: { locations: { "shared-dock": sharedDockA } },
      };
      const nodeBDock: StoryNode = {
        ...fx.nodeB,
        locationId: "shared-dock",
        discoveries: { locations: { "shared-dock": sharedDockB } },
      };
      const nodeBChild: StoryNode = {
        ...fx.nodeB,
        id: "node-b-t3",
        parentNodeId: fx.nodeB.id,
        fromChoiceId: "stay-at-depot",
        depth: 2,
        locationId: "shared-dock",
        discoveries: undefined,
      };
      await store.saveDraftNode(fx.story.id, nodeADock);
      await store.saveDraftNode(fx.story.id, nodeBDock);

      // Paint Branch A's snowy wharf.
      await store.updateAssetUrl(fx.story.id, {
        kind: "location",
        targetId: "shared-dock",
        promptHash: computeVisualPromptHash("snowy wharf"),
      }, "/api/assets/test/snowy-wharf.jpg");

      // Commit Branch B (burning depot, unpainted) and advance to Turn 3 child still at shared-dock.
      await store.commitNode(fx.story.id, {
        nodeId: nodeBDock.id,
        mode: "advance",
        expectedParentNodeId: "node-root",
      });
      await store.saveDraftNode(fx.story.id, nodeBChild);
      await store.commitNode(fx.story.id, {
        nodeId: nodeBChild.id,
        mode: "advance",
        expectedParentNodeId: nodeBDock.id,
      });

      const listUnpainted = await store.listStories();
      const summaryUnpainted = listUnpainted.find((s) => s.id === fx.story.id);
      assert.ok(summaryUnpainted);
      assert.equal(
        summaryUnpainted.coverImageUrl,
        undefined,
        "Mismatched promptHash art must not leak into listStories coverImageUrl"
      );

      // Now paint Branch B's burning depot and confirm Turn 3 child resolves it via ancestor lineage.
      await store.updateAssetUrl(fx.story.id, {
        kind: "location",
        targetId: "shared-dock",
        promptHash: computeVisualPromptHash("burning depot"),
      }, "/api/assets/test/burning-depot.jpg");

      const listPainted = await store.listStories();
      const summaryPainted = listPainted.find((s) => s.id === fx.story.id);
      assert.ok(summaryPainted);
      assert.equal(summaryPainted.coverImageUrl, "/api/assets/test/burning-depot.jpg");
    });
  });
}

registerStoreContractSuite("LocalFileStoryStore (real)", () => {
  const dir = path.join(tempDir, `local-${Math.random().toString(36).slice(2, 8)}`);
  const store = new LocalFileStoryStore(dir);
  return {
    store,
    makeHalfwayFailStore() {
      const failing = new LocalFileStoryStore(dir);
      const origRename = fs.rename;
      let tripped = false;
      (failing as unknown as { writeStoryAtomic: () => Promise<void> }).writeStoryAtomic =
        async () => {
          void origRename;
          if (!tripped) {
            tripped = true;
            throw new Error("Simulated mid-write disk error");
          }
        };
      return failing;
    },
  };
});

registerStoreContractSuite("SupabaseStoryStore (simulated)", () => {
  const sim = createSimulatedSupabaseClient();
  const store = new SupabaseStoryStore(
    "https://simulated.local",
    "simulated-key",
    sim.client
  );
  return {
    store,
    setFailNextCommit: (val: boolean) => sim.setFailNextCommitRpc(val),
  };
});

describe("Sprint 2A QA regressions — SQL, TOCTOU, route guards, and discovery sanitization", () => {
  it("QA regression #1: supabase/schema.sql loom_upsert_art_cache avoids nested jsonb_set on missing intermediate keys", async () => {
    const schemaPath = path.resolve(process.cwd(), "supabase/schema.sql");
    const sql = await fs.readFile(schemaPath, "utf8");
    const fnStart = sql.indexOf("create or replace function public.loom_upsert_art_cache");
    assert.ok(fnStart >= 0, "loom_upsert_art_cache must exist in supabase/schema.sql");
    const fnBody = sql.slice(fnStart);

    // Direct 2-key jsonb_set on v_cache silently no-ops in Postgres when art_cache = '{}'::jsonb.
    assert.equal(
      /jsonb_set\s*\(\s*v_cache\s*,\s*array\[\s*'locations'\s*,\s*p_target_id\s*\]/i.test(fnBody),
      false,
      "loom_upsert_art_cache must merge 'locations' parent object instead of calling jsonb_set on missing nested key"
    );
    assert.equal(
      /jsonb_set\s*\(\s*v_cache\s*,\s*array\[\s*'voices'\s*,\s*p_target_id\s*\]/i.test(fnBody),
      false,
      "loom_upsert_art_cache must merge 'voices' parent object instead of calling jsonb_set on missing nested key"
    );
    assert.equal(
      /jsonb_set\s*\(\s*v_characters\s*,\s*array\[\s*p_target_id\s*,\s*'portraits'\s*,\s*p_expression\s*\]/i.test(fnBody),
      false,
      "loom_upsert_art_cache must merge character 'portraits' parent object instead of calling jsonb_set on missing nested key"
    );

    // Verify our pgJsonbSet helper truly reproduces Postgres behavior on empty object.
    const untouched = pgJsonbSet({}, ["locations", "harbor"], { url: "/x.jpg" }, true);
    assert.deepEqual(untouched, {});
    const merged = pgJsonbSet({}, ["locations"], { harbor: { url: "/x.jpg" } }, true);
    assert.deepEqual(merged, { locations: { harbor: { url: "/x.jpg" } } });
  });

  it("QA regression #2: SupabaseStoryStore.saveDraftNode TOCTOU race never overwrites a concurrently committed node", async () => {
    const sim = createSimulatedSupabaseClient();
    const store = new SupabaseStoryStore(
      "https://simulated.local",
      "simulated-key",
      sim.client
    );
    const fx = makeThreeBranchStory("s-toctou-race");
    await store.createStory(fx.story);
    await store.saveDraftNode(fx.story.id, fx.nodeA);

    // Simulate Tab 1 committing node-a strictly between saveDraftNode's SELECT and its write.
    sim.setOnBeforeStoryNodesWrite(async () => {
      const committed = await store.commitNode(fx.story.id, {
        nodeId: fx.nodeA.id,
        mode: "advance",
        expectedParentNodeId: "node-root",
      });
      assert.equal(committed.status, "committed");
    });

    const returned = await store.saveDraftNode(
      fx.story.id,
      { ...fx.nodeA, sceneTitle: "OVERWRITTEN BY LATE PREFETCH" },
      { replaceExisting: true }
    );
    assert.ok(returned);
    assert.equal(returned.isDraft, false);
    assert.equal(returned.sceneTitle, "Knife Under the Jetty");

    const loaded = await store.getStory(fx.story.id);
    assert.ok(loaded);
    assert.equal(loaded.nodes[fx.nodeA.id].isDraft, false);
    assert.equal(loaded.nodes[fx.nodeA.id].sceneTitle, "Knife Under the Jetty");
    assert.ok(loaded.nodes[fx.nodeA.id].committedAt);
  });

  it("QA regression #3 & #6: real route handlers guard committed nodes and avoid regenerating committed children on force=true", async () => {
    const routeDataDir = path.join(tempDir, "route-guards");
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
      const narrateRoute = await import("@/app/api/stories/[id]/narrate/route");
      const characterRoute = await import("@/app/api/stories/[id]/character/route");

      const store = getStoryStore();
      assert.equal(store.backend, "local");
      const fx = makeThreeBranchStory("s-route-guards");
      fx.story.modelConfig = {
        ...fx.story.modelConfig,
        voiceProvider: "fish",
        voiceModel: "s1",
      };
      await store.createStory(fx.story);
      await store.saveDraftNode(fx.story.id, fx.nodeA);
      await store.saveDraftNode(fx.story.id, fx.nodeC);
      await store.commitNode(fx.story.id, {
        nodeId: fx.nodeC.id,
        mode: "advance",
        expectedParentNodeId: "node-root",
      });
      await store.commitNode(fx.story.id, { nodeId: "node-root", mode: "rewind" });

      const params = Promise.resolve({ id: fx.story.id });

      // #3a: force=true on already-committed child node-c MUST reuse node-c (cached: true, zero LLM call).
      const forceCommittedRes = await prefetchRoute.POST(
        new Request("http://localhost/api/stories/s-route-guards/prefetch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            parentNodeId: "node-root",
            choiceId: "choice-c",
            force: true,
          }),
        }),
        { params }
      );
      assert.equal(forceCommittedRes.status, 200);
      const forceCommittedBody = (await forceCommittedRes.json()) as {
        nodeId: string;
        cached: boolean;
      };
      assert.equal(forceCommittedBody.nodeId, fx.nodeC.id);
      assert.equal(
        forceCommittedBody.cached,
        true,
        "force=true must not execute generation for an already-committed child"
      );

      // #3b: prefetching from uncommitted draft parent node-a MUST return 409.
      const draftParentRes = await prefetchRoute.POST(
        new Request("http://localhost/api/stories/s-route-guards/prefetch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            parentNodeId: fx.nodeA.id,
            choiceId: "choice-a",
          }),
        }),
        { params }
      );
      assert.equal(
        draftParentRes.status,
        409,
        "prefetch must reject uncommitted draft parentNodeId with 409"
      );

      // #6a: narrate on uncommitted draft node-a MUST return 409.
      const narrateDraftRes = await narrateRoute.POST(
        new Request("http://localhost/api/stories/s-route-guards/narrate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            nodeId: fx.nodeA.id,
            beatKey: "node-a-d-0",
            text: "You took the wrong turn.",
            speakerType: "dialogue",
            speakerId: "pale-assassin",
          }),
        }),
        { params }
      );
      assert.equal(
        narrateDraftRes.status,
        409,
        "narrate must reject uncommitted draft nodeId with 409"
      );

      // #6b: character PATCH on uncommitted draft node-a MUST return 409.
      const charDraftRes = await characterRoute.PATCH(
        new Request("http://localhost/api/stories/s-route-guards/character", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            nodeId: fx.nodeA.id,
            equipped: { head: "Wool Cap" },
          }),
        }),
        { params }
      );
      assert.equal(
        charDraftRes.status,
        409,
        "character PATCH must reject uncommitted draft nodeId with 409"
      );
    } finally {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("QA regression #8: sanitizeBranchDiscoveries trims IDs, drops empty IDs, dedupes, and clamps runaway fields", async () => {
    const storyGen = (await import("@/lib/ai/story-generator")) as Record<
      string,
      unknown
    >;
    const sanitize = storyGen.sanitizeBranchDiscoveries as
      | ((
          parentWorld: {
            characters: Record<string, CharacterProfile>;
            locations: Record<string, LocationProfile>;
          },
          rawCharacters: Array<{
            id: string;
            name: string;
            role: string;
            bio: string;
            visualPrompt: string;
            accentColor: string;
            voiceGender: "female" | "male" | "androgynous";
            voiceAge: "young" | "adult" | "middle" | "older";
            voiceTimbre: string;
          }>,
          rawLocations: Array<{
            id: string;
            name: string;
            description: string;
            visualPrompt: string;
            moodColor: string;
          }>
        ) => {
          newCharacters: Record<string, CharacterProfile>;
          newLocations: Record<string, LocationProfile>;
        })
      | undefined;

    assert.equal(
      typeof sanitize,
      "function",
      "story-generator must export sanitizeBranchDiscoveries"
    );

    const fx = makeThreeBranchStory("s-sanitize");
    const longName = "Dr. ".padEnd(200, "X");
    const longRole = "Chief Archivist ".padEnd(200, "Y");
    const { newCharacters, newLocations } = sanitize!(
      {
        characters: fx.story.characters,
        locations: fx.story.locations,
      },
      [
        {
          id: "  ",
          name: "   ",
          role: "Ghost",
          bio: "Empty id and name.",
          visualPrompt: "Fog.",
          accentColor: "#ffffff",
          voiceGender: "androgynous",
          voiceAge: "adult",
          voiceTimbre: "hollow",
        },
        {
          id: "  new-doc  ",
          name: longName,
          role: longRole,
          bio: "B".repeat(950),
          visualPrompt: "V".repeat(1400),
          accentColor: "not-a-hex",
          voiceGender: "female",
          voiceAge: "older",
          voiceTimbre: "T".repeat(180),
        },
        {
          id: "new-doc",
          name: "Duplicate Doc",
          role: "Dup",
          bio: "Should be ignored.",
          visualPrompt: "Dup.",
          accentColor: "#112233",
          voiceGender: "male",
          voiceAge: "adult",
          voiceTimbre: "flat",
        },
        {
          id: "   ",
          name: "Harbor Watchman!",
          role: "Lookout",
          bio: "Fallback slug id from name.",
          visualPrompt: "Coat.",
          accentColor: "#5cb6d4",
          voiceGender: "male",
          voiceAge: "middle",
          voiceTimbre: "raspy",
        },
      ],
      [
        {
          id: "  ",
          name: "  ",
          description: "Empty.",
          visualPrompt: "Empty.",
          moodColor: "#000000",
        },
        {
          id: "  old-pier  ",
          name: "P".repeat(200),
          description: "D".repeat(1200),
          visualPrompt: "W".repeat(1400),
          moodColor: "invalid",
        },
        {
          id: "old-pier",
          name: "Duplicate Pier",
          description: "Ignored.",
          visualPrompt: "Ignored.",
          moodColor: "#abcdef",
        },
      ]
    );

    assert.deepEqual(Object.keys(newCharacters).sort(), [
      "harbor-watchman",
      "new-doc",
    ]);
    assert.equal(newCharacters["new-doc"].name.length, 120);
    assert.equal(newCharacters["new-doc"].role.length, 160);
    assert.equal(newCharacters["new-doc"].bio.length, 800);
    assert.equal(newCharacters["new-doc"].visualPrompt.length, 1200);
    assert.equal(newCharacters["new-doc"].voiceProfile?.timbre.length, 120);
    assert.match(newCharacters["new-doc"].accentColor, /^#[0-9a-fA-F]{6}$/);

    assert.deepEqual(Object.keys(newLocations), ["old-pier"]);
    assert.equal(newLocations["old-pier"].name.length, 120);
    assert.equal(newLocations["old-pier"].description.length, 1000);
    assert.equal(newLocations["old-pier"].visualPrompt.length, 1200);
    assert.match(newLocations["old-pier"].moodColor, /^#[0-9a-fA-F]{6}$/);
  });
});

describe("Sprint 2A — Legacy pre-2A save compatibility", () => {
  it("loads legacy save without branchProvenanceVersion/isDraft, hides unvisited legacy drafts, and isolates new discoveries", async () => {
    const dir = path.join(tempDir, "legacy-2a");
    const store = new LocalFileStoryStore(dir);
    const now = "2026-12-29T10:00:00.000Z";
    const voices: StoryVoice[] = [
      { id: "sharp-eye", name: "Sharp Eye", persona: "Analytical.", color: "#5cb6d4", startingLevel: 5 },
    ];
    const baseState = createInitialGameState(voices);
    const rootNode: StoryNode = {
      id: "legacy-root",
      parentNodeId: null,
      fromChoiceId: null,
      fromChoiceLabel: null,
      depth: 0,
      sceneTitle: "Legacy Opening",
      locationId: "harbor-archive",
      mood: "calm",
      narration: "Legacy narration.",
      dialogue: [{ speakerId: "legacy-npc", expression: "neutral", text: "Hello." }],
      choices: [
        { id: "go-new", label: "Explore newly generated branch", tone: "sharp-eye", risk: "low", check: null },
      ],
      statePatch: {},
      stateSnapshot: baseState,
      memorySummary: "Legacy root.",
      createdAt: now,
      generatedBy: "mock/loom-demo-v1",
      // Deliberately NO isDraft / committedAt / discoveries
    };
    const unvisitedLegacyDraft: StoryNode = {
      ...rootNode,
      id: "legacy-unvisited-draft",
      parentNodeId: rootNode.id,
      fromChoiceId: "old-choice",
      depth: 1,
      sceneTitle: "Unvisited Legacy Draft",
    };
    const legacyStory: Story = {
      id: "story-legacy-2a",
      title: "Legacy Chronicle",
      genre: "Noir",
      premise: "Created before branch provenance existed.",
      artStyle: "Oil.",
      createdAt: now,
      updatedAt: now,
      currentNodeId: rootNode.id,
      rootNodeId: rootNode.id,
      modelConfig: { ...DEFAULT_MODEL_CONFIG, textProvider: "mock", imageProvider: "mock" },
      voices,
      characters: {
        "legacy-npc": {
          id: "legacy-npc",
          name: "Old Contact",
          role: "Preserved Baseline",
          bio: "Pre-2A entry whose origin cannot be reconstructed.",
          visualPrompt: "Old contact.",
          accentColor: "#d9a952",
          portraits: { neutral: "/demo-art/maren-vance.jpg" },
        },
      },
      locations: {
        "harbor-archive": {
          id: "harbor-archive",
          name: "Harbor Archive",
          description: "Legacy room.",
          visualPrompt: "Legacy room.",
          moodColor: "#d9a952",
          imageUrl: "/demo-art/harbor-archive.jpg",
        },
      },
      nodes: {
        [rootNode.id]: rootNode,
        [unvisitedLegacyDraft.id]: unvisitedLegacyDraft,
      },
      visitedNodeIds: [rootNode.id],
      // Deliberately NO branchProvenanceVersion / artCache
    };

    await store.createStory(legacyStory);
    const loaded = await store.getStory(legacyStory.id);
    assert.ok(loaded);
    assert.equal(isNodeCommitted(loaded, loaded.nodes["legacy-root"]), true);
    assert.equal(isNodeCommitted(loaded, loaded.nodes["legacy-unvisited-draft"]), false);

    const projected = projectStoryForClient(loaded);
    assert.ok(projected.characters["legacy-npc"]);
    assert.equal(projected.characters["legacy-npc"].portraits.neutral, "/demo-art/maren-vance.jpg");
    assert.equal(projected.locations["harbor-archive"].imageUrl, "/demo-art/harbor-archive.jpg");
    assert.equal(projected.nodes["legacy-unvisited-draft"], undefined);

    // New speculative branch written onto legacy save stays isolated.
    await store.saveDraftNode(legacyStory.id, {
      ...rootNode,
      id: "new-isolated-draft",
      parentNodeId: rootNode.id,
      fromChoiceId: "go-new",
      depth: 1,
      sceneTitle: "Fresh Branch",
      discoveries: {
        characters: {
          "new-stranger": {
            id: "new-stranger",
            name: "New Stranger",
            role: "Unknown",
            bio: "Should stay isolated.",
            visualPrompt: "Stranger.",
            accentColor: "#a578d6",
            portraits: {},
          },
        },
      },
    });
    const afterDraft = await store.getStory(legacyStory.id);
    assert.ok(afterDraft);
    assert.ok(afterDraft.characters["legacy-npc"]);
    assert.equal(afterDraft.characters["new-stranger"], undefined);
  });
});
