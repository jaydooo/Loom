import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import {
  isSlotCompatible,
  itemToMeta,
  normalizeItemNameKey,
} from "@/lib/game/inventory";
import {
  EQUIPMENT_SLOTS,
  resolveCharacterLoadout,
  resolveProtagonist,
} from "@/lib/game/protagonist";
import { UpdateCharacterSchema } from "@/lib/game/schema";
import { normalizeStoryVoices } from "@/lib/game/voices";
import { isNodeCommitted } from "@/lib/game/world-lineage";
import type {
  EquippedLoadout,
  EquippableItemMeta,
  OwnedItem,
} from "@/lib/game/types";
import { getStoryStore } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await getAuthContext();
  if (!auth.authenticated || !auth.user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = UpdateCharacterSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid character update.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const store = getStoryStore();
  const story = await store.getStory(id, auth.user.id);
  if (!story) {
    return NextResponse.json({ error: "Story not found." }, { status: 404 });
  }

  const {
    nodeId,
    protagonist: protagonistPatch,
    equipped: equippedPatch,
    equippedItemIds: equippedItemIdsPatch,
    voices: voicesPatch,
    characterVoicePatch,
  } = parsed.data;
  const targetNodeId = nodeId ?? story.currentNodeId;
  const targetNode = story.nodes[targetNodeId];
  if (!targetNode) {
    return NextResponse.json({ error: "Node not found." }, { status: 404 });
  }
  if (!isNodeCommitted(story, targetNode)) {
    return NextResponse.json(
      { error: "Cannot edit character state on an uncommitted branch." },
      { status: 409 }
    );
  }

  const currentProtagonist = resolveProtagonist(story);
  const nextProtagonist = protagonistPatch
    ? {
        ...currentProtagonist,
        name: protagonistPatch.name.trim(),
        archetype: protagonistPatch.archetype.trim(),
        appearance: protagonistPatch.appearance.trim(),
        visualPrompt:
          protagonistPatch.visualPrompt?.trim() ||
          protagonistPatch.appearance.trim(),
      }
    : undefined;

  let nextItems: OwnedItem[] | undefined;
  let nextEquippedItemIds: EquippedLoadout | undefined;
  let nextEquipped: EquippedLoadout | undefined;
  let nextItemCatalog: Record<string, EquippableItemMeta> | undefined;
  let preservedItems: string[] | undefined;

  if (equippedItemIdsPatch || equippedPatch) {
    const resolved = resolveCharacterLoadout(story, targetNode.stateSnapshot);
    nextItems = resolved.items.map((item) => ({
      ...item,
      ...(item.statBonuses ? { statBonuses: { ...item.statBonuses } } : {}),
      ...(item.clueTags ? { clueTags: [...item.clueTags] } : {}),
    }));
    const itemsById = new Map(nextItems.map((item) => [item.id, item]));
    nextEquippedItemIds = { ...resolved.equippedItemIds };

    if (equippedItemIdsPatch) {
      for (const slotMeta of EQUIPMENT_SLOTS) {
        const incomingId = equippedItemIdsPatch[slotMeta.slot];
        if (incomingId === undefined) continue;
        if (incomingId === null || incomingId.trim() === "") {
          nextEquippedItemIds[slotMeta.slot] = null;
          continue;
        }
        const cleanId = incomingId.trim();
        const target = itemsById.get(cleanId);
        if (!target) {
          return NextResponse.json(
            { error: `Item "${cleanId}" was not found in your pack.` },
            { status: 400 }
          );
        }
        for (const other of EQUIPMENT_SLOTS) {
          if (
            other.slot !== slotMeta.slot &&
            nextEquippedItemIds[other.slot] === target.id
          ) {
            nextEquippedItemIds[other.slot] = null;
          }
        }
        nextEquippedItemIds[slotMeta.slot] = target.id;
      }
    } else if (equippedPatch) {
      // Legacy name-based update: map onto existing owned items without collapsing duplicates.
      const existingIds = new Set(nextItems.map((item) => item.id));
      for (const slotMeta of EQUIPMENT_SLOTS) {
        const incoming = equippedPatch[slotMeta.slot];
        if (incoming === undefined) continue;
        if (incoming === null || incoming.trim() === "") {
          nextEquippedItemIds[slotMeta.slot] = null;
          continue;
        }
        const cleanItem = incoming.trim();
        const nameKey = normalizeItemNameKey(cleanItem);
        const alreadyInSlotId = nextEquippedItemIds[slotMeta.slot];
        const alreadyInSlot = alreadyInSlotId ? itemsById.get(alreadyInSlotId) : undefined;
        let target =
          alreadyInSlot && normalizeItemNameKey(alreadyInSlot.name) === nameKey
            ? alreadyInSlot
            : (nextItems.find(
                (i) =>
                  normalizeItemNameKey(i.name) === nameKey &&
                  isSlotCompatible(i.slot, slotMeta.slot)
              ) ??
              nextItems.find((i) => normalizeItemNameKey(i.name) === nameKey));

        if (!target) {
          const meta = resolved.itemCatalog[cleanItem] ?? {
            name: cleanItem,
            slot: slotMeta.slot,
            description: `Carried field gear from the current chronicle (${cleanItem.toLowerCase()}).`,
            visualDetail: cleanItem.toLowerCase(),
          };
          let newId = `item-sheet-${slotMeta.slot}-${nextItems.length}`;
          let suffix = 2;
          while (existingIds.has(newId)) {
            newId = `item-sheet-${slotMeta.slot}-${nextItems.length}-${suffix}`;
            suffix += 1;
          }
          existingIds.add(newId);
          target = {
            id: newId,
            name: cleanItem,
            slot: isSlotCompatible(meta.slot, slotMeta.slot)
              ? meta.slot
              : slotMeta.slot,
            description: meta.description,
            visualDetail: meta.visualDetail,
            ...(meta.statBonuses ? { statBonuses: { ...meta.statBonuses } } : {}),
            ...(meta.clueTags ? { clueTags: [...meta.clueTags] } : {}),
            source: "sheet",
          };
          nextItems.push(target);
          itemsById.set(target.id, target);
        }

        for (const other of EQUIPMENT_SLOTS) {
          if (
            other.slot !== slotMeta.slot &&
            nextEquippedItemIds[other.slot] === target.id
          ) {
            nextEquippedItemIds[other.slot] = null;
          }
        }
        nextEquippedItemIds[slotMeta.slot] = target.id;
      }
    }

    nextEquipped = {};
    nextItemCatalog = {};
    for (const item of nextItems) {
      nextItemCatalog[item.name] = itemToMeta(item);
    }
    for (const slotMeta of EQUIPMENT_SLOTS) {
      const idInSlot = nextEquippedItemIds[slotMeta.slot] ?? null;
      const eqItem = idInSlot ? itemsById.get(idInSlot) : undefined;
      nextEquipped[slotMeta.slot] = eqItem ? eqItem.name : null;
      if (eqItem) {
        nextItemCatalog[eqItem.name] = itemToMeta(eqItem);
      }
    }
    preservedItems = nextItems.map((item) => item.name);
  }

  const normalizedVoices = voicesPatch
    ? normalizeStoryVoices(voicesPatch, story.title)
    : undefined;

  const updated = await store.updateCharacterState(
    story.id,
    {
      protagonist: nextProtagonist,
      nodeId: targetNodeId,
      items: nextItems,
      equippedItemIds: nextEquippedItemIds,
      equipped: nextEquipped,
      itemCatalog: nextItemCatalog,
      addInventory: preservedItems,
      voices:
        normalizedVoices && normalizedVoices.length > 0
          ? normalizedVoices
          : undefined,
      characterVoicePatch,
    },
    auth.user.id
  );

  if (!updated) {
    return NextResponse.json({ error: "Story not found." }, { status: 404 });
  }

  return NextResponse.json({
    protagonist: updated.protagonist ?? currentProtagonist,
    stateSnapshot: updated.stateSnapshot ?? targetNode.stateSnapshot,
    voices: updated.voices ?? story.voices,
    ...(updated.characters ? { characters: updated.characters } : {}),
    updatedAt: updated.updatedAt,
  });
}
