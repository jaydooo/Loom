import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildProtagonistBodyPrompt } from "@/lib/ai/image-generator";
import { buildMockOpening } from "@/lib/ai/mock-story";
import {
  buildExplicitEquippedPayload,
  resolveOpeningLoadout,
} from "@/lib/game/inventory";
import { DEFAULT_MODEL_CONFIG } from "@/lib/game/model-catalog";
import {
  DEFAULT_ITEM_CATALOG,
  computeLoadoutSignature,
  getGearStatBonuses,
  inferItemMeta,
  resolveCharacterLoadout,
  resolveProtagonist,
} from "@/lib/game/protagonist";
import { applyStatePatch, createInitialGameState } from "@/lib/game/state-engine";
import type {
  GameState,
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

const TEST_VOICES: StoryVoice[] = [
  { id: "insight", name: "Sharp Eye", persona: "Spots physical clues.", color: "#5cb6d4", startingLevel: 5 },
  { id: "psyche", name: "Inland Echo", persona: "Reads silence and trust.", color: "#a578d6", startingLevel: 5 },
  { id: "resolve", name: "Iron Nerve", persona: "Holds steady under threat.", color: "#d05147", startingLevel: 4 },
  { id: "clout", name: "Dock Clout", persona: "Commands respect.", color: "#d9a952", startingLevel: 4 },
];

const TEST_CONFIG: ModelConfig = {
  ...DEFAULT_MODEL_CONFIG,
  textProvider: "mock",
  imageProvider: "mock",
  voiceProvider: "off",
  enableSkillChecks: true,
};

function createSimulatedSupabaseClient3A() {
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

    const run = async (): Promise<{
      data: unknown;
      error: { message: string; code?: string } | null;
    }> => {
      const map = getMap();
      if (action === "insert") {
        const items = Array.isArray(payload) ? payload : payload ? [payload] : [];
        for (const item of items) {
          map.set(String(item.id), clone(item));
        }
        return { data: clone(payload), error: null };
      }
      const matches = Array.from(map.values()).filter((r) =>
        filters.every((fn) => fn(r))
      );
      if (action === "update") {
        const updated: Array<Record<string, unknown>> = [];
        for (const row of matches) {
          const next = { ...row, ...clone(payload as Record<string, unknown>) };
          map.set(String(row.id), next);
          updated.push(clone(next));
        }
        return { data: updated, error: null };
      }
      if (action === "delete") {
        for (const row of matches) map.delete(String(row.id));
        return { data: null, error: null };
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
      delete: () => {
        action = "delete";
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
        return { data: rows[0] ?? null, error: res.error };
      },
      single: async () => {
        const res = await run();
        const rows = Array.isArray(res.data) ? res.data : [];
        return { data: rows[0] ?? null, error: res.error };
      },
      then: (
        onFulfilled?: (v: { data: unknown; error: { message: string; code?: string } | null }) => unknown,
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
          if (!story || !node) {
            return { data: { status: "not_found" }, error: null };
          }
          const visited = Array.isArray(story.visited_node_ids)
            ? ([...story.visited_node_ids] as string[])
            : [];
          const committed =
            typeof node.is_draft === "boolean"
              ? !node.is_draft
              : visited.includes(String(node.id));
          if (args.p_mode === "rewind") {
            if (!committed) {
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
            story.current_node_id = node.id;
            story.updated_at = new Date().toISOString();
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
          node.is_draft = false;
          node.committed_at = new Date().toISOString();
          story.current_node_id = node.id;
          if (!visited.includes(String(node.id))) visited.push(String(node.id));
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

function makeHarborStoryFromOpening(id: string, explicitEquipped: Partial<Record<"head" | "outerwear" | "outfit" | "accessory" | "leftHand" | "rightHand", string | null>>): Story {
  const now = new Date().toISOString();
  const opening = buildMockOpening(
    {
      title: "The Salt-Glass Signal",
      genre: "Coastal Literary Noir",
      premise: "A dead lighthouse begins broadcasting tomorrow night's casualty ledger.",
      artStyle: "Impasto oil painting",
      protagonistSeed: {
        name: "Rowan Mercer",
        archetype: "Coastal Auditor",
        startingEquipped: explicitEquipped,
        startingGear: Object.values(explicitEquipped).filter(
          (v): v is string => typeof v === "string" && v.trim().length > 0
        ),
      },
    },
    true
  );
  return {
    id,
    title: "The Salt-Glass Signal",
    genre: "Coastal Literary Noir",
    premise: "A dead lighthouse begins broadcasting tomorrow night's casualty ledger.",
    artStyle: "Impasto oil painting",
    createdAt: now,
    updatedAt: now,
    currentNodeId: opening.rootNode.id,
    rootNodeId: opening.rootNode.id,
    modelConfig: clone(TEST_CONFIG),
    voices: opening.voices,
    protagonist: opening.protagonist,
    characters: opening.characters,
    locations: opening.locations,
    nodes: { [opening.rootNode.id]: opening.rootNode },
    visitedNodeIds: [opening.rootNode.id],
    branchProvenanceVersion: 2,
    artCache: {},
  };
}

describe("Sprint 3A — One coat, one item (opening precedence & enrichment)", () => {
  it("reproduces & prevents Charcoal vs Storm-Waxed duplicate coat and enriches the selected coat", () => {
    const resolved = resolveOpeningLoadout({
      explicitEquipped: {
        outerwear: "Charcoal Waxed Trench Coat",
        outfit: "Salt-Knit Wool Sweater",
      },
      explicitStartingGear: [
        "Charcoal Waxed Trench Coat",
        "Salt-Knit Wool Sweater",
      ],
      generatedEquipped: [
        {
          slot: "outerwear",
          itemName: "Storm-Waxed Trench Coat",
          description: "Heavy rainproof oilskin stitched for midnight gale watches.",
          visualDetail: "charcoal rain-slick waxed trench coat with high upturned collar",
          statBonuses: { resolve: 1 },
          clueTags: ["dock-uniform"],
        },
        {
          slot: "outfit",
          itemName: "Salt-Knit Wool Sweater",
          description: "Coarse wool ribbed knit.",
          visualDetail: "slate olive fisherman sweater",
        },
      ],
      statePatch: {
        addInventory: ["Storm-Waxed Trench Coat", "Charcoal Waxed Trench Coat", "Tin Whistle"],
        itemDetails: [
          {
            name: "Tin Whistle",
            slot: "accessory",
            description: "Battered brass harbor whistle.",
            visualDetail: "tarnished tin whistle on frayed cord",
          },
        ],
      },
      voices: TEST_VOICES,
      defaultCatalog: DEFAULT_ITEM_CATALOG,
      inferMeta: inferItemMeta,
    });

    const coats = resolved.items.filter((i) => i.slot === "outerwear");
    assert.equal(coats.length, 1);
    assert.equal(coats[0].name, "Charcoal Waxed Trench Coat");
    assert.equal(
      coats[0].description,
      "Heavy rainproof oilskin stitched for midnight gale watches."
    );
    assert.equal(
      coats[0].visualDetail,
      "charcoal rain-slick waxed trench coat with high upturned collar"
    );
    assert.deepEqual(coats[0].statBonuses, { resolve: 1 });
    assert.deepEqual(coats[0].clueTags, ["dock-uniform"]);
    assert.equal(
      resolved.items.some((i) => i.name === "Storm-Waxed Trench Coat"),
      false
    );
    // Genuine extra loot item is preserved.
    assert.equal(resolved.items.filter((i) => i.name === "Tin Whistle").length, 1);
  });

  it("buildMockOpening honors Charcoal Waxed Trench Coat without adding Storm-Waxed Trench Coat", () => {
    const story = makeHarborStoryFromOpening("story-mock-coat", {
      head: null,
      outerwear: "Charcoal Waxed Trench Coat",
    });
    const root = story.nodes[story.rootNodeId];
    const loadout = resolveCharacterLoadout(story, root.stateSnapshot);
    const coats = loadout.items.filter((i) => i.slot === "outerwear");
    assert.equal(coats.length, 1);
    assert.equal(coats[0].name, "Charcoal Waxed Trench Coat");
    assert.equal(loadout.equipped.outerwear, "Charcoal Waxed Trench Coat");
    assert.equal(loadout.equipped.head, null);
    assert.equal(
      loadout.items.some((i) => i.name === "Storm-Waxed Trench Coat"),
      false
    );
    // Oilskin Harbor Cap from default catalog is NOT dumped into pack when head is explicitly null.
    assert.equal(
      loadout.items.some((i) => i.name === "Oilskin Harbor Cap"),
      false
    );
  });

  it("honors explicitly empty outerwear slot (null and '') and suppresses generated coats", () => {
    const serialized = buildExplicitEquippedPayload(
      {
        head: "",
        outerwear: "",
        outfit: "Salt-Knit Wool Sweater",
        accessory: "",
        leftHand: "",
        rightHand: "",
      },
      true
    );
    assert.equal(serialized.outerwear, null);
    assert.equal(serialized.head, null);
    assert.equal(serialized.outfit, "Salt-Knit Wool Sweater");

    const story = makeHarborStoryFromOpening("story-empty-coat", {
      outerwear: null,
    });
    const loadout = resolveCharacterLoadout(
      story,
      story.nodes[story.rootNodeId].stateSnapshot
    );
    assert.equal(loadout.equipped.outerwear, null);
    assert.equal(loadout.equippedItemIds.outerwear, null);
    assert.equal(
      loadout.items.some((i) => i.slot === "outerwear"),
      false
    );
    // Even with "" (empty string), generated outerwear is suppressed.
    const emptyStr = resolveOpeningLoadout({
      explicitEquipped: { outerwear: "" },
      generatedEquipped: [
        { slot: "outerwear", itemName: "Storm-Waxed Trench Coat" },
      ],
      statePatch: {
        addInventory: ["Storm-Waxed Trench Coat"],
        equipChanges: { outerwear: "Storm-Waxed Trench Coat" },
      },
      voices: TEST_VOICES,
      defaultCatalog: DEFAULT_ITEM_CATALOG,
      inferMeta: inferItemMeta,
    });
    assert.equal(emptyStr.equipped.outerwear, null);
    assert.equal(emptyStr.items.length, 0);
  });

  it("does not let generated detail for an unrelated outerwear loot item overwrite player's coat", () => {
    const resolved = resolveOpeningLoadout({
      explicitEquipped: { outerwear: "Charcoal Waxed Trench Coat" },
      statePatch: {
        addInventory: ["Borrowed Oilskin Coat"],
        itemDetails: [
          {
            name: "Borrowed Oilskin Coat",
            slot: "outerwear",
            description: "Someone else's dry yellow coat.",
            visualDetail: "bright yellow borrowed oilskin coat",
            statBonuses: { resolve: 1 },
          },
        ],
      },
      voices: TEST_VOICES,
      defaultCatalog: DEFAULT_ITEM_CATALOG,
      inferMeta: inferItemMeta,
    });
    assert.equal(resolved.items.length, 2);
    const worn = resolved.items.find((i) => i.name === "Charcoal Waxed Trench Coat");
    const extra = resolved.items.find((i) => i.name === "Borrowed Oilskin Coat");
    assert.ok(worn && extra);
    assert.equal(extra.visualDetail, "bright yellow borrowed oilskin coat");
    assert.notEqual(worn.visualDetail, "bright yellow borrowed oilskin coat");
  });

  it("QA-3A: verbatim catalog item keeps its own description & bonus instead of borrowing a mismatched generated coat", () => {
    const story = makeHarborStoryFromOpening("story-catalog-coat", {
      outerwear: "Obsidian Envoy Longcoat",
    });
    const root = story.nodes[story.rootNodeId];
    const loadout = resolveCharacterLoadout(story, root.stateSnapshot);
    const coats = loadout.items.filter((i) => i.slot === "outerwear");
    assert.equal(coats.length, 1);
    assert.equal(coats[0].name, "Obsidian Envoy Longcoat");
    assert.equal(
      coats[0].description,
      DEFAULT_ITEM_CATALOG["Obsidian Envoy Longcoat"].description
    );
    assert.equal(
      coats[0].visualDetail,
      DEFAULT_ITEM_CATALOG["Obsidian Envoy Longcoat"].visualDetail
    );
    assert.deepEqual(
      coats[0].statBonuses,
      { [story.voices![3].id]: 1 }
    );
  });
});

describe("Sprint 3A — Stable item identity, duplicate display names, portraits & legacy saves", () => {
  it("tracks portrait signatures strictly on visible loadout changes (not pack-only loot or stat changes)", () => {
    const story = makeHarborStoryFromOpening("story-sig", {
      outerwear: "Charcoal Waxed Trench Coat",
    });
    const prot = resolveProtagonist(story);
    const root = story.nodes[story.rootNodeId];
    const baseLoadout = resolveCharacterLoadout(story, root.stateSnapshot);
    const baseSig = computeLoadoutSignature(
      prot,
      baseLoadout.equipped,
      baseLoadout.conditionNote,
      baseLoadout.equippedItems
    );

    // Adding an item to Pack (unequipped) keeps signature identical.
    const withPackLoot = applyStatePatch(
      root.stateSnapshot,
      { addInventory: ["Dry Wool Socks"] },
      "Found socks.",
      2,
      undefined,
      story.voices
    );
    const packLoadout = resolveCharacterLoadout(story, withPackLoot);
    assert.equal(
      computeLoadoutSignature(
        prot,
        packLoadout.equipped,
        packLoadout.conditionNote,
        packLoadout.equippedItems
      ),
      baseSig
    );

    // Changing statBonuses/clueTags without changing visualDetail keeps signature identical.
    const mutatedMeta = clone(withPackLoot);
    const wornCoat = mutatedMeta.items!.find((i) => i.id === mutatedMeta.equippedItemIds!.outerwear);
    assert.ok(wornCoat);
    wornCoat.statBonuses = { clout: 1 };
    wornCoat.clueTags = ["disguise"];
    const metaLoadout = resolveCharacterLoadout(story, mutatedMeta);
    assert.equal(
      computeLoadoutSignature(
        prot,
        metaLoadout.equipped,
        metaLoadout.conditionNote,
        metaLoadout.equippedItems
      ),
      baseSig
    );

    // Acquiring a second coat with IDENTICAL display name and different visualDetail changes signature when worn!
    const withDupCoat = applyStatePatch(
      withPackLoot,
      {
        addInventory: ["Charcoal Waxed Trench Coat"],
        itemDetails: [
          {
            name: "Charcoal Waxed Trench Coat",
            slot: "outerwear",
            description: "Crisp formal officer coat with brass braid.",
            visualDetail: "crisp charcoal officer trench coat with tarnished gold epaulets",
            statBonuses: { clout: 1 },
          },
        ],
      },
      "Acquired second coat.",
      3,
      undefined,
      story.voices
    );
    const dupLoadout = resolveCharacterLoadout(story, withDupCoat);
    const bothCoats = dupLoadout.items.filter(
      (i) => i.name === "Charcoal Waxed Trench Coat"
    );
    assert.equal(bothCoats.length, 2);
    assert.notEqual(bothCoats[0].id, bothCoats[1].id);
    const secondCoat = bothCoats[1];

    const wearingSecond = clone(withDupCoat);
    wearingSecond.equippedItemIds = {
      ...wearingSecond.equippedItemIds,
      outerwear: secondCoat.id,
    };
    const secondLoadout = resolveCharacterLoadout(story, wearingSecond);
    const secondSig = computeLoadoutSignature(
      prot,
      secondLoadout.equipped,
      secondLoadout.conditionNote,
      secondLoadout.equippedItems
    );
    assert.notEqual(secondSig, baseSig);

    const promptSecond = buildProtagonistBodyPrompt(
      story.artStyle,
      prot,
      secondLoadout.equipped,
      secondLoadout.itemCatalog,
      secondLoadout.conditionNote,
      secondLoadout.equippedItems
    );
    assert.ok(promptSecond.includes("tarnished gold epaulets"));

    // Bonuses track the equipped coat's own ID (not display name!).
    const baseBonuses = getGearStatBonuses(
      baseLoadout.equipped,
      baseLoadout.itemCatalog,
      story.voices,
      baseLoadout.equippedItems
    );
    const secondBonuses = getGearStatBonuses(
      secondLoadout.equipped,
      secondLoadout.itemCatalog,
      story.voices,
      secondLoadout.equippedItems
    );
    assert.notDeepEqual(secondBonuses, baseBonuses);
    assert.equal(secondBonuses.clout ?? secondBonuses[story.voices![3].id] ?? 0, 1);
  });

  it("preserves legacy pre-3A duplicate coats with zero fuzzy deletion", () => {
    const legacyState: GameState = {
      turn: 3,
      stats: { insight: 5, psyche: 5, resolve: 4, clout: 4 },
      inventory: [
        "Charcoal Waxed Trench Coat",
        "Storm-Waxed Trench Coat",
        "Storm-Waxed Trench Coat",
      ],
      flags: {},
      relationships: {},
      arcNotes: [],
      equipped: { outerwear: "Storm-Waxed Trench Coat" },
    };
    const story = makeHarborStoryFromOpening("story-legacy-3a", {});
    const resolved = resolveCharacterLoadout(story, legacyState);
    assert.equal(resolved.items.length, 3);
    assert.equal(resolved.allOwnedItems.length, 3);
    assert.equal(resolved.equipped.outerwear, "Storm-Waxed Trench Coat");
    assert.equal(new Set(resolved.items.map((i) => i.id)).size, 3);
  });
});

for (const [label, createStore] of [
  [
    "LocalFileStoryStore (real)",
    async (tmpDir: string): Promise<StoryStore> => new LocalFileStoryStore(tmpDir),
  ],
  [
    "SupabaseStoryStore (simulated)",
    async (): Promise<StoryStore> =>
      new SupabaseStoryStore("https://sim.invalid", "sim-key", createSimulatedSupabaseClient3A()),
  ],
] as const) {
  describe(`Sprint 3A lifecycle — ${label}`, () => {
    let tmpDir = "";
    let store: StoryStore;

    before(async () => {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "loom-3a-"));
      store = await createStore(tmpDir);
    });

    after(async () => {
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    it("start -> stow -> equip -> save -> reload -> loot identical-name coat -> remove 1 copy -> rewind", async () => {
      const story = makeHarborStoryFromOpening("story-life-3a", {
        outerwear: "Charcoal Waxed Trench Coat",
      });
      await store.createStory(story, "user-1");

      const rootId = story.rootNodeId;
      const rootLoadout = resolveCharacterLoadout(
        story,
        story.nodes[rootId].stateSnapshot
      );
      const originalCoat = rootLoadout.items.find(
        (i) => i.name === "Charcoal Waxed Trench Coat"
      );
      assert.ok(originalCoat);

      // Stow coat -> stays owned in Pack.
      const stowedState = clone(story.nodes[rootId].stateSnapshot);
      const stowedEquippedIds = { ...rootLoadout.equippedItemIds, outerwear: null };
      const stowedEquippedNames = { ...rootLoadout.equipped, outerwear: null };
      await store.updateCharacterState(
        story.id,
        {
          nodeId: rootId,
          items: rootLoadout.items,
          equippedItemIds: stowedEquippedIds,
          equipped: stowedEquippedNames,
        },
        "user-1"
      );

      let reloaded = await store.getStory(story.id, "user-1");
      assert.ok(reloaded);
      let afterStow = resolveCharacterLoadout(
        reloaded,
        reloaded.nodes[rootId].stateSnapshot
      );
      assert.equal(afterStow.equipped.outerwear, null);
      assert.equal(
        afterStow.items.filter((i) => i.id === originalCoat.id).length,
        1
      );

      // Re-equip original coat by ID -> persists across reload.
      await store.updateCharacterState(
        story.id,
        {
          nodeId: rootId,
          items: afterStow.items,
          equippedItemIds: { ...afterStow.equippedItemIds, outerwear: originalCoat.id },
          equipped: { ...afterStow.equipped, outerwear: originalCoat.name },
        },
        "user-1"
      );
      reloaded = await store.getStory(story.id, "user-1");
      assert.ok(reloaded);
      assert.equal(
        resolveCharacterLoadout(reloaded, reloaded.nodes[rootId].stateSnapshot)
          .equippedItemIds.outerwear,
        originalCoat.id
      );

      // Turn 2: legitimately acquire a second "Charcoal Waxed Trench Coat" with different visualDetail & equip it.
      const t2State = applyStatePatch(
        reloaded.nodes[rootId].stateSnapshot,
        {
          addInventory: ["Charcoal Waxed Trench Coat"],
          itemDetails: [
            {
              name: "Charcoal Waxed Trench Coat",
              slot: "outerwear",
              description: "Spare rain coat from the harbor locker.",
              visualDetail: "patched charcoal coat with brass anchor pin",
              statBonuses: { clout: 1 },
            },
          ],
          equipChanges: { outerwear: "Charcoal Waxed Trench Coat" },
        },
        "Found spare coat.",
        2,
        undefined,
        reloaded.voices
      );
      const t2Node: StoryNode = {
        ...clone(reloaded.nodes[rootId]),
        id: "node-t2-coats",
        parentNodeId: rootId,
        fromChoiceId: "take-coat",
        fromChoiceLabel: "Take the spare coat",
        depth: 1,
        stateSnapshot: t2State,
        isDraft: true,
        committedAt: null,
      };
      await store.saveDraftNode(story.id, t2Node, undefined, "user-1");
      const committed = await store.commitNode(
        story.id,
        { nodeId: t2Node.id, mode: "advance", expectedParentNodeId: rootId },
        "user-1"
      );
      assert.equal(committed.status, "committed");

      reloaded = await store.getStory(story.id, "user-1");
      assert.ok(reloaded);
      const t2Loadout = resolveCharacterLoadout(
        reloaded,
        reloaded.nodes[t2Node.id].stateSnapshot
      );
      const t2Coats = t2Loadout.items.filter(
        (i) => i.name === "Charcoal Waxed Trench Coat"
      );
      assert.equal(t2Coats.length, 2, "old coat must stay available in Pack");
      assert.equal(t2Loadout.equippedItemIds.outerwear, t2Coats[1].id);
      assert.equal(
        reloaded.nodes[t2Node.id].stateSnapshot.inventory.filter(
          (n) => n === "Charcoal Waxed Trench Coat"
        ).length,
        2
      );

      // Persist an explicit updateCharacterState call with both duplicate-named coats:
      // neither copy may be collapsed by Set deduplication.
      await store.updateCharacterState(
        story.id,
        {
          nodeId: t2Node.id,
          items: t2Loadout.items,
          equippedItemIds: t2Loadout.equippedItemIds,
          equipped: t2Loadout.equipped,
        },
        "user-1"
      );
      reloaded = await store.getStory(story.id, "user-1");
      assert.ok(reloaded);
      assert.equal(
        reloaded.nodes[t2Node.id].stateSnapshot.inventory.filter(
          (n) => n === "Charcoal Waxed Trench Coat"
        ).length,
        2
      );

      // Removing 1 copy by name removes the unequipped copy first, keeping the worn copy.
      const t3State = applyStatePatch(
        reloaded.nodes[t2Node.id].stateSnapshot,
        { removeInventory: ["Charcoal Waxed Trench Coat"] },
        "Lent the spare coat.",
        3,
        undefined,
        reloaded.voices
      );
      const t3Loadout = resolveCharacterLoadout(reloaded, t3State);
      assert.equal(
        t3Loadout.items.filter((i) => i.name === "Charcoal Waxed Trench Coat")
          .length,
        1
      );
      assert.equal(t3Loadout.equippedItemIds.outerwear, t2Coats[1].id);

      // Rewind to root restores exact Turn 1 inventory count (1 coat, original ID).
      const rewound = await store.commitNode(
        story.id,
        { nodeId: rootId, mode: "rewind" },
        "user-1"
      );
      assert.equal(rewound.status, "committed");
      reloaded = await store.getStory(story.id, "user-1");
      assert.ok(reloaded);
      const rwLoadout = resolveCharacterLoadout(
        reloaded,
        reloaded.nodes[rootId].stateSnapshot
      );
      assert.equal(
        rwLoadout.items.filter((i) => i.name === "Charcoal Waxed Trench Coat")
          .length,
        1
      );
      assert.equal(rwLoadout.equippedItemIds.outerwear, originalCoat.id);
    });
  });
}

describe("Sprint 3A — Real PATCH /api/stories/[id]/character route handler", () => {
  let tmpDir = "";
  let prevBackend: string | undefined;
  let prevDataDir: string | undefined;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "loom-3a-route-"));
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

  it("equips a specific duplicate-named item by ID and rejects unknown IDs with 400", async () => {
    const { getStoryStore } = await import("@/lib/storage");
    const { PATCH } = await import("@/app/api/stories/[id]/character/route");
    const store = getStoryStore();

    const base = makeHarborStoryFromOpening("story-route-3a", {
      outerwear: "Charcoal Waxed Trench Coat",
    });
    const rootId = base.rootNodeId;
    base.nodes[rootId].stateSnapshot = applyStatePatch(
      base.nodes[rootId].stateSnapshot,
      {
        addInventory: ["Charcoal Waxed Trench Coat"],
        itemDetails: [
          {
            name: "Charcoal Waxed Trench Coat",
            slot: "outerwear",
            description: "Second identical-name coat.",
            visualDetail: "trimmed with red silk lining",
            statBonuses: { psyche: 1 },
          },
        ],
      },
      "Second coat.",
      1,
      undefined,
      base.voices
    );
    await store.createStory(base, "local-default");
    const coats = base.nodes[rootId].stateSnapshot.items!.filter(
      (i) => i.name === "Charcoal Waxed Trench Coat"
    );
    assert.equal(coats.length, 2);

    const badRes = await PATCH(
      new Request("http://127.0.0.1/api/stories/story-route-3a/character", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nodeId: rootId,
          equippedItemIds: { outerwear: "item-does-not-exist" },
        }),
      }),
      { params: Promise.resolve({ id: "story-route-3a" }) }
    );
    assert.equal(badRes.status, 400);

    const okRes = await PATCH(
      new Request("http://127.0.0.1/api/stories/story-route-3a/character", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nodeId: rootId,
          equippedItemIds: { outerwear: coats[1].id },
        }),
      }),
      { params: Promise.resolve({ id: "story-route-3a" }) }
    );
    assert.equal(okRes.status, 200);
    const body = (await okRes.json()) as { stateSnapshot: GameState };
    assert.equal(body.stateSnapshot.equippedItemIds?.outerwear, coats[1].id);
    assert.equal(
      body.stateSnapshot.items?.filter((i) => i.name === "Charcoal Waxed Trench Coat")
        .length,
      2
    );
    assert.equal(
      body.stateSnapshot.inventory.filter((n) => n === "Charcoal Waxed Trench Coat")
        .length,
      2
    );
  });
});
