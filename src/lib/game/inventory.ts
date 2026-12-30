import { inferVoiceForTone } from "./voices";
import type {
  EquipmentSlot,
  EquippedLoadout,
  EquippableItemMeta,
  GameState,
  OwnedItem,
  StatePatch,
  StoryVoice,
} from "./types";

export const EQUIPMENT_SLOT_KEYS: EquipmentSlot[] = [
  "head",
  "outerwear",
  "outfit",
  "accessory",
  "leftHand",
  "rightHand",
];

function fnv1a32Hex(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function slugifyItemToken(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  return cleaned || "item";
}

export function normalizeClueTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function normalizeClueTags(tags?: string[]): string[] {
  if (!tags || tags.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const clean = normalizeClueTag(raw);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function normalizeItemNameKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

export function isSlotCompatible(
  itemSlot: EquipmentSlot,
  targetSlot: EquipmentSlot
): boolean {
  if (targetSlot === "leftHand" || targetSlot === "rightHand") {
    return itemSlot === "leftHand" || itemSlot === "rightHand";
  }
  return itemSlot === targetSlot;
}

export function makeOwnedItemId(
  name: string,
  slot: EquipmentSlot,
  seedHint: string,
  existingIds: Set<string>
): string {
  const slug = slugifyItemToken(name);
  const shortHash = fnv1a32Hex(`${slug}|${slot}|${seedHint}`);
  const base = `item-${slug}-${shortHash}`;
  let candidate = base;
  let suffix = 2;
  while (existingIds.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  existingIds.add(candidate);
  return candidate;
}

export function inferFallbackSlot(name: string): EquipmentSlot {
  const lower = name.trim().toLowerCase();
  if (/(coat|jacket|cloak|parka|greatcoat|trench|mantle|cape)/.test(lower)) {
    return "outerwear";
  }
  if (/(hat|cap|hood|helm|helmet|beret|glasses|spectacles|goggles|mask)/.test(lower)) {
    return "head";
  }
  if (/(suit|shirt|sweater|tunic|uniform|dress|vest|trousers|boots|robe|armor)/.test(lower)) {
    return "outfit";
  }
  if (/(scarf|ring|pin|badge|locket|watch|amulet|medallion|token|necklace|tie|brooch|gloves|belt)/.test(lower)) {
    return "accessory";
  }
  return "rightHand";
}

export function inferFallbackItemMeta(name: string): EquippableItemMeta {
  const clean = name.trim();
  return {
    name: clean,
    slot: inferFallbackSlot(clean),
    description: `Carried field gear from the current chronicle (${clean.toLowerCase()}).`,
    visualDetail: clean.toLowerCase(),
  };
}

export function itemToMeta(item: OwnedItem): EquippableItemMeta {
  return {
    name: item.name,
    slot: item.slot,
    description: item.description,
    visualDetail: item.visualDetail,
    ...(item.statBonuses && Object.keys(item.statBonuses).length > 0
      ? { statBonuses: { ...item.statBonuses } }
      : {}),
    ...(item.clueTags && item.clueTags.length > 0
      ? { clueTags: normalizeClueTags(item.clueTags) }
      : {}),
  };
}

export function cloneOwnedItem(item: OwnedItem): OwnedItem {
  return {
    ...item,
    ...(item.statBonuses ? { statBonuses: { ...item.statBonuses } } : {}),
    ...(item.clueTags ? { clueTags: normalizeClueTags(item.clueTags) } : {}),
  };
}

/**
 * Serializes the 6 wardrobe slots from Atelier / New Story.
 * When `includeEmpty` is `true`, explicitly cleared slots are emitted as `null`
 * so opening generation honors intentional bare slots instead of inventing gear.
 */
export function buildExplicitEquippedPayload(
  eq: Record<EquipmentSlot, string>,
  includeEmpty: boolean
): Partial<EquippedLoadout> {
  const out: Partial<EquippedLoadout> = {};
  for (const slot of EQUIPMENT_SLOT_KEYS) {
    const val = eq[slot]?.trim() ?? "";
    if (val) {
      out[slot] = val;
    } else if (includeEmpty) {
      out[slot] = null;
    }
  }
  return out;
}

export interface LegacyInventoryDefaults {
  equipped?: EquippedLoadout;
  itemCatalog?: Record<string, EquippableItemMeta>;
  defaultCatalog?: Record<string, EquippableItemMeta>;
  inferMeta?: (name: string) => EquippableItemMeta;
}

export interface ResolvedInventoryState {
  items: OwnedItem[];
  itemsById: Record<string, OwnedItem>;
  equippedItemIds: EquippedLoadout;
  equippedItems: Partial<Record<EquipmentSlot, OwnedItem>>;
  equipped: EquippedLoadout;
  itemCatalog: Record<string, EquippableItemMeta>;
}

function emptySlotRecord(): EquippedLoadout {
  return {
    head: null,
    outerwear: null,
    outfit: null,
    accessory: null,
    leftHand: null,
    rightHand: null,
  };
}

function buildMirrors(
  items: OwnedItem[],
  equippedItemIds: EquippedLoadout,
  baseCatalog: Record<string, EquippableItemMeta>
): ResolvedInventoryState {
  const itemsById: Record<string, OwnedItem> = {};
  for (const item of items) {
    itemsById[item.id] = item;
  }

  const normalizedIds = emptySlotRecord();
  const equippedItems: Partial<Record<EquipmentSlot, OwnedItem>> = {};
  const equipped = emptySlotRecord();
  const seenItemIds = new Set<string>();

  for (const slot of EQUIPMENT_SLOT_KEYS) {
    const rawId = equippedItemIds[slot];
    if (!rawId) continue;
    const item = itemsById[rawId];
    if (!item || seenItemIds.has(item.id)) continue;
    seenItemIds.add(item.id);
    normalizedIds[slot] = item.id;
    equippedItems[slot] = item;
    equipped[slot] = item.name;
  }

  const itemCatalog: Record<string, EquippableItemMeta> = { ...baseCatalog };
  // First seed from all items; equipped items win display-name lookup if duplicates differ.
  for (const item of items) {
    itemCatalog[item.name] = itemToMeta(item);
  }
  for (const slot of EQUIPMENT_SLOT_KEYS) {
    const eqItem = equippedItems[slot];
    if (eqItem) {
      itemCatalog[eqItem.name] = itemToMeta(eqItem);
    }
  }

  return {
    items,
    itemsById,
    equippedItemIds: normalizedIds,
    equippedItems,
    equipped,
    itemCatalog,
  };
}

function lookupCatalogMeta(
  name: string,
  stateCatalog: Record<string, EquippableItemMeta>,
  defaults?: LegacyInventoryDefaults
): EquippableItemMeta {
  const clean = name.trim();
  return (
    stateCatalog[clean] ??
    defaults?.itemCatalog?.[clean] ??
    defaults?.defaultCatalog?.[clean] ??
    (defaults?.inferMeta ? defaults.inferMeta(clean) : inferFallbackItemMeta(clean))
  );
}

/**
 * Resolves authoritative `OwnedItem[]` and `equippedItemIds` from any `GameState`:
 * - Sprint 3A+ saves (`Array.isArray(state.items)`): preserves exact IDs and duplicates.
 * - Legacy pre-3A saves: preserves EVERY entry in `state.inventory` (zero fuzzy deletion)
 *   plus any equipped item missing from `inventory`, assigning deterministic legacy IDs.
 */
export function synthesizeLegacyInventory(
  state: GameState,
  defaults?: LegacyInventoryDefaults
): ResolvedInventoryState {
  const stateCatalog: Record<string, EquippableItemMeta> = {
    ...(defaults?.defaultCatalog ?? {}),
    ...(defaults?.itemCatalog ?? {}),
    ...(state.itemCatalog ?? {}),
  };

  if (Array.isArray(state.items)) {
    const items = state.items.map(cloneOwnedItem);
    const itemsById = new Map(items.map((item) => [item.id, item]));
    const equippedItemIds = emptySlotRecord();
    const usedIds = new Set<string>();

    if (state.equippedItemIds) {
      for (const slot of EQUIPMENT_SLOT_KEYS) {
        const rawId = state.equippedItemIds[slot];
        if (!rawId || !itemsById.has(rawId) || usedIds.has(rawId)) {
          equippedItemIds[slot] = null;
          continue;
        }
        equippedItemIds[slot] = rawId;
        usedIds.add(rawId);
      }
    } else if (state.equipped) {
      // Half-migrated save: map legacy display-name slots onto existing `items`.
      for (const slot of EQUIPMENT_SLOT_KEYS) {
        const rawName = state.equipped[slot]?.trim();
        if (!rawName) continue;
        const nameKey = normalizeItemNameKey(rawName);
        const match =
          items.find(
            (i) =>
              !usedIds.has(i.id) &&
              normalizeItemNameKey(i.name) === nameKey &&
              isSlotCompatible(i.slot, slot)
          ) ??
          items.find(
            (i) => !usedIds.has(i.id) && normalizeItemNameKey(i.name) === nameKey
          );
        if (match) {
          equippedItemIds[slot] = match.id;
          usedIds.add(match.id);
        }
      }
    }

    return buildMirrors(items, equippedItemIds, stateCatalog);
  }

  // Legacy pre-3A save: keep EVERY item verbatim — never fuzzy-dedupe or delete old coats.
  const items: OwnedItem[] = [];
  const usedLegacyIds = new Set<string>();
  for (let idx = 0; idx < state.inventory.length; idx += 1) {
    const rawName = state.inventory[idx];
    const clean = rawName?.trim();
    if (!clean) continue;
    const meta = lookupCatalogMeta(clean, stateCatalog, defaults);
    const slug = slugifyItemToken(clean);
    let id = `legacy-${slug}-${idx}`;
    let suffix = 2;
    while (usedLegacyIds.has(id)) {
      id = `legacy-${slug}-${idx}-${suffix}`;
      suffix += 1;
    }
    usedLegacyIds.add(id);
    items.push({
      id,
      name: clean,
      slot: meta.slot,
      description: meta.description,
      visualDetail: meta.visualDetail,
      ...(meta.statBonuses && Object.keys(meta.statBonuses).length > 0
        ? { statBonuses: { ...meta.statBonuses } }
        : {}),
      ...(meta.clueTags && meta.clueTags.length > 0
        ? { clueTags: normalizeClueTags(meta.clueTags) }
        : {}),
      source: "legacy",
    });
  }

  // Choose target slot names: explicit `state.equipped` wins over preset defaults.
  let targetEquipped: EquippedLoadout;
  if (state.equipped) {
    targetEquipped = {
      head: state.equipped.head ?? null,
      outerwear: state.equipped.outerwear ?? null,
      outfit: state.equipped.outfit ?? null,
      accessory: state.equipped.accessory ?? null,
      leftHand: state.equipped.leftHand ?? null,
      rightHand: state.equipped.rightHand ?? null,
    };
  } else {
    const presetEq = defaults?.equipped ?? {};
    const holdables = items.filter(
      (item) => item.slot === "rightHand" || item.slot === "leftHand"
    );
    const wornFromInv: Partial<EquippedLoadout> = {};
    for (const item of items) {
      if (
        item.slot === "head" ||
        item.slot === "outerwear" ||
        item.slot === "outfit" ||
        item.slot === "accessory"
      ) {
        if (!wornFromInv[item.slot]) wornFromInv[item.slot] = item.name;
      }
    }
    targetEquipped = {
      head: wornFromInv.head ?? presetEq.head ?? null,
      outerwear: wornFromInv.outerwear ?? presetEq.outerwear ?? null,
      outfit: wornFromInv.outfit ?? presetEq.outfit ?? null,
      accessory: wornFromInv.accessory ?? presetEq.accessory ?? null,
      rightHand: holdables[0]?.name ?? presetEq.rightHand ?? null,
      leftHand:
        holdables[1]?.name ??
        (holdables[0] ? null : (presetEq.leftHand ?? null)),
    };
  }

  const equippedItemIds = emptySlotRecord();
  const claimedIds = new Set<string>();
  for (const slot of EQUIPMENT_SLOT_KEYS) {
    const rawName = targetEquipped[slot]?.trim();
    if (!rawName) continue;
    const nameKey = normalizeItemNameKey(rawName);
    let match =
      items.find(
        (i) =>
          !claimedIds.has(i.id) &&
          normalizeItemNameKey(i.name) === nameKey &&
          isSlotCompatible(i.slot, slot)
      ) ??
      items.find(
        (i) => !claimedIds.has(i.id) && normalizeItemNameKey(i.name) === nameKey
      );
    if (!match) {
      const meta = lookupCatalogMeta(rawName, stateCatalog, defaults);
      let id = `legacy-${slugifyItemToken(rawName)}-eq-${slot}`;
      let suffix = 2;
      while (usedLegacyIds.has(id)) {
        id = `legacy-${slugifyItemToken(rawName)}-eq-${slot}-${suffix}`;
        suffix += 1;
      }
      usedLegacyIds.add(id);
      match = {
        id,
        name: rawName,
        slot,
        description: meta.description,
        visualDetail: meta.visualDetail,
        ...(meta.statBonuses && Object.keys(meta.statBonuses).length > 0
          ? { statBonuses: { ...meta.statBonuses } }
          : {}),
        ...(meta.clueTags && meta.clueTags.length > 0
          ? { clueTags: normalizeClueTags(meta.clueTags) }
          : {}),
        source: "legacy",
      };
      items.push(match);
    }
    claimedIds.add(match.id);
    equippedItemIds[slot] = match.id;
  }

  return buildMirrors(items, equippedItemIds, stateCatalog);
}

export interface GeneratedOpeningEquipEntry {
  slot: EquipmentSlot;
  itemName: string;
  description?: string;
  visualDetail?: string;
  statBonuses?: Partial<Record<string, number>>;
  clueTags?: string[];
}

export interface ResolveOpeningLoadoutParams {
  explicitEquipped?: Partial<EquippedLoadout>;
  explicitStartingGear?: string[];
  generatedEquipped?: GeneratedOpeningEquipEntry[];
  statePatch?: StatePatch;
  voices: StoryVoice[];
  defaultCatalog?: Record<string, EquippableItemMeta>;
  inferMeta?: (name: string) => EquippableItemMeta;
}

export interface ResolvedOpeningLoadout {
  items: OwnedItem[];
  equippedItemIds: EquippedLoadout;
  equipped: EquippedLoadout;
  itemCatalog: Record<string, EquippableItemMeta>;
  inventory: string[];
}

function remapBonuses(
  raw: Partial<Record<string, number>> | undefined,
  voices: StoryVoice[]
): Partial<Record<string, number>> | undefined {
  if (!raw) return undefined;
  const out: Record<string, number> = {};
  for (const [stat, delta] of Object.entries(raw)) {
    if (typeof delta !== "number" || !Number.isFinite(delta) || delta <= 0) {
      continue;
    }
    const targetVoice = inferVoiceForTone(stat, voices);
    out[targetVoice] = Math.min(1, (out[targetVoice] ?? 0) + Math.round(delta));
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function enrichItemMetadata(
  name: string,
  slot: EquipmentSlot,
  enrichment: {
    description?: string;
    visualDetail?: string;
    statBonuses?: Partial<Record<string, number>>;
    clueTags?: string[];
  } | undefined,
  voices: StoryVoice[],
  defaultCatalog?: Record<string, EquippableItemMeta>,
  inferMeta?: (name: string) => EquippableItemMeta
): Omit<OwnedItem, "id" | "source"> {
  const base =
    defaultCatalog?.[name] ??
    (inferMeta ? inferMeta(name) : inferFallbackItemMeta(name));
  const description = enrichment?.description?.trim() || base.description;
  const visualDetail = enrichment?.visualDetail?.trim() || base.visualDetail;
  const statBonuses =
    remapBonuses(enrichment?.statBonuses, voices) ??
    remapBonuses(base.statBonuses, voices);
  const clueTags = normalizeClueTags([
    ...(base.clueTags ?? []),
    ...(enrichment?.clueTags ?? []),
  ]);

  return {
    name,
    slot,
    description,
    visualDetail,
    ...(statBonuses ? { statBonuses } : {}),
    ...(clueTags.length > 0 ? { clueTags } : {}),
  };
}

/**
 * Resolves Turn 1 starting gear with strict precedence:
 * 1. Explicit slot choices (including explicit `null` / `""` empty slots) win outright.
 * 2. Generated descriptions enrich the explicitly selected item for that slot instead
 *    of creating a renamed duplicate (e.g. "Storm-Waxed Trench Coat" next to
 *    "Charcoal Waxed Trench Coat").
 * 3. Echoes of equipped or suppressed generated items inside `startingGear` or
 *    `statePatch.addInventory` are reconciled 1-to-1; genuine extra items and
 *    intentional duplicate names are kept as distinct `OwnedItem`s.
 */
export function resolveOpeningLoadout(
  params: ResolveOpeningLoadoutParams
): ResolvedOpeningLoadout {
  const {
    explicitEquipped,
    explicitStartingGear,
    generatedEquipped,
    statePatch,
    voices,
    defaultCatalog,
    inferMeta,
  } = params;

  const existingIds = new Set<string>();
  const items: OwnedItem[] = [];
  const equippedItemIds = emptySlotRecord();
  const suppressedGeneratedNames = new Set<string>();

  // Pool of slot-matched generated entries (first non-empty wins per slot).
  const generatedBySlot = new Map<EquipmentSlot, GeneratedOpeningEquipEntry>();
  for (const entry of generatedEquipped ?? []) {
    const cleanName = entry.itemName?.trim();
    if (!cleanName) continue;
    if (!generatedBySlot.has(entry.slot)) {
      generatedBySlot.set(entry.slot, { ...entry, itemName: cleanName });
    }
  }

  // Pool of `statePatch.itemDetails` entries consumed 1-to-1 where appropriate.
  const unusedPatchDetails = [...(statePatch?.itemDetails ?? [])];
  const consumeDetailByName = (name: string, slot?: EquipmentSlot) => {
    const key = normalizeItemNameKey(name);
    const idx = unusedPatchDetails.findIndex(
      (d) =>
        normalizeItemNameKey(d.name) === key &&
        (!slot || isSlotCompatible(d.slot, slot))
    );
    if (idx === -1) return undefined;
    return unusedPatchDetails.splice(idx, 1)[0];
  };
  const consumeDetailBySuppressedSlot = (slot: EquipmentSlot) => {
    const idx = unusedPatchDetails.findIndex(
      (d) =>
        d.slot === slot &&
        suppressedGeneratedNames.has(normalizeItemNameKey(d.name))
    );
    if (idx === -1) return undefined;
    return unusedPatchDetails.splice(idx, 1)[0];
  };

  // Counts of equipped items available for 1-to-1 echo reconciliation.
  const explicitSlotNamesRemaining = new Map<string, number>();
  const allEquippedNamesRemaining = new Map<string, number>();
  const bumpCount = (map: Map<string, number>, name: string) => {
    const key = normalizeItemNameKey(name);
    map.set(key, (map.get(key) ?? 0) + 1);
  };
  const takeCount = (map: Map<string, number>, name: string): boolean => {
    const key = normalizeItemNameKey(name);
    const count = map.get(key) ?? 0;
    if (count <= 0) return false;
    map.set(key, count - 1);
    return true;
  };

  for (const slot of EQUIPMENT_SLOT_KEYS) {
    const hasExplicitProp =
      explicitEquipped !== undefined &&
      Object.prototype.hasOwnProperty.call(explicitEquipped, slot) &&
      explicitEquipped[slot] !== undefined;
    const genEntry = generatedBySlot.get(slot);
    const patchEquipName = statePatch?.equipChanges?.[slot]?.trim() || null;

    if (hasExplicitProp) {
      const cleanName = explicitEquipped![slot]?.trim() || null;
      if (cleanName === null) {
        equippedItemIds[slot] = null;
        if (genEntry) {
          suppressedGeneratedNames.add(normalizeItemNameKey(genEntry.itemName));
        }
        if (patchEquipName) {
          suppressedGeneratedNames.add(normalizeItemNameKey(patchEquipName));
        }
        continue;
      }

      // Enrich selected item from matching patch detail (exact name first),
      // else generated slot entry (even when generated name differs), else catalog.
      const detailByName = consumeDetailByName(cleanName, slot);
      const genNameKey = genEntry
        ? normalizeItemNameKey(genEntry.itemName)
        : null;
      const cleanKey = normalizeItemNameKey(cleanName);
      if (genEntry && genNameKey !== cleanKey) {
        suppressedGeneratedNames.add(genNameKey!);
      }
      if (patchEquipName && normalizeItemNameKey(patchEquipName) !== cleanKey) {
        suppressedGeneratedNames.add(normalizeItemNameKey(patchEquipName));
      }

      // Avoid overwriting a verbatim catalog item with a *different* generated item's metadata.
      const isCatalogItem = Boolean(defaultCatalog?.[cleanName]);
      const allowGenEnrichment =
        genEntry && (genNameKey === cleanKey || !isCatalogItem);
      const enrichment =
        detailByName ??
        (allowGenEnrichment ? genEntry : undefined) ??
        (!isCatalogItem ? consumeDetailBySuppressedSlot(slot) : undefined);
      const meta = enrichItemMetadata(
        cleanName,
        slot,
        enrichment,
        voices,
        defaultCatalog,
        inferMeta
      );
      const item: OwnedItem = {
        id: makeOwnedItemId(cleanName, slot, `opening-explicit-${slot}`, existingIds),
        ...meta,
        source: "opening",
      };
      items.push(item);
      equippedItemIds[slot] = item.id;
      bumpCount(explicitSlotNamesRemaining, cleanName);
      bumpCount(allEquippedNamesRemaining, cleanName);
      continue;
    }

    // Slot was NOT explicitly specified — honor generated entry, then statePatch.equipChanges.
    if (genEntry) {
      const detailByName = consumeDetailByName(genEntry.itemName, slot);
      const meta = enrichItemMetadata(
        genEntry.itemName,
        slot,
        {
          description: detailByName?.description || genEntry.description,
          visualDetail: detailByName?.visualDetail || genEntry.visualDetail,
          statBonuses: detailByName?.statBonuses ?? genEntry.statBonuses,
          clueTags: [
            ...(genEntry.clueTags ?? []),
            ...(detailByName?.clueTags ?? []),
          ],
        },
        voices,
        defaultCatalog,
        inferMeta
      );
      const item: OwnedItem = {
        id: makeOwnedItemId(
          genEntry.itemName,
          slot,
          `opening-gen-${slot}`,
          existingIds
        ),
        ...meta,
        source: "opening",
      };
      items.push(item);
      equippedItemIds[slot] = item.id;
      bumpCount(allEquippedNamesRemaining, genEntry.itemName);
      continue;
    }

    if (patchEquipName) {
      const detailByName = consumeDetailByName(patchEquipName, slot);
      const meta = enrichItemMetadata(
        patchEquipName,
        slot,
        detailByName,
        voices,
        defaultCatalog,
        inferMeta
      );
      const item: OwnedItem = {
        id: makeOwnedItemId(
          patchEquipName,
          slot,
          `opening-patch-${slot}`,
          existingIds
        ),
        ...meta,
        source: "opening",
      };
      items.push(item);
      equippedItemIds[slot] = item.id;
      bumpCount(allEquippedNamesRemaining, patchEquipName);
    }
  }

  // Reconcile explicit startingGear (NewStoryModal mirrors equipped names here).
  for (let i = 0; i < (explicitStartingGear ?? []).length; i += 1) {
    const clean = explicitStartingGear![i]?.trim();
    if (!clean) continue;
    if (takeCount(explicitSlotNamesRemaining, clean)) {
      continue;
    }
    const detail = consumeDetailByName(clean);
    const baseSlot =
      detail?.slot ??
      defaultCatalog?.[clean]?.slot ??
      (inferMeta ? inferMeta(clean).slot : inferFallbackSlot(clean));
    const meta = enrichItemMetadata(
      clean,
      baseSlot,
      detail,
      voices,
      defaultCatalog,
      inferMeta
    );
    items.push({
      id: makeOwnedItemId(clean, baseSlot, `opening-gear-${i}`, existingIds),
      ...meta,
      source: "opening",
    });
    bumpCount(allEquippedNamesRemaining, clean);
  }

  // Reconcile opening statePatch.addItems (explicit structured items always added).
  for (let i = 0; i < (statePatch?.addItems ?? []).length; i += 1) {
    const raw = statePatch!.addItems![i];
    const clean = raw.name?.trim();
    if (!clean) continue;
    const itemId =
      raw.id && !existingIds.has(raw.id)
        ? (existingIds.add(raw.id), raw.id)
        : makeOwnedItemId(clean, raw.slot, `opening-additem-${i}`, existingIds);
    const statBonuses = remapBonuses(raw.statBonuses, voices);
    const clueTags = normalizeClueTags(raw.clueTags);
    items.push({
      id: itemId,
      name: clean,
      slot: raw.slot,
      description: raw.description,
      visualDetail: raw.visualDetail,
      ...(statBonuses ? { statBonuses } : {}),
      ...(clueTags.length > 0 ? { clueTags } : {}),
      source: raw.source ?? "opening",
    });
  }

  // Reconcile opening statePatch.addInventory: skip suppressed renamed gear & 1-to-1 echoes.
  for (let i = 0; i < (statePatch?.addInventory ?? []).length; i += 1) {
    const clean = statePatch!.addInventory![i]?.trim();
    if (!clean) continue;
    const key = normalizeItemNameKey(clean);
    if (suppressedGeneratedNames.has(key)) {
      continue;
    }
    if (takeCount(allEquippedNamesRemaining, clean)) {
      continue;
    }
    const detail = consumeDetailByName(clean);
    const baseSlot =
      detail?.slot ??
      defaultCatalog?.[clean]?.slot ??
      (inferMeta ? inferMeta(clean).slot : inferFallbackSlot(clean));
    const meta = enrichItemMetadata(
      clean,
      baseSlot,
      detail,
      voices,
      defaultCatalog,
      inferMeta
    );
    items.push({
      id: makeOwnedItemId(clean, baseSlot, `opening-inv-${i}`, existingIds),
      ...meta,
      source: "opening",
    });
  }

  const resolved = buildMirrors(items, equippedItemIds, {});
  return {
    items: resolved.items,
    equippedItemIds: resolved.equippedItemIds,
    equipped: resolved.equipped,
    itemCatalog: resolved.itemCatalog,
    inventory: resolved.items.map((item) => item.name),
  };
}
