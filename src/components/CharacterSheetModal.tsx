"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Paintbrush,
  Pencil,
  Square,
  Volume2,
} from "lucide-react";
import { buildVoiceKeyHeader } from "@/lib/client-keys";
import {
  getCastingPool,
  inferCharacterVoiceProfile,
  resolveCastVoiceForCharacter,
} from "@/lib/ai/voice-casting";
import { normalizeStats } from "@/lib/game/checks";
import {
  EQUIPMENT_SLOTS,
  canEquipInSlot,
  computeLoadoutSignature,
  getGearStatBonuses,
  inferItemMeta,
  pickDemoProtagonistPortrait,
  resolveCharacterLoadout,
  resolveProtagonist,
  type EquipmentSlotMeta,
} from "@/lib/game/protagonist";
import {
  VOICE_PALETTE,
  getVoiceMeta,
  pickDemoVoicePortrait,
  resolveStoryVoices,
} from "@/lib/game/voices";
import type {
  EquipmentSlot,
  EquippedLoadout,
  ProtagonistProfile,
  Story,
  StoryNode,
  StoryVoice,
  VoiceProviderId,
} from "@/lib/game/types";
import { ModalDialog } from "./ModalDialog";

interface CharacterSheetModalProps {
  open: boolean;
  onClose: () => void;
  story: Story;
  currentNode: StoryNode;
  onUpdateCharacter: (patch: {
    protagonist?: Pick<ProtagonistProfile, "name" | "archetype" | "appearance">;
    equipped?: Partial<EquippedLoadout>;
    equippedItemIds?: Partial<EquippedLoadout>;
    voices?: StoryVoice[];
    characterVoicePatch?: {
      characterId: string;
      provider: Exclude<VoiceProviderId, "off">;
      voiceId: string;
    };
  }) => Promise<void>;
  onRepaintProtagonist: () => Promise<void>;
  repainting: boolean;
  onRepaintVoice?: (voiceId: string) => Promise<void>;
  repaintingVoiceId?: string | null;
}

type SheetTab = "paperdoll" | "pack";

function SlotIcon({ slot }: { slot: EquipmentSlot }) {
  const cls = "h-3.5 w-3.5 shrink-0 opacity-80";
  switch (slot) {
    case "head":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={cls} aria-hidden="true">
          <path d="M2.5 10.5c0-3 2.5-5.5 5.5-5.5s5.5 2.5 5.5 5.5" />
          <path d="M1.5 10.5h13" />
        </svg>
      );
    case "outerwear":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={cls} aria-hidden="true">
          <path d="M5 2.5 2.5 5l1 2.5L5 7v6.5h6V7l1.5.5 1-2.5L11 2.5 8 5 5 2.5Z" />
        </svg>
      );
    case "outfit":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={cls} aria-hidden="true">
          <path d="M5 2h6l2 3-2 1.5V14H5V6.5L3 5l2-3Z" />
          <path d="M8 5v9" />
        </svg>
      );
    case "accessory":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={cls} aria-hidden="true">
          <circle cx="8" cy="6.5" r="3" />
          <path d="M6.2 9.2 5 14l3-1.6L11 14 9.8 9.2" />
        </svg>
      );
    case "leftHand":
    case "rightHand":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={cls} aria-hidden="true">
          <path d="M5 8V4.5a1 1 0 0 1 2 0V7m0-3.5a1 1 0 0 1 2 0V7m0-2.5a1 1 0 0 1 2 0V9c0 2.8-1.8 4.5-4 4.5S3 12 3 9.5V7a1 1 0 0 1 2 0" />
        </svg>
      );
  }
}

function SegmentedPips({
  color,
  base,
  bonus,
  tall = false,
}: {
  color: string;
  base: number;
  bonus: number;
  tall?: boolean;
}) {
  const effective = Math.min(10, base + bonus);
  const clampedBase = Math.max(0, Math.min(10, base));
  return (
    <div className="flex items-center gap-[3px]" aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => {
        const idx = i + 1;
        const isBase = idx <= clampedBase;
        const isBonus = !isBase && idx <= effective;
        return (
          <span
            key={idx}
            style={isBase ? { backgroundColor: color } : undefined}
            className={`${tall ? "h-[7px]" : "h-[6px]"} flex-1 border border-[#0d0c0b]/45 ${
              isBase ? "" : isBonus ? "bg-[#e8b85a]" : "bg-[#25211d]"
            }`}
          />
        );
      })}
    </div>
  );
}

function formatDuplicateHint(detail: string, maxLen = 40): string {
  const clean = detail.trim().replace(/\s+/g, " ");
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(" ");
  const trimmed = lastSpace > 12 ? sliced.slice(0, lastSpace) : sliced;
  return `${trimmed.replace(/[,:;.\-]+$/, "")}…`;
}

function formatBonusBadges(
  bonuses: Partial<Record<string, number>> | undefined,
  voices: StoryVoice[]
): Array<{ stat: string; label: string; shortLabel: string; hex: string; delta: number }> {
  if (!bonuses) return [];
  const out: Array<{
    stat: string;
    label: string;
    shortLabel: string;
    hex: string;
    delta: number;
  }> = [];
  for (const [stat, val] of Object.entries(bonuses)) {
    if (typeof val === "number" && val > 0) {
      const meta = getVoiceMeta(voices, stat);
      out.push({
        stat,
        label: meta.label,
        shortLabel: meta.shortLabel,
        hex: meta.hex,
        delta: val,
      });
    }
  }
  return out;
}

export function CharacterSheetModal({
  open,
  onClose,
  story,
  currentNode,
  onUpdateCharacter,
  onRepaintProtagonist,
  repainting,
  onRepaintVoice,
  repaintingVoiceId = null,
}: CharacterSheetModalProps) {
  const [activeTab, setActiveTab] = useState<SheetTab>("paperdoll");
  const [selectedSlot, setSelectedSlot] = useState<EquipmentSlot>("outerwear");
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editingLook, setEditingLook] = useState(false);
  const [editingVoices, setEditingVoices] = useState(false);
  const [recastingCharId, setRecastingCharId] = useState<string | null>(null);
  const [previewCharId, setPreviewCharId] = useState<string | null>(null);
  const [previewBusyCharId, setPreviewBusyCharId] = useState<string | null>(null);
  const castAudioRef = useRef<HTMLAudioElement | null>(null);
  const castAudioUrlRef = useRef<string | null>(null);

  const stopCastPreview = useCallback(() => {
    if (castAudioRef.current) {
      castAudioRef.current.pause();
      castAudioRef.current.onended = null;
      castAudioRef.current.onerror = null;
      castAudioRef.current = null;
    }
    if (castAudioUrlRef.current) {
      URL.revokeObjectURL(castAudioUrlRef.current);
      castAudioUrlRef.current = null;
    }
    setPreviewCharId(null);
    setPreviewBusyCharId(null);
  }, []);

  useEffect(() => {
    if (!open) stopCastPreview();
    return () => stopCastPreview();
  }, [open, stopCastPreview]);

  const activeVoiceProvider =
    story.modelConfig.voiceProvider !== "off"
      ? story.modelConfig.voiceProvider
      : null;

  const castPool = useMemo(
    () =>
      activeVoiceProvider
        ? getCastingPool(activeVoiceProvider, story.modelConfig.voiceModel)
        : [],
    [activeVoiceProvider, story.modelConfig.voiceModel]
  );

  const handleCycleCharacterVoice = async (
    characterId: string,
    currentVoiceId: string,
    dir: 1 | -1
  ) => {
    if (!activeVoiceProvider || castPool.length === 0) return;
    stopCastPreview();
    setActionError(null);
    setRecastingCharId(characterId);
    try {
      const idx = Math.max(
        0,
        castPool.findIndex((c) => c.id === currentVoiceId)
      );
      const next = castPool[(idx + dir + castPool.length) % castPool.length];
      await onUpdateCharacter({
        characterVoicePatch: {
          characterId,
          provider: activeVoiceProvider,
          voiceId: next.id,
        },
      });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not update character voice."
      );
    } finally {
      setRecastingCharId(null);
    }
  };

  const handlePreviewCharacterVoice = async (
    characterId: string,
    charName: string,
    voiceId: string
  ) => {
    if (!activeVoiceProvider) return;
    if (previewCharId === characterId) {
      stopCastPreview();
      return;
    }
    stopCastPreview();
    setActionError(null);
    setPreviewBusyCharId(characterId);
    try {
      const res = await fetch("/api/voice/preview", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildVoiceKeyHeader(activeVoiceProvider),
        },
        body: JSON.stringify({
          voiceProvider: activeVoiceProvider,
          voiceModel: story.modelConfig.voiceModel || "",
          voiceId,
          text: `${charName}, speaking on the record.`,
          ...(activeVoiceProvider === "custom" && story.modelConfig.voiceBaseUrl
            ? { voiceBaseUrl: story.modelConfig.voiceBaseUrl }
            : {}),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setActionError(body.error || `Voice preview failed (${res.status}).`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      castAudioUrlRef.current = url;
      castAudioRef.current = audio;
      audio.onended = () => stopCastPreview();
      audio.onerror = () => {
        stopCastPreview();
        setActionError("Could not play voice preview.");
      };
      await audio.play();
      setPreviewCharId(characterId);
    } catch (err) {
      stopCastPreview();
      setActionError(
        err instanceof Error ? err.message : "Could not preview voice."
      );
    } finally {
      setPreviewBusyCharId(null);
    }
  };

  const paperdollTabId = useId();
  const packTabId = useId();
  const tabRefs = useRef<Record<SheetTab, HTMLButtonElement | null>>({
    paperdoll: null,
    pack: null,
  });
  const panelRefs = useRef<Record<SheetTab, HTMLDivElement | null>>({
    paperdoll: null,
    pack: null,
  });
  const autoPaintedRef = useRef<string | null>(null);

  const protagonist = useMemo(() => resolveProtagonist(story), [story]);
  const {
    items,
    equippedItemIds,
    equippedItems,
    equipped,
    itemCatalog,
    conditionNote,
  } = useMemo(
    () => resolveCharacterLoadout(story, currentNode.stateSnapshot),
    [story, currentNode.stateSnapshot]
  );
  const currentSignature = useMemo(
    () =>
      computeLoadoutSignature(
        protagonist,
        equipped,
        conditionNote,
        equippedItems
      ),
    [protagonist, equipped, conditionNote, equippedItems]
  );
  const storyVoices = useMemo(() => resolveStoryVoices(story), [story]);
  const [draftVoices, setDraftVoices] = useState<StoryVoice[]>(storyVoices);

  useEffect(() => {
    setDraftVoices(storyVoices);
  }, [storyVoices]);

  const baseStats = useMemo(
    () => normalizeStats(currentNode.stateSnapshot.stats, storyVoices),
    [currentNode.stateSnapshot.stats, storyVoices]
  );
  const gearBonuses = useMemo(
    () => getGearStatBonuses(equipped, itemCatalog, storyVoices, equippedItems),
    [equipped, itemCatalog, storyVoices, equippedItems]
  );

  const [draftName, setDraftName] = useState(protagonist.name);
  const [draftArchetype, setDraftArchetype] = useState(protagonist.archetype);
  const [draftAppearance, setDraftAppearance] = useState(
    protagonist.appearance
  );

  useEffect(() => {
    setDraftName(protagonist.name);
    setDraftArchetype(protagonist.archetype);
    setDraftAppearance(protagonist.appearance);
  }, [protagonist.name, protagonist.archetype, protagonist.appearance]);

  // Upgrade inactive tab panels to hidden="until-found" and listen for find-in-page matches.
  useEffect(() => {
    const order: SheetTab[] = ["paperdoll", "pack"];
    const cleanups: Array<() => void> = [];

    for (const tab of order) {
      const panel = panelRefs.current[tab];
      if (!panel) continue;
      (panel as unknown as { hidden: boolean | "until-found" }).hidden =
        activeTab === tab ? false : "until-found";

      const handleBeforeMatch = () => setActiveTab(tab);
      panel.addEventListener("beforematch", handleBeforeMatch);
      cleanups.push(() =>
        panel.removeEventListener("beforematch", handleBeforeMatch)
      );
    }

    return () => {
      for (const fn of cleanups) fn();
    };
  }, [activeTab, open]);

  const isMockImages = story.modelConfig.imageProvider === "mock";
  const activePortraitUrl = isMockImages
    ? pickDemoProtagonistPortrait(story.title, equipped)
    : (protagonist.portraitsBySignature?.[currentSignature] ??
      protagonist.bodyPortraitUrl);

  const needsRepaint =
    !isMockImages &&
    (!protagonist.bodyPortraitUrl ||
      (protagonist.bodyPortraitSignature !== currentSignature &&
        !protagonist.portraitsBySignature?.[currentSignature]));

  useEffect(() => {
    if (!open || isMockImages || protagonist.bodyPortraitUrl || repainting) {
      return;
    }
    if (autoPaintedRef.current === story.id) return;
    autoPaintedRef.current = story.id;
    void onRepaintProtagonist();
  }, [
    open,
    isMockImages,
    protagonist.bodyPortraitUrl,
    repainting,
    story.id,
    onRepaintProtagonist,
  ]);

  const enableSkillChecks = story.modelConfig.enableSkillChecks ?? true;
  const characters = Object.values(story.characters);
  const flags = Object.entries(currentNode.stateSnapshot.flags);

  const equippedSlotByItemId = useMemo(() => {
    const map = new Map<string, EquipmentSlotMeta>();
    for (const slotMeta of EQUIPMENT_SLOTS) {
      const itemId = equippedItemIds[slotMeta.slot];
      if (itemId) map.set(itemId, slotMeta);
    }
    return map;
  }, [equippedItemIds]);

  const itemNameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      const key = item.name.trim().toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [items]);

  const selectedSlotMeta =
    EQUIPMENT_SLOTS.find((s) => s.slot === selectedSlot) ?? EQUIPMENT_SLOTS[1];
  const selectedItem = equippedItems[selectedSlot] ?? null;
  const selectedItemName = selectedItem?.name ?? equipped[selectedSlot] ?? null;
  const selectedItemMeta =
    selectedItem ??
    (selectedItemName
      ? (itemCatalog[selectedItemName] ?? inferItemMeta(selectedItemName))
      : null);

  const compatibleItems = useMemo(() => {
    return items.filter((item) => {
      if (selectedItem && item.id === selectedItem.id) return false;
      return canEquipInSlot(item, selectedSlot);
    });
  }, [items, selectedItem, selectedSlot]);

  const runEquipUpdate = async (patch: Partial<EquippedLoadout>) => {
    setSaving(true);
    setActionError(null);
    try {
      await onUpdateCharacter({ equippedItemIds: patch });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not update equipped gear."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveLook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftName.trim() || draftAppearance.trim().length < 4) return;
    setSaving(true);
    setActionError(null);
    try {
      await onUpdateCharacter({
        protagonist: {
          name: draftName.trim(),
          archetype: draftArchetype.trim() || protagonist.archetype,
          appearance: draftAppearance.trim(),
        },
      });
      setEditingLook(false);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not save look."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveVoices = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draftVoices.filter((v) => v.name.trim().length > 0);
    if (cleaned.length === 0) return;
    setSaving(true);
    setActionError(null);
    try {
      await onUpdateCharacter({ voices: cleaned });
      setEditingVoices(false);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not save inner voices."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    current: SheetTab
  ) => {
    const tabs: SheetTab[] = ["paperdoll", "pack"];
    const idx = tabs.indexOf(current);
    let next: SheetTab | null = null;
    if (e.key === "ArrowRight") next = tabs[(idx + 1) % tabs.length];
    else if (e.key === "ArrowLeft")
      next = tabs[(idx - 1 + tabs.length) % tabs.length];
    else if (e.key === "Home") next = tabs[0];
    else if (e.key === "End") next = tabs[tabs.length - 1];

    if (next) {
      e.preventDefault();
      setActiveTab(next);
      tabRefs.current[next]?.focus();
    }
  };

  const renderCalloutSlot = (
    meta: EquipmentSlotMeta,
    alignLeader: "right" | "left" | "none" = "none"
  ) => {
    const item = equippedItems[meta.slot];
    const itemName = item?.name ?? equipped[meta.slot];
    const itemMeta =
      item ??
      (itemName ? (itemCatalog[itemName] ?? inferItemMeta(itemName)) : null);
    const isSelected = selectedSlot === meta.slot;
    const bonuses = enableSkillChecks
      ? formatBonusBadges(itemMeta?.statBonuses, storyVoices)
      : [];
    const stripeColor = bonuses[0]
      ? bonuses[0].hex
      : itemName
        ? "#7b6d5c"
        : "#342e27";

    return (
      <div
        key={meta.slot}
        className={`flex items-center gap-3 ${
          alignLeader === "left" ? "flex-row-reverse" : ""
        }`}
      >
        <button
          type="button"
          onClick={() => setSelectedSlot(meta.slot)}
          aria-pressed={isSelected}
          style={{ borderLeftColor: isSelected ? "#d9a952" : stripeColor }}
          className={`group flex min-h-[52px] w-full flex-col justify-center border-l-[3px] px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none ${
            isSelected
              ? "bg-gradient-to-r from-[#282016]/85 via-[#1c1712]/55 to-transparent"
              : "hover:bg-gradient-to-r hover:from-[#1f1b16]/70 hover:to-transparent"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-display text-[0.72rem] font-semibold uppercase tracking-[0.16em] text-[#9f9687]">
              <SlotIcon slot={meta.slot} />
              <span>{meta.label}</span>
            </span>
            {bonuses.length > 0 ? (
              <span
                style={{ color: bonuses[0].hex }}
                className="font-mono text-[0.68rem] font-semibold"
              >
                +{bonuses[0].delta} {bonuses[0].shortLabel}
              </span>
            ) : null}
          </div>
          <div
            className={`mt-1 line-clamp-2 font-serif text-[0.9rem] leading-snug transition-colors ${
              itemName
                ? isSelected
                  ? "text-[#faf4e8]"
                  : "text-[#e9e1d2] group-hover:text-[#faf4e8]"
                : "italic text-[#756c61]"
            }`}
          >
            {itemName ?? meta.emptyText}
          </div>
        </button>

        {alignLeader !== "none" ? (
          <span
            aria-hidden="true"
            className={`hidden h-px w-8 shrink-0 lg:block ${
              isSelected ? "bg-[#d9a952]/75" : "bg-[#383129]"
            }`}
          />
        ) : null}
      </div>
    );
  };

  const wornSlots = EQUIPMENT_SLOTS.filter((s) => s.group === "worn");
  const heldSlots = EQUIPMENT_SLOTS.filter((s) => s.group === "held");

  const headerTabs = (
    <div
      role="tablist"
      aria-label="Character sheet sections"
      className="flex items-center gap-1 whitespace-nowrap"
    >
      <button
        ref={(el) => {
          tabRefs.current.paperdoll = el;
        }}
        id={paperdollTabId}
        type="button"
        role="tab"
        aria-selected={activeTab === "paperdoll"}
        tabIndex={activeTab === "paperdoll" ? 0 : -1}
        onClick={() => setActiveTab("paperdoll")}
        onKeyDown={(e) => handleTabKeyDown(e, "paperdoll")}
        className="relative flex-none px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.14em] text-[#8f8679] transition-colors hover:text-[#ebe4d6] aria-selected:text-[#faf4e8] after:pointer-events-none after:absolute after:inset-x-2 after:bottom-0 after:border-b-2 after:border-[#d9a952] after:opacity-0 aria-selected:after:opacity-100 sm:text-[0.8rem]"
      >
        Equipped
      </button>
      <button
        ref={(el) => {
          tabRefs.current.pack = el;
        }}
        id={packTabId}
        type="button"
        role="tab"
        aria-selected={activeTab === "pack"}
        tabIndex={activeTab === "pack" ? 0 : -1}
        onClick={() => setActiveTab("pack")}
        onKeyDown={(e) => handleTabKeyDown(e, "pack")}
        className="relative flex-none px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.14em] text-[#8f8679] transition-colors hover:text-[#ebe4d6] aria-selected:text-[#faf4e8] after:pointer-events-none after:absolute after:inset-x-2 after:bottom-0 after:border-b-2 after:border-[#d9a952] after:opacity-0 aria-selected:after:opacity-100 sm:text-[0.8rem]"
      >
        Pack &amp; Cast ({items.length})
      </button>
    </div>
  );

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={protagonist.name}
      subtitle={`${protagonist.archetype} · Turn ${String(currentNode.stateSnapshot.turn).padStart(2, "0")} — ${currentNode.sceneTitle}`}
      maxWidthClass="max-w-6xl"
      headerRight={headerTabs}
      backdropImageUrl={story.locations[currentNode.locationId]?.imageUrl}
    >
      <div className="space-y-6">
        {actionError ? (
          <div className="border-l-2 border-[#d05147] pl-3 font-serif text-xs text-[#f0bdb8]">
            {actionError}
          </div>
        ) : null}

        {/* Shared grid cell keeps inactive panel from shifting layout; pointer-events-none + z-index prevents click occlusion */}
        <div className="grid items-start">
          {/* TAB 1: FULL-BLEED CHIAROSCURO PAPER-DOLL STUDIO */}
          <div
            ref={(el) => {
              panelRefs.current.paperdoll = el;
            }}
            role="tabpanel"
            aria-labelledby={paperdollTabId}
            hidden={activeTab !== "paperdoll"}
            className={`col-start-1 row-start-1 min-w-0 self-start ${
              activeTab === "paperdoll"
                ? "relative z-10 pointer-events-auto"
                : "z-0 pointer-events-none"
            }`}
          >
            <div className="space-y-8">
              {/* Mobile (<768px) */}
              <div className="space-y-6 md:hidden">
                <div className="mx-auto max-w-[230px] space-y-3">
                  <div className="loom-frame-canvas aspect-[3/4] w-full bg-[#121110]">
                    <div className="relative h-full w-full overflow-hidden">
                      {activePortraitUrl ? (
                        <img
                          src={activePortraitUrl}
                          alt={protagonist.name}
                          className="h-full w-full object-cover object-top"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center font-serif text-sm italic text-[#8c8579]">
                          Painting silhouette...
                        </div>
                      )}
                      {repainting ? (
                        <div className="absolute inset-0 flex items-center justify-center bg-[#0f0e0d]/70">
                          <Loader2 className="h-5 w-5 animate-spin text-[#d9a952]" />
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <p className="text-center font-serif text-xs italic leading-snug text-[#b5aa98]">
                    {conditionNote}
                  </p>
                  <div className="flex flex-wrap justify-center gap-4">
                    <button
                      type="button"
                      onClick={() => setEditingLook((v) => !v)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 font-display text-xs font-semibold uppercase tracking-[0.14em] text-[#e6dfd1] hover:text-[#d9a952]"
                    >
                      <Pencil className="h-3 w-3 text-[#d9a952]" />
                      {editingLook ? "Close Edit" : "Edit Look"}
                    </button>
                    {!isMockImages ? (
                      <button
                        type="button"
                        disabled={repainting}
                        onClick={() => void onRepaintProtagonist()}
                        className={`inline-flex min-h-[40px] items-center gap-1.5 font-display text-xs font-semibold uppercase tracking-[0.14em] disabled:opacity-60 ${
                          needsRepaint ? "text-[#f3dba3]" : "text-[#b5aa98]"
                        }`}
                      >
                        <Paintbrush className="h-3 w-3 text-[#d9a952]" />
                        {repainting
                          ? "Painting..."
                          : needsRepaint
                            ? "Repaint Look"
                            : "Repaint"}
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-[#2c2620] pt-4">
                  {EQUIPMENT_SLOTS.map((m) => renderCalloutSlot(m, "none"))}
                </div>
              </div>

              {/* Tablet & Desktop (>=768px): open chiaroscuro studio */}
              <div className="hidden gap-8 md:grid md:grid-cols-[268px_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_300px_minmax(0,1fr)] lg:items-center lg:gap-4">
                {/* Left column (lg): Worn attire callouts with hairline leaders */}
                <div className="hidden space-y-5 lg:block">
                  <div className="pl-3.5 font-mono text-[0.66rem] uppercase tracking-[0.2em] text-[#8f8679]">
                    Worn Attire
                  </div>
                  <div className="space-y-2">
                    {wornSlots.map((m) => renderCalloutSlot(m, "right"))}
                  </div>
                </div>

                {/* Center spotlighted full-body oil portrait */}
                <div
                  className="relative flex flex-col items-center space-y-3 py-2"
                  style={{
                    background:
                      "radial-gradient(ellipse at 50% 42%, rgba(217, 169, 82, 0.085) 0%, transparent 66%)",
                  }}
                >
                  <div className="loom-frame-canvas w-full max-w-[295px] aspect-[3/4] bg-[#121110]">
                    <div className="relative h-full w-full overflow-hidden">
                      {activePortraitUrl ? (
                        <img
                          src={activePortraitUrl}
                          alt={protagonist.name}
                          className="h-full w-full object-cover object-top transition-opacity duration-300"
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center font-serif text-sm italic text-[#8c8579]">
                          <Loader2 className="h-4 w-4 animate-spin text-[#d9a952]" />
                          Painting silhouette...
                        </div>
                      )}
                      {repainting ? (
                        <div className="absolute inset-0 flex items-center justify-center bg-[#0f0e0d]/70">
                          <span className="inline-flex items-center gap-1.5 font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#f3dba3]">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Repainting
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <p className="max-w-[290px] text-center font-serif text-xs italic leading-relaxed text-[#bdb4a3]">
                    {conditionNote}
                  </p>
                  <div className="flex flex-wrap justify-center gap-5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setEditingLook((v) => !v)}
                      className="inline-flex min-h-[36px] items-center gap-1.5 font-display text-xs font-semibold uppercase tracking-[0.15em] text-[#dfd6c5] transition-colors hover:text-[#d9a952]"
                    >
                      <Pencil className="h-3 w-3 text-[#d9a952]" />
                      {editingLook ? "Close Edit" : "Edit Look"}
                    </button>
                    {!isMockImages ? (
                      <button
                        type="button"
                        disabled={repainting}
                        onClick={() => void onRepaintProtagonist()}
                        className={`inline-flex min-h-[36px] items-center gap-1.5 font-display text-xs font-semibold uppercase tracking-[0.15em] transition-colors disabled:opacity-60 ${
                          needsRepaint
                            ? "text-[#f3dba3] underline underline-offset-4"
                            : "text-[#a99e90] hover:text-[#faf4e8]"
                        }`}
                      >
                        <Paintbrush className="h-3 w-3 text-[#d9a952]" />
                        {repainting
                          ? "Painting..."
                          : needsRepaint
                            ? "Repaint Look"
                            : "Repaint"}
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Right column: Held items + Core Faculties */}
                <div className="space-y-7">
                  <div className="space-y-2 lg:hidden">
                    <div className="font-mono text-[0.66rem] uppercase tracking-[0.2em] text-[#8f8679]">
                      Worn Attire
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {wornSlots.map((m) => renderCalloutSlot(m, "none"))}
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="pl-3.5 font-mono text-[0.66rem] uppercase tracking-[0.2em] text-[#8f8679] lg:text-left">
                      Held in Hands
                    </div>
                    <div className="space-y-2">
                      {heldSlots.map((m) => renderCalloutSlot(m, "left"))}
                    </div>
                  </div>

                  <div className="space-y-3 border-t border-[#2c2620] pt-5 lg:pl-11">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="font-mono text-[0.66rem] uppercase tracking-[0.2em] text-[#8f8679]">
                        Inner Voices ({storyVoices.length})
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDraftVoices(storyVoices);
                          setEditingVoices((v) => !v);
                        }}
                        className="font-display text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[#d9a952] transition-colors hover:text-[#f7dba0]"
                      >
                        {editingVoices ? "Close" : "Edit Voices"}
                      </button>
                    </div>
                    <div className="space-y-3.5">
                      {storyVoices.map((voice) => {
                        const meta = getVoiceMeta(storyVoices, voice.id);
                        const base = baseStats[voice.id] ?? voice.startingLevel;
                        const gear = gearBonuses[voice.id] ?? 0;
                        const voiceArtUrl =
                          meta.portraitUrl ||
                          (isMockImages ? pickDemoVoicePortrait(voice) : null);
                        const isPaintingVoice = repaintingVoiceId === voice.id;
                        return (
                          <div key={voice.id} className="flex items-start gap-3">
                            <div
                              className="loom-oil-frame relative mt-0.5 aspect-[3/4] w-11 shrink-0 overflow-hidden bg-[#141210]"
                              style={{ borderColor: `${meta.hex}99` }}
                            >
                              {voiceArtUrl ? (
                                <img
                                  src={voiceArtUrl}
                                  alt={voice.name}
                                  className="h-full w-full object-cover object-top"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center font-mono text-[0.55rem] text-[#7f7668]">
                                  ?
                                </div>
                              )}
                              {isPaintingVoice ? (
                                <div className="absolute inset-0 flex items-center justify-center bg-[#0d0c0b]/70">
                                  <Loader2 className="h-3 w-3 animate-spin text-[#d9a952]" />
                                </div>
                              ) : null}
                            </div>
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <span
                                  style={{ color: meta.hex }}
                                  className="truncate font-display text-xs font-semibold uppercase tracking-[0.13em]"
                                >
                                  {meta.label}
                                </span>
                                <div className="flex shrink-0 items-center gap-2">
                                  {onRepaintVoice ? (
                                    <button
                                      type="button"
                                      disabled={isPaintingVoice}
                                      onClick={() => void onRepaintVoice(voice.id)}
                                      title={
                                        voice.portraitUrl
                                          ? `Repaint ${voice.name}`
                                          : `Paint ${voice.name}`
                                      }
                                      aria-label={
                                        voice.portraitUrl
                                          ? `Repaint ${voice.name} portrait`
                                          : `Paint ${voice.name} portrait`
                                      }
                                      className="inline-flex items-center gap-1 font-mono text-[0.58rem] uppercase tracking-[0.1em] text-[#8d8476] hover:text-[#d9a952] disabled:opacity-45"
                                    >
                                      <Paintbrush className="h-2.5 w-2.5" />
                                      <span>{voice.portraitUrl ? "Repaint" : "Paint"}</span>
                                    </button>
                                  ) : null}
                                  {enableSkillChecks ? (
                                    <span className="font-mono text-xs tabular-nums text-[#f2ece0]">
                                      {base}
                                      {gear > 0 ? (
                                        <span className="ml-1 text-[#e8b85a]">
                                          +{gear}
                                        </span>
                                      ) : null}
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                              {voice.persona ? (
                                <p className="font-serif text-[0.72rem] italic leading-snug text-[#9c9486]">
                                  {voice.persona}
                                </p>
                              ) : null}
                              {enableSkillChecks ? (
                                <SegmentedPips
                                  color={meta.hex}
                                  base={base}
                                  bonus={gear}
                                />
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Inline bare Edit Look strip */}
              {editingLook ? (
                <form
                  onSubmit={(e) => void handleSaveLook(e)}
                  className="space-y-4 border-t border-b border-[#3a332b] py-5"
                >
                  <div className="font-display text-xs font-semibold uppercase tracking-[0.18em] text-[#d9a952]">
                    Edit Appearance
                  </div>
                  <div className="grid gap-6 sm:grid-cols-2">
                    <label className="block space-y-1">
                      <span className="font-mono text-[0.65rem] uppercase tracking-[0.14em] text-[#9c9486]">
                        Name
                      </span>
                      <input
                        type="text"
                        required
                        maxLength={80}
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        className="loom-ink-input w-full py-1.5 font-display text-lg uppercase tracking-[0.06em]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-mono text-[0.65rem] uppercase tracking-[0.14em] text-[#9c9486]">
                        Role / Archetype
                      </span>
                      <input
                        type="text"
                        required
                        maxLength={100}
                        value={draftArchetype}
                        onChange={(e) => setDraftArchetype(e.target.value)}
                        className="loom-ink-input w-full py-1.5 font-serif text-sm italic"
                      />
                    </label>
                  </div>
                  <label className="block space-y-1">
                    <span className="font-mono text-[0.65rem] uppercase tracking-[0.14em] text-[#9c9486]">
                      Physical Appearance (guides narration &amp; live repainting)
                    </span>
                    <textarea
                      rows={2}
                      required
                      minLength={4}
                      maxLength={400}
                      value={draftAppearance}
                      onChange={(e) => setDraftAppearance(e.target.value)}
                      className="loom-ink-input w-full resize-none py-1.5 font-serif text-sm leading-relaxed"
                    />
                  </label>
                  <div className="flex justify-end gap-5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setDraftName(protagonist.name);
                        setDraftArchetype(protagonist.archetype);
                        setDraftAppearance(protagonist.appearance);
                        setEditingLook(false);
                      }}
                      className="min-h-[40px] font-display text-xs font-semibold uppercase tracking-[0.14em] text-[#9c9486] hover:text-[#faf4e8]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="loom-cut-corner-sm min-h-[40px] bg-[#8e3226] px-5 font-display text-xs font-semibold uppercase tracking-[0.18em] text-[#faf4e8] hover:bg-[#a63a2c] disabled:opacity-60"
                    >
                      {saving ? "Saving..." : "Save Look"}
                    </button>
                  </div>
                </form>
              ) : null}

              {/* Inline bare Edit Voices strip */}
              {editingVoices ? (
                <form
                  onSubmit={(e) => void handleSaveVoices(e)}
                  className="space-y-4 border-t border-b border-[#3a332b] py-5"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="font-display text-xs font-semibold uppercase tracking-[0.18em] text-[#d9a952]">
                      Edit Inner Voices ({draftVoices.length}/10)
                    </div>
                    {draftVoices.length < 10 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setDraftVoices((prev) => [
                            ...prev,
                            {
                              id: `voice-${Date.now().toString(36)}-${prev.length}`,
                              name: "",
                              persona: "",
                              color: VOICE_PALETTE[prev.length % VOICE_PALETTE.length],
                              startingLevel: 5,
                            },
                          ])
                        }
                        className="font-display text-xs font-semibold uppercase tracking-[0.14em] text-[#d9a952] hover:text-[#f7dba0]"
                      >
                        + Add Voice
                      </button>
                    ) : null}
                  </div>
                  <div className="divide-y divide-[#25201b]">
                    {draftVoices.map((voice, idx) => (
                      <div
                        key={voice.id}
                        className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-3"
                      >
                        <button
                          type="button"
                          title="Cycle voice color"
                          aria-label={`Cycle color for ${voice.name || `voice ${idx + 1}`}`}
                          onClick={() =>
                            setDraftVoices((prev) =>
                              prev.map((item, i) => {
                                if (i !== idx) return item;
                                const ci = VOICE_PALETTE.indexOf(
                                  item.color as (typeof VOICE_PALETTE)[number]
                                );
                                return {
                                  ...item,
                                  color: VOICE_PALETTE[(ci + 1) % VOICE_PALETTE.length],
                                };
                              })
                            )
                          }
                          className="h-4 w-4 shrink-0 rotate-45 border border-[#0d0c0b]/70"
                          style={{ backgroundColor: voice.color }}
                        />
                        <input
                          type="text"
                          required
                          maxLength={40}
                          placeholder="Voice name"
                          value={voice.name}
                          onChange={(e) =>
                            setDraftVoices((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, name: e.target.value } : item
                              )
                            )
                          }
                          className="loom-ink-input w-full py-1 font-display text-sm uppercase tracking-[0.06em] sm:w-44"
                        />
                        <input
                          type="text"
                          maxLength={220}
                          placeholder="Persona / what it notices"
                          value={voice.persona}
                          onChange={(e) =>
                            setDraftVoices((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? { ...item, persona: e.target.value }
                                  : item
                              )
                            )
                          }
                          className="loom-ink-input min-w-0 flex-1 py-1 font-serif text-xs italic"
                        />
                        <input
                          type="text"
                          maxLength={400}
                          placeholder="Surrealist portrait motif..."
                          value={voice.visualPrompt ?? ""}
                          onChange={(e) =>
                            setDraftVoices((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? { ...item, visualPrompt: e.target.value }
                                  : item
                              )
                            )
                          }
                          aria-label={`${voice.name || `Voice ${idx + 1}`} visual motif`}
                          className="loom-ink-input min-w-0 flex-1 py-1 font-serif text-xs italic text-[#b9af9d]"
                        />
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            aria-label="Decrease starting level"
                            onClick={() =>
                              setDraftVoices((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? {
                                        ...item,
                                        startingLevel: Math.max(
                                          1,
                                          item.startingLevel - 1
                                        ),
                                      }
                                    : item
                                )
                              )
                            }
                            className="px-1.5 text-xs text-[#9c9486] hover:text-[#d9a952]"
                          >
                            &#9664;
                          </button>
                          <span className="min-w-[20px] text-center font-mono text-xs text-[#f2ece0]">
                            {voice.startingLevel}
                          </span>
                          <button
                            type="button"
                            aria-label="Increase starting level"
                            onClick={() =>
                              setDraftVoices((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? {
                                        ...item,
                                        startingLevel: Math.min(
                                          8,
                                          item.startingLevel + 1
                                        ),
                                      }
                                    : item
                                )
                              )
                            }
                            className="px-1.5 text-xs text-[#9c9486] hover:text-[#d9a952]"
                          >
                            &#9654;
                          </button>
                        </div>
                        {draftVoices.length > 1 ? (
                          <button
                            type="button"
                            aria-label={`Remove ${voice.name || `voice ${idx + 1}`}`}
                            onClick={() =>
                              setDraftVoices((prev) =>
                                prev.filter((_, i) => i !== idx)
                              )
                            }
                            className="px-2 py-1 font-mono text-sm text-[#8a8174] hover:text-[#e06a61]"
                          >
                            &times;
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-end gap-5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setDraftVoices(storyVoices);
                        setEditingVoices(false);
                      }}
                      className="min-h-[40px] font-display text-xs font-semibold uppercase tracking-[0.14em] text-[#9c9486] hover:text-[#faf4e8]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="loom-cut-corner-sm min-h-[40px] bg-[#8e3226] px-5 font-display text-xs font-semibold uppercase tracking-[0.18em] text-[#faf4e8] hover:bg-[#a63a2c] disabled:opacity-60"
                    >
                      {saving ? "Saving..." : "Save Voices"}
                    </button>
                  </div>
                </form>
              ) : null}

              {/* Unboxed Bottom Inspected Strip */}
              <section
                aria-label={`${selectedSlotMeta.label} details`}
                className="space-y-3 border-t border-[#2e2822] pt-5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-4">
                  <div className="min-w-0">
                    <div className="inline-flex items-center gap-1.5 font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#d9a952]">
                      <SlotIcon slot={selectedSlotMeta.slot} />
                      <span>Inspected · {selectedSlotMeta.label}</span>
                    </div>
                    <h2 className="mt-1 font-display text-2xl font-semibold uppercase tracking-[0.05em] text-[#f5efe2]">
                      {selectedItemName ?? selectedSlotMeta.emptyText}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-5">
                    {(selectedSlot === "leftHand" ||
                      selectedSlot === "rightHand") &&
                    (equippedItemIds.leftHand || equippedItemIds.rightHand) ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          void runEquipUpdate({
                            leftHand: equippedItemIds.rightHand ?? null,
                            rightHand: equippedItemIds.leftHand ?? null,
                          })
                        }
                        className="inline-flex min-h-[40px] items-center gap-1.5 font-display text-xs font-semibold uppercase tracking-[0.14em] text-[#d9d0bf] hover:text-[#d9a952] disabled:opacity-60"
                      >
                        <ArrowLeftRight className="h-3.5 w-3.5 text-[#d9a952]" />
                        Swap Hands
                      </button>
                    ) : null}

                    {selectedItemName ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          void runEquipUpdate({ [selectedSlot]: null })
                        }
                        className="min-h-[40px] font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#eb8f82] transition-colors hover:text-[#ffd6d0] disabled:opacity-60"
                      >
                        Unequip / Stow
                      </button>
                    ) : null}
                  </div>
                </div>

                {selectedItemMeta ? (
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
                    <div className="max-w-2xl space-y-1.5">
                      <p className="loom-prose font-serif text-[0.92rem] leading-relaxed text-[#d9d1c2]">
                        {selectedItemMeta.description}
                      </p>
                      <p className="font-mono text-[0.68rem] text-[#968d7f]">
                        <span className="uppercase tracking-[0.12em] text-[#b8ae9c]">
                          Portrait detail:
                        </span>{" "}
                        {selectedItemMeta.visualDetail}
                      </p>
                    </div>
                    {enableSkillChecks &&
                    formatBonusBadges(selectedItemMeta.statBonuses, storyVoices)
                      .length > 0 ? (
                      <div className="flex shrink-0 flex-wrap gap-2">
                        {formatBonusBadges(
                          selectedItemMeta.statBonuses,
                          storyVoices
                        ).map((b) => (
                          <span
                            key={b.stat}
                            style={{ color: b.hex }}
                            className="loom-stamp inline-block border border-[#4f463a] px-2.5 py-0.5 text-[0.7rem] font-semibold"
                          >
                            +{b.delta} {b.label}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <p className="font-serif text-sm italic text-[#8c8579]">
                    Nothing equipped here right now. Choose a compatible item
                    from your Pack below.
                  </p>
                )}

                {compatibleItems.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2">
                    <span className="font-mono text-[0.66rem] uppercase tracking-[0.16em] text-[#8c8579]">
                      {selectedSlotMeta.group === "worn"
                        ? "Wear from Pack:"
                        : `Hold in ${selectedSlotMeta.label}:`}
                    </span>
                    {compatibleItems.map((item) => {
                      const already = equippedSlotByItemId.get(item.id);
                      const isDupName =
                        (itemNameCounts.get(item.name.trim().toLowerCase()) ??
                          0) > 1;
                      const dupTag = isDupName
                        ? formatDuplicateHint(item.visualDetail, 34)
                        : null;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={saving}
                          onClick={() =>
                            void runEquipUpdate({ [selectedSlot]: item.id })
                          }
                          className="inline-flex min-h-[40px] items-center gap-1.5 font-serif text-sm text-[#e8d5ae] underline decoration-[#d9a952]/40 underline-offset-4 transition-colors hover:text-[#faf4e8] hover:decoration-[#d9a952] disabled:opacity-60"
                        >
                          <span>
                            {selectedSlotMeta.group === "worn"
                              ? `Wear ${item.name}`
                              : `Hold ${item.name}`}
                          </span>
                          {dupTag ? (
                            <span className="font-mono text-[0.62rem] text-[#a99e90]">
                              ({dupTag})
                            </span>
                          ) : null}
                          {already ? (
                            <span className="font-mono text-[0.64rem] uppercase text-[#9c9486]">
                              ({already.shortLabel})
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            </div>
          </div>

          {/* TAB 2: EDITORIAL 2-COLUMN PACK & CAST LEDGER */}
          <div
            ref={(el) => {
              panelRefs.current.pack = el;
            }}
            role="tabpanel"
            aria-labelledby={packTabId}
            hidden={activeTab !== "pack"}
            className={`col-start-1 row-start-1 min-w-0 self-start ${
              activeTab === "pack"
                ? "relative z-10 pointer-events-auto"
                : "z-0 pointer-events-none"
            }`}
          >
            <div className="space-y-8">
              {enableSkillChecks ? (
                <section className="grid grid-cols-2 gap-x-8 gap-y-4 border-b border-[#2e2822] pb-6 sm:grid-cols-3 lg:grid-cols-4">
                  {storyVoices.map((voice) => {
                    const meta = getVoiceMeta(storyVoices, voice.id);
                    const base = baseStats[voice.id] ?? voice.startingLevel;
                    const gear = gearBonuses[voice.id] ?? 0;
                    const total = Math.min(10, base + gear);
                    return (
                      <div key={voice.id} className="space-y-1.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span
                            style={{ color: meta.hex }}
                            className="font-display text-xs font-semibold uppercase tracking-[0.13em]"
                          >
                            {meta.label}
                          </span>
                          <span className="font-mono text-xs tabular-nums text-[#f2ece0]">
                            {total}/10
                          </span>
                        </div>
                        <SegmentedPips
                          color={meta.hex}
                          base={base}
                          bonus={gear}
                          tall
                        />
                      </div>
                    );
                  })}
                </section>
              ) : null}

              <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
                {/* Left: Unboxed Hairline Inventory Ledger */}
                <section className="min-w-0 space-y-3">
                  <h2 className="font-mono text-[0.7rem] uppercase tracking-[0.2em] text-[#a99e90]">
                    Inventory ({items.length})
                  </h2>
                  {items.length > 0 ? (
                    <ul className="divide-y divide-[#2b251f] border-t border-b border-[#2b251f]">
                      {items.map((item) => {
                        const equippedMeta = equippedSlotByItemId.get(item.id);
                        const isHandItem =
                          item.slot === "leftHand" || item.slot === "rightHand";
                        const bonuses = enableSkillChecks
                          ? formatBonusBadges(item.statBonuses, storyVoices)
                          : [];
                        const isDupName =
                          (itemNameCounts.get(item.name.trim().toLowerCase()) ??
                            0) > 1;

                        return (
                          <li
                            key={item.id}
                            className="flex flex-col gap-2 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-5"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-baseline gap-2.5">
                                <span className="font-display text-base font-medium uppercase tracking-[0.06em] text-[#f2ebdc]">
                                  {item.name}
                                </span>
                                {isDupName ? (
                                  <span className="font-mono text-[0.62rem] text-[#8f8679]">
                                    [{formatDuplicateHint(item.visualDetail, 40)}]
                                  </span>
                                ) : null}
                                <span
                                  className={`font-mono text-[0.64rem] uppercase tracking-[0.12em] ${
                                    equippedMeta
                                      ? "text-[#e8be6c]"
                                      : "text-[#7d7468]"
                                  }`}
                                >
                                  {equippedMeta
                                    ? `${equippedMeta.group === "held" ? "Held" : "Worn"} · ${equippedMeta.shortLabel}`
                                    : "In Pack"}
                                </span>
                                {bonuses.map((b) => (
                                  <span
                                    key={b.stat}
                                    style={{ color: b.hex }}
                                    className="font-mono text-[0.64rem] font-semibold uppercase"
                                  >
                                    +{b.delta} {b.shortLabel}
                                  </span>
                                ))}
                              </div>
                              <p className="loom-prose font-serif text-xs leading-relaxed text-[#a99e90]">
                                {item.description}
                              </p>
                            </div>

                            <div className="flex shrink-0 items-center gap-4 self-start">
                              {equippedMeta ? (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() =>
                                    void runEquipUpdate({
                                      [equippedMeta.slot]: null,
                                    })
                                  }
                                  className="min-h-[38px] font-display text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[#eb8f82] hover:text-[#ffd6d0]"
                                >
                                  Stow
                                </button>
                              ) : isHandItem ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() =>
                                      void runEquipUpdate({
                                        rightHand: item.id,
                                      })
                                    }
                                    className="min-h-[38px] font-display text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[#e8d5ae] hover:text-[#faf4e8]"
                                  >
                                    Right
                                  </button>
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() =>
                                      void runEquipUpdate({
                                        leftHand: item.id,
                                      })
                                    }
                                    className="min-h-[38px] font-display text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[#e8d5ae] hover:text-[#faf4e8]"
                                  >
                                    Left
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() =>
                                    void runEquipUpdate({
                                      [item.slot]: item.id,
                                    })
                                  }
                                  className="min-h-[38px] font-display text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[#e8d5ae] hover:text-[#faf4e8]"
                                >
                                  Wear
                                </button>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="font-serif text-sm italic text-[#8c8579]">
                      Nothing carried yet.
                    </p>
                  )}
                </section>

                {/* Right: Open Cast Gallery & Story Flags */}
                <div className="min-w-0 space-y-8">
                  <section className="space-y-3">
                    <h2 className="font-mono text-[0.7rem] uppercase tracking-[0.2em] text-[#a99e90]">
                      Known Faces ({characters.length})
                    </h2>
                    <div className="divide-y divide-[#2b251f] border-t border-b border-[#2b251f]">
                      {characters.map((char) => {
                        const rel = currentNode.stateSnapshot.relationships[
                          char.id
                        ] ?? {
                          score: 0,
                          note: "Unproven",
                        };
                        const thumb =
                          char.portraits.neutral ??
                          Object.values(char.portraits)[0];
                        const voiceTraits = inferCharacterVoiceProfile(char);
                        const castInfo = activeVoiceProvider
                          ? resolveCastVoiceForCharacter({
                              story,
                              characterId: char.id,
                              provider: activeVoiceProvider,
                              model: story.modelConfig.voiceModel,
                              narratorVoiceId: story.modelConfig.narratorVoiceId,
                            })
                          : null;

                        return (
                          <div key={char.id} className="flex gap-4 py-4">
                            <div className="loom-frame-canvas h-20 w-[60px] shrink-0 bg-[#121110]">
                              <div className="h-full w-full overflow-hidden">
                                {thumb ? (
                                  <img
                                    src={thumb}
                                    alt={char.name}
                                    loading="lazy"
                                    className="h-full w-full object-cover object-top"
                                  />
                                ) : null}
                              </div>
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <span
                                  className="truncate font-display text-base font-semibold uppercase tracking-[0.07em]"
                                  style={{ color: char.accentColor }}
                                >
                                  {char.name}
                                </span>
                                <span className="font-mono text-xs font-semibold text-[#d9a952]">
                                  {rel.score > 0 ? `+${rel.score}` : rel.score}
                                </span>
                              </div>
                              <p className="font-serif text-xs italic text-[#9c9486]">
                                {char.role}
                              </p>
                              <p className="mt-1 line-clamp-2 font-serif text-[0.82rem] leading-snug text-[#d4cdbe]">
                                {rel.note || char.bio}
                              </p>

                              {activeVoiceProvider && castInfo ? (
                                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-[#26201b] pt-2">
                                  <span className="font-mono text-[0.64rem] uppercase tracking-[0.12em] text-[#8c8579]">
                                    {voiceTraits.gender} · {voiceTraits.age}
                                    {voiceTraits.timbre
                                      ? ` · ${voiceTraits.timbre}`
                                      : ""}
                                  </span>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      aria-label={`Previous voice for ${char.name}`}
                                      disabled={
                                        recastingCharId === char.id ||
                                        castPool.length < 2
                                      }
                                      onClick={() =>
                                        void handleCycleCharacterVoice(
                                          char.id,
                                          castInfo.voiceId,
                                          -1
                                        )
                                      }
                                      className="p-0.5 text-[#9c9486] transition-colors hover:text-[#faf4e8] disabled:opacity-35"
                                    >
                                      <ChevronLeft className="h-3.5 w-3.5" />
                                    </button>
                                    <span className="min-w-[64px] text-center font-mono text-[0.68rem] uppercase tracking-[0.1em] text-[#e9c476]">
                                      {recastingCharId === char.id
                                        ? "Saving..."
                                        : castInfo.voiceLabel}
                                    </span>
                                    <button
                                      type="button"
                                      aria-label={`Next voice for ${char.name}`}
                                      disabled={
                                        recastingCharId === char.id ||
                                        castPool.length < 2
                                      }
                                      onClick={() =>
                                        void handleCycleCharacterVoice(
                                          char.id,
                                          castInfo.voiceId,
                                          1
                                        )
                                      }
                                      className="p-0.5 text-[#9c9486] transition-colors hover:text-[#faf4e8] disabled:opacity-35"
                                    >
                                      <ChevronRight className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      aria-label={
                                        previewCharId === char.id
                                          ? `Stop preview for ${char.name}`
                                          : `Preview voice for ${char.name}`
                                      }
                                      disabled={previewBusyCharId === char.id}
                                      onClick={() =>
                                        void handlePreviewCharacterVoice(
                                          char.id,
                                          char.name,
                                          castInfo.voiceId
                                        )
                                      }
                                      className="ml-1 inline-flex items-center gap-1 font-mono text-[0.62rem] uppercase tracking-[0.12em] text-[#c9a86a] transition-colors hover:text-[#faf4e8] disabled:opacity-40"
                                    >
                                      {previewBusyCharId === char.id ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : previewCharId === char.id ? (
                                        <Square className="h-2.5 w-2.5 fill-current" />
                                      ) : (
                                        <Volume2 className="h-3 w-3" />
                                      )}
                                      <span>
                                        {previewCharId === char.id
                                          ? "Stop"
                                          : "Test"}
                                      </span>
                                    </button>
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {flags.length > 0 ? (
                    <section className="space-y-2.5">
                      <h2 className="font-mono text-[0.7rem] uppercase tracking-[0.2em] text-[#a99e90]">
                        Story Flags
                      </h2>
                      <div className="flex flex-wrap gap-x-4 gap-y-1.5 font-mono text-[0.68rem] text-[#8c8579]">
                        {flags.map(([key, value]) => (
                          <span key={key}>
                            {key}
                            <span className="text-[#c8bfb0]">
                              ={String(value)}
                            </span>
                          </span>
                        ))}
                      </div>
                    </section>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
