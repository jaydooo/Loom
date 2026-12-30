import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import {
  EQUIPMENT_SLOTS,
  resolveCharacterLoadout,
  resolveProtagonist,
} from "@/lib/game/protagonist";
import { UpdateCharacterSchema } from "@/lib/game/schema";
import { normalizeStoryVoices } from "@/lib/game/voices";
import { isNodeCommitted } from "@/lib/game/world-lineage";
import type { EquippedLoadout } from "@/lib/game/types";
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

  let nextEquipped: EquippedLoadout | undefined;
  let preservedItems: string[] | undefined;
  if (equippedPatch) {
    const resolved = resolveCharacterLoadout(story, targetNode.stateSnapshot);
    nextEquipped = { ...resolved.equipped };

    // Keep every previously owned/equipped item inside inventory so unequipped gear stays in Pack.
    const ownedSet = new Set<string>(resolved.allOwnedItems);

    for (const slotMeta of EQUIPMENT_SLOTS) {
      const incoming = equippedPatch[slotMeta.slot];
      if (incoming === undefined) continue;
      if (incoming === null || incoming.trim() === "") {
        nextEquipped[slotMeta.slot] = null;
      } else {
        const cleanItem = incoming.trim();
        for (const other of EQUIPMENT_SLOTS) {
          if (other.slot !== slotMeta.slot && nextEquipped[other.slot] === cleanItem) {
            nextEquipped[other.slot] = null;
          }
        }
        nextEquipped[slotMeta.slot] = cleanItem;
        ownedSet.add(cleanItem);
      }
    }
    preservedItems = Array.from(ownedSet);
  }

  const normalizedVoices = voicesPatch
    ? normalizeStoryVoices(voicesPatch, story.title)
    : undefined;

  const updated = await store.updateCharacterState(
    story.id,
    {
      protagonist: nextProtagonist,
      nodeId: targetNodeId,
      equipped: nextEquipped,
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
