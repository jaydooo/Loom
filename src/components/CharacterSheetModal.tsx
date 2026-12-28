"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Loader2, Paintbrush, Pencil } from "lucide-react";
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
import { ATTRIBUTE_META } from "@/lib/game/theme-styles";
import type {
  EquipmentSlot,
  EquippedLoadout,
  InnerVoiceStat,
  ProtagonistProfile,
  Story,
  StoryNode,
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
  }) => Promise<void>;
  onRepaintProtagonist: () => Promise<void>;
  repainting: boolean;
}

type SheetTab = "paperdoll" | "pack";

function formatBonusBadges(
  bonuses?: Partial<Record<InnerVoiceStat, number>>
): Array<{ stat: InnerVoiceStat; label: string; delta: number }> {
  if (!bonuses) return [];
  const out: Array<{ stat: InnerVoiceStat; label: string; delta: number }> = [];
  for (const stat of ["insight", "psyche", "resolve", "clout"] as const) {
    const val = bonuses[stat];
    if (val && val > 0) {
      out.push({ stat, label: ATTRIBUTE_META[stat].label, delta: val });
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
}: CharacterSheetModalProps) {
  const [activeTab, setActiveTab] = useState<SheetTab>("paperdoll");
  const [selectedSlot, setSelectedSlot] = useState<EquipmentSlot>("outerwear");
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editingLook, setEditingLook] = useState(false);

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
  const { equipped, itemCatalog, conditionNote, allOwnedItems } = useMemo(
    () => resolveCharacterLoadout(story, currentNode.stateSnapshot),
    [story, currentNode.stateSnapshot]
  );
  const currentSignature = useMemo(
    () => computeLoadoutSignature(protagonist, equipped, conditionNote),
    [protagonist, equipped, conditionNote]
  );
  const baseStats = useMemo(
    () => normalizeStats(currentNode.stateSnapshot.stats),
    [currentNode.stateSnapshot.stats]
  );
  const gearBonuses = useMemo(
    () => getGearStatBonuses(equipped, itemCatalog),
    [equipped, itemCatalog]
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

  // Auto-paint once on first open when using a live image provider without a saved body portrait.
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

  const equippedSlotByItem = useMemo(() => {
    const map = new Map<string, EquipmentSlotMeta>();
    for (const slotMeta of EQUIPMENT_SLOTS) {
      const itemName = equipped[slotMeta.slot];
      if (itemName) map.set(itemName, slotMeta);
    }
    return map;
  }, [equipped]);

  const selectedSlotMeta =
    EQUIPMENT_SLOTS.find((s) => s.slot === selectedSlot) ?? EQUIPMENT_SLOTS[1];
  const selectedItemName = equipped[selectedSlot] ?? null;
  const selectedItemMeta = selectedItemName
    ? (itemCatalog[selectedItemName] ?? inferItemMeta(selectedItemName))
    : null;

  const compatibleItems = useMemo(() => {
    return allOwnedItems.filter((name) => {
      if (name === selectedItemName) return false;
      const meta = itemCatalog[name] ?? inferItemMeta(name);
      return canEquipInSlot(meta, selectedSlot);
    });
  }, [allOwnedItems, itemCatalog, selectedItemName, selectedSlot]);

  const runEquipUpdate = async (patch: Partial<EquippedLoadout>) => {
    setSaving(true);
    setActionError(null);
    try {
      await onUpdateCharacter({ equipped: patch });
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

  const renderSlotButton = (meta: EquipmentSlotMeta) => {
    const itemName = equipped[meta.slot];
    const itemMeta = itemName
      ? (itemCatalog[itemName] ?? inferItemMeta(itemName))
      : null;
    const isSelected = selectedSlot === meta.slot;
    const bonuses = enableSkillChecks
      ? formatBonusBadges(itemMeta?.statBonuses)
      : [];

    return (
      <button
        key={meta.slot}
        type="button"
        onClick={() => setSelectedSlot(meta.slot)}
        aria-pressed={isSelected}
        className={`flex min-h-[54px] w-full flex-col justify-between border px-3 py-2 text-left transition-colors ${
          isSelected
            ? "border-[#c95d43] bg-[#211715]"
            : "border-[#2a2622] bg-[#161412] hover:border-[#6e685f]"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-sans text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#8c8579]">
            {meta.label}
          </span>
          {bonuses.length > 0 ? (
            <span
              className={`font-sans text-[9.5px] font-bold tracking-[0.06em] ${ATTRIBUTE_META[bonuses[0].stat].text}`}
            >
              +{bonuses[0].delta} {bonuses[0].label.slice(0, 3)}
            </span>
          ) : null}
        </div>
        <div
          className={`mt-1 line-clamp-2 font-serif text-[13.5px] leading-snug ${
            itemName ? "text-[#efe8d8]" : "italic text-[#6f685f]"
          }`}
        >
          {itemName ?? meta.emptyText}
        </div>
      </button>
    );
  };

  const wornSlots = EQUIPMENT_SLOTS.filter((s) => s.group === "worn");
  const heldSlots = EQUIPMENT_SLOTS.filter((s) => s.group === "held");

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={protagonist.name}
      subtitle={`${protagonist.archetype} · Turn ${currentNode.stateSnapshot.turn} — ${currentNode.sceneTitle}`}
      maxWidthClass="max-w-4xl"
    >
      <div className="space-y-4">
        {/* Accessible single-row tab strip */}
        <div
          role="tablist"
          aria-label="Character sheet sections"
          className="flex items-center gap-1 overflow-x-auto border-b border-[#2a2622]"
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
            className="relative flex-none px-2.5 py-2.5 font-sans text-[10px] font-bold uppercase tracking-[0.09em] text-[#8c8579] transition-colors hover:text-[#ebe4d6] aria-selected:text-[#f5f0e5] after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:border-b-2 after:border-[#c95d43] after:opacity-0 aria-selected:after:opacity-100 sm:px-3.5 sm:text-[10.5px] sm:tracking-[0.16em]"
          >
            Character &amp; Gear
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
            className="relative flex-none px-2.5 py-2.5 font-sans text-[10px] font-bold uppercase tracking-[0.09em] text-[#8c8579] transition-colors hover:text-[#ebe4d6] aria-selected:text-[#f5f0e5] after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:border-b-2 after:border-[#c95d43] after:opacity-0 aria-selected:after:opacity-100 sm:px-3.5 sm:text-[10.5px] sm:tracking-[0.16em]"
          >
            Pack &amp; Dossiers ({allOwnedItems.length})
          </button>
        </div>

        {actionError ? (
          <div className="border border-[#d05147]/60 bg-[#231413] px-3 py-2 font-serif text-xs text-[#f0bdb8]">
            {actionError}
          </div>
        ) : null}

        {/* Both panels share a single grid cell so hidden="until-found" adds zero layout gap; pointer-events-none + z-index prevents inactive panel from intercepting clicks */}
        <div className="grid items-start">
          {/* TAB 1: PAPER-DOLL CHARACTER & GEAR */}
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
            <div className="space-y-4 pt-1">
              {/* Mobile layout (<768px): portrait first, then 2-column slot grid */}
              <div className="space-y-4 md:hidden">
                <div className="mx-auto max-w-[228px] space-y-2.5">
                  <div className="loom-oil-frame relative aspect-[3/4] w-full overflow-hidden bg-[#121110]">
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
                  <p className="text-center font-serif text-xs italic leading-snug text-[#a99e90]">
                    {conditionNote}
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingLook((v) => !v)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#342f29] bg-[#171513] px-3 font-sans text-[10px] font-bold uppercase tracking-[0.14em] text-[#dcd5c7] hover:border-[#6e685f]"
                    >
                      <Pencil className="h-3 w-3" />
                      {editingLook ? "Close Edit" : "Edit Look"}
                    </button>
                    {!isMockImages ? (
                      <button
                        type="button"
                        disabled={repainting}
                        onClick={() => void onRepaintProtagonist()}
                        className={`inline-flex min-h-[38px] items-center gap-1.5 border px-3 font-sans text-[10px] font-bold uppercase tracking-[0.14em] disabled:opacity-60 ${
                          needsRepaint
                            ? "border-[#d9a952] bg-[#2a2216] text-[#f3dba3]"
                            : "border-[#342f29] bg-[#171513] text-[#dcd5c7]"
                        }`}
                      >
                        <Paintbrush className="h-3 w-3" />
                        {repainting
                          ? "Painting..."
                          : needsRepaint
                            ? "Repaint for New Gear"
                            : "Repaint"}
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {EQUIPMENT_SLOTS.map(renderSlotButton)}
                </div>
              </div>

              {/* Tablet & Desktop layout (>=768px): 2-col at md, iconic 3-col paper doll at lg */}
              <div className="hidden gap-4 md:grid md:grid-cols-[240px_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_242px_minmax(0,1fr)] lg:items-start">
                {/* Left column (lg): Worn attire slots */}
                <div className="hidden space-y-2.5 lg:block">
                  <div className="font-sans text-[9.5px] font-bold uppercase tracking-[0.2em] text-[#8c8579]">
                    Worn Attire
                  </div>
                  {wornSlots.map(renderSlotButton)}
                </div>

                {/* Center column (lg) / Left column (md): Full-body oil portrait */}
                <div className="space-y-2">
                  <div className="loom-oil-frame relative mx-auto aspect-[3/4] w-full max-w-[242px] overflow-hidden bg-[#121110]">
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
                        <span className="inline-flex items-center gap-1.5 font-sans text-[10px] font-bold uppercase tracking-[0.16em] text-[#f3dba3]">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Repainting
                        </span>
                      </div>
                    ) : null}
                  </div>
                  <div className="border-t border-[#2a2622] pt-2 text-center">
                    <p className="font-serif text-xs italic leading-snug text-[#a99e90]">
                      {conditionNote}
                    </p>
                    <p className="mt-1 line-clamp-2 font-serif text-[11.5px] leading-snug text-[#7d766b]">
                      {protagonist.appearance}
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingLook((v) => !v)}
                      className="inline-flex items-center gap-1.5 border border-[#342f29] bg-[#171513] px-2.5 py-1.5 font-sans text-[9.5px] font-bold uppercase tracking-[0.14em] text-[#dcd5c7] transition-colors hover:border-[#6e685f]"
                    >
                      <Pencil className="h-3 w-3" />
                      {editingLook ? "Close Edit" : "Edit Look"}
                    </button>
                    {!isMockImages ? (
                      <button
                        type="button"
                        disabled={repainting}
                        onClick={() => void onRepaintProtagonist()}
                        className={`inline-flex items-center gap-1.5 border px-2.5 py-1.5 font-sans text-[9.5px] font-bold uppercase tracking-[0.14em] transition-colors disabled:opacity-60 ${
                          needsRepaint
                            ? "border-[#d9a952] bg-[#2a2216] text-[#f3dba3] hover:bg-[#3a2f1e]"
                            : "border-[#342f29] bg-[#171513] text-[#dcd5c7] hover:border-[#6e685f]"
                        }`}
                      >
                        <Paintbrush className="h-3 w-3" />
                        {repainting
                          ? "Painting..."
                          : needsRepaint
                            ? "Repaint for New Gear"
                            : "Repaint"}
                      </button>
                    ) : (
                      <span className="inline-flex items-center px-1.5 font-sans text-[9px] uppercase tracking-[0.12em] text-[#756e64]">
                        Demo oil canvas
                      </span>
                    )}
                  </div>
                </div>

                {/* Right column: Held items + Core Faculties (lg) OR all 6 slots (md) */}
                <div className="space-y-4">
                  {/* Tablet-only stacked worn slots */}
                  <div className="space-y-2 lg:hidden">
                    <div className="font-sans text-[9.5px] font-bold uppercase tracking-[0.2em] text-[#8c8579]">
                      Worn Attire
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {wornSlots.map(renderSlotButton)}
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="font-sans text-[9.5px] font-bold uppercase tracking-[0.2em] text-[#8c8579]">
                      Held in Hands
                    </div>
                    {heldSlots.map(renderSlotButton)}
                  </div>

                  <div className="border border-[#2a2622] bg-[#141311] p-3">
                    <div className="font-sans text-[9.5px] font-bold uppercase tracking-[0.18em] text-[#8c8579]">
                      {enableSkillChecks ? "Core Faculties" : "Bearing"}
                    </div>
                    {enableSkillChecks ? (
                      <div className="mt-2.5 space-y-2">
                        {(["insight", "psyche", "resolve", "clout"] as const).map(
                          (stat) => {
                            const meta = ATTRIBUTE_META[stat];
                            const base = baseStats[stat];
                            const gear = gearBonuses[stat];
                            const effective = Math.min(10, base + gear);
                            return (
                              <div key={stat} className="space-y-1">
                                <div className="flex items-baseline justify-between font-sans text-[10px] font-bold uppercase tracking-[0.12em]">
                                  <span className={meta.text}>{meta.label}</span>
                                  <span className="tabular-nums text-[#ebe4d6]">
                                    {base}
                                    {gear > 0 ? (
                                      <span className="ml-1 text-[#d9a952]">
                                        +{gear}
                                      </span>
                                    ) : null}
                                  </span>
                                </div>
                                <div className="h-[3px] w-full bg-[#2a2622]">
                                  <div
                                    className={`h-full ${meta.bar}`}
                                    style={{ width: `${effective * 10}%` }}
                                  />
                                </div>
                              </div>
                            );
                          }
                        )}
                      </div>
                    ) : (
                      <p className="mt-2 font-serif text-xs italic leading-relaxed text-[#9c9486]">
                        Narrative-Only Mode. Your appearance, attire, and held
                        items shape how the chronicle responds to you.
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Inline Edit Look form */}
              {editingLook ? (
                <form
                  onSubmit={(e) => void handleSaveLook(e)}
                  className="space-y-3 border border-[#3a332b] bg-[#161412] p-3.5"
                >
                  <div className="font-sans text-[10px] font-bold uppercase tracking-[0.18em] text-[#d9a952]">
                    Edit Character Appearance
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block space-y-1 text-xs">
                      <span className="text-[#8c8579]">Name</span>
                      <input
                        type="text"
                        required
                        maxLength={80}
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        className="w-full border border-[#342f29] bg-[#0f0e0d] px-3 py-1.5 text-sm text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
                      />
                    </label>
                    <label className="block space-y-1 text-xs">
                      <span className="text-[#8c8579]">Archetype / Role</span>
                      <input
                        type="text"
                        required
                        maxLength={100}
                        value={draftArchetype}
                        onChange={(e) => setDraftArchetype(e.target.value)}
                        className="w-full border border-[#342f29] bg-[#0f0e0d] px-3 py-1.5 text-sm text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
                      />
                    </label>
                  </div>
                  <label className="block space-y-1 text-xs">
                    <span className="text-[#8c8579]">
                      Physical Appearance (guides narration &amp; live repainting)
                    </span>
                    <textarea
                      rows={2}
                      required
                      minLength={4}
                      maxLength={400}
                      value={draftAppearance}
                      onChange={(e) => setDraftAppearance(e.target.value)}
                      className="w-full border border-[#342f29] bg-[#0f0e0d] px-3 py-1.5 font-serif text-sm text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
                    />
                  </label>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDraftName(protagonist.name);
                        setDraftArchetype(protagonist.archetype);
                        setDraftAppearance(protagonist.appearance);
                        setEditingLook(false);
                      }}
                      className="border border-[#342f29] px-3 py-1.5 font-sans text-[10px] font-bold uppercase tracking-[0.14em] text-[#9c9486] hover:text-[#f2ece0]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="bg-[#8e3226] px-4 py-1.5 font-sans text-[10px] font-bold uppercase tracking-[0.16em] text-[#f5f0e5] hover:bg-[#a83b2d] disabled:opacity-60"
                    >
                      {saving ? "Saving..." : "Save Look"}
                    </button>
                  </div>
                </form>
              ) : null}

              {/* Selected Slot Inspector & Quick Swap Panel */}
              <section
                aria-label={`${selectedSlotMeta.label} details`}
                className="space-y-3 border border-[#2a2622] bg-[#161412] p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-sans text-[9.5px] font-bold uppercase tracking-[0.18em] text-[#d9a952]">
                      {selectedSlotMeta.label} Slot
                    </div>
                    <h2 className="mt-0.5 font-serif text-lg font-semibold text-[#efe8d8]">
                      {selectedItemName ?? selectedSlotMeta.emptyText}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(selectedSlot === "leftHand" ||
                      selectedSlot === "rightHand") &&
                    (equipped.leftHand || equipped.rightHand) ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          void runEquipUpdate({
                            leftHand: equipped.rightHand ?? null,
                            rightHand: equipped.leftHand ?? null,
                          })
                        }
                        className="inline-flex min-h-[36px] items-center gap-1.5 border border-[#342f29] bg-[#100f0e] px-2.5 font-sans text-[9.5px] font-bold uppercase tracking-[0.14em] text-[#dcd5c7] hover:border-[#6e685f] disabled:opacity-60"
                      >
                        <ArrowLeftRight className="h-3 w-3" />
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
                        className="min-h-[36px] border border-[#6e3d35] bg-[#211514] px-3 font-sans text-[9.5px] font-bold uppercase tracking-[0.14em] text-[#f0bdb8] hover:border-[#c95d43] disabled:opacity-60"
                      >
                        Unequip / Stow
                      </button>
                    ) : null}
                  </div>
                </div>

                {selectedItemMeta ? (
                  <div className="space-y-1.5">
                    <p className="font-serif text-[14px] leading-relaxed text-[#d4cdbe]">
                      {selectedItemMeta.description}
                    </p>
                    <p className="font-sans text-[10px] tracking-[0.04em] text-[#8c8579]">
                      <span className="uppercase tracking-[0.12em]">
                        Visible on portrait:
                      </span>{" "}
                      {selectedItemMeta.visualDetail}
                    </p>
                    {enableSkillChecks &&
                    formatBonusBadges(selectedItemMeta.statBonuses).length >
                      0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {formatBonusBadges(selectedItemMeta.statBonuses).map(
                          (b) => (
                            <span
                              key={b.stat}
                              className={`border border-[#342f29] bg-[#100f0e] px-2 py-0.5 font-sans text-[9.5px] font-bold uppercase tracking-[0.12em] ${ATTRIBUTE_META[b.stat].text}`}
                            >
                              +{b.delta} {b.label} on checks
                            </span>
                          )
                        )}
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
                  <div className="space-y-1.5 border-t border-[#2a2622] pt-2.5">
                    <div className="font-sans text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#8c8579]">
                      {selectedSlotMeta.group === "worn"
                        ? "Wear from Pack"
                        : `Hold in ${selectedSlotMeta.label}`}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {compatibleItems.map((name) => {
                        const already = equippedSlotByItem.get(name);
                        return (
                          <button
                            key={name}
                            type="button"
                            disabled={saving}
                            onClick={() =>
                              void runEquipUpdate({ [selectedSlot]: name })
                            }
                            className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#342f29] bg-[#100f0e] px-3 py-1 font-serif text-sm text-[#e6d5b2] transition-colors hover:border-[#d9a952] disabled:opacity-60"
                          >
                            <span>
                              {selectedSlotMeta.group === "worn"
                                ? `Wear ${name}`
                                : `Hold ${name}`}
                            </span>
                            {already ? (
                              <span className="font-sans text-[9px] uppercase tracking-[0.1em] text-[#8c8579]">
                                ({already.shortLabel})
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </section>
            </div>
          </div>

          {/* TAB 2: PACK, STATS & DOSSIERS */}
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
            <div className="space-y-6 pt-1">
              {enableSkillChecks ? (
                <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {(["insight", "psyche", "resolve", "clout"] as const).map(
                    (stat) => {
                      const meta = ATTRIBUTE_META[stat];
                      const base = baseStats[stat];
                      const gear = gearBonuses[stat];
                      const total = Math.min(10, base + gear);
                      return (
                        <div
                          key={stat}
                          className="border border-[#2a2622] bg-[#171513] p-3"
                        >
                          <div className="flex flex-col gap-0.5 font-sans text-[10px] font-bold uppercase tracking-[0.14em] sm:flex-row sm:items-center sm:justify-between">
                            <span className={meta.text}>{meta.label}</span>
                            <span className="tabular-nums text-[#ebe4d6]">
                              {total}/10
                            </span>
                          </div>
                          <div className="mt-1 font-mono text-[10px] text-[#8c8579]">
                            Base {base}
                            {gear > 0 ? ` + Gear ${gear}` : ""}
                          </div>
                          <div className="mt-2 h-1.5 bg-[#2a2622]">
                            <div
                              className={`h-full ${meta.bar}`}
                              style={{ width: `${total * 10}%` }}
                            />
                          </div>
                        </div>
                      );
                    }
                  )}
                </section>
              ) : (
                <section className="border border-[#2a2622] bg-[#171513] px-3.5 py-2.5 font-serif text-sm italic text-[#9c9486]">
                  Narrative-Only Mode — dice checks disabled. Toggle anytime in
                  Settings.
                </section>
              )}

              <section className="space-y-2.5">
                <h2 className="font-sans text-[10px] font-bold uppercase tracking-[0.18em] text-[#8c8579]">
                  Pack &amp; Equipped Gear ({allOwnedItems.length})
                </h2>
                {allOwnedItems.length > 0 ? (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {allOwnedItems.map((itemName) => {
                      const meta = itemCatalog[itemName] ?? inferItemMeta(itemName);
                      const equippedMeta = equippedSlotByItem.get(itemName);
                      const isHandItem =
                        meta.slot === "leftHand" || meta.slot === "rightHand";
                      const bonuses = enableSkillChecks
                        ? formatBonusBadges(meta.statBonuses)
                        : [];

                      return (
                        <div
                          key={itemName}
                          className="flex flex-col justify-between gap-2 border border-[#2a2622] bg-[#171513] p-3"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="font-serif text-[15px] font-semibold text-[#efe8d8]">
                                {itemName}
                              </span>
                              <span
                                className={`border px-1.5 py-0.5 font-sans text-[9px] font-bold uppercase tracking-[0.12em] ${
                                  equippedMeta
                                    ? "border-[#d9a952]/50 bg-[#261f14] text-[#f3dba3]"
                                    : "border-[#2e2a25] bg-[#100f0e] text-[#8c8579]"
                                }`}
                              >
                                {equippedMeta
                                  ? `${equippedMeta.group === "held" ? "HELD" : "WORN"}: ${equippedMeta.shortLabel}`
                                  : "IN PACK"}
                              </span>
                            </div>
                            <p className="font-serif text-[12.5px] leading-snug text-[#a99e90]">
                              {meta.description}
                            </p>
                            {bonuses.length > 0 ? (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {bonuses.map((b) => (
                                  <span
                                    key={b.stat}
                                    className={`font-sans text-[9.5px] font-bold uppercase tracking-[0.1em] ${ATTRIBUTE_META[b.stat].text}`}
                                  >
                                    +{b.delta} {b.label}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {equippedMeta ? (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() =>
                                  void runEquipUpdate({
                                    [equippedMeta.slot]: null,
                                  })
                                }
                                className="min-h-[32px] border border-[#6e3d35] px-2.5 font-sans text-[9.5px] font-bold uppercase tracking-[0.12em] text-[#f0bdb8] hover:border-[#c95d43]"
                              >
                                Stow
                              </button>
                            ) : isHandItem ? (
                              <>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() =>
                                    void runEquipUpdate({ rightHand: itemName })
                                  }
                                  className="min-h-[32px] border border-[#342f29] bg-[#100f0e] px-2.5 font-sans text-[9.5px] font-bold uppercase tracking-[0.12em] text-[#e6d5b2] hover:border-[#d9a952]"
                                >
                                  Hold Right
                                </button>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() =>
                                    void runEquipUpdate({ leftHand: itemName })
                                  }
                                  className="min-h-[32px] border border-[#342f29] bg-[#100f0e] px-2.5 font-sans text-[9.5px] font-bold uppercase tracking-[0.12em] text-[#e6d5b2] hover:border-[#d9a952]"
                                >
                                  Hold Left
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() =>
                                  void runEquipUpdate({ [meta.slot]: itemName })
                                }
                                className="min-h-[32px] border border-[#342f29] bg-[#100f0e] px-2.5 font-sans text-[9.5px] font-bold uppercase tracking-[0.12em] text-[#e6d5b2] hover:border-[#d9a952]"
                              >
                                Wear ({meta.slot})
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="font-serif text-sm italic text-[#8c8579]">
                    Nothing carried yet.
                  </p>
                )}
              </section>

              <section className="space-y-2.5">
                <h2 className="font-sans text-[10px] font-bold uppercase tracking-[0.18em] text-[#8c8579]">
                  Known Faces ({characters.length})
                </h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  {characters.map((char) => {
                    const rel = currentNode.stateSnapshot.relationships[
                      char.id
                    ] ?? {
                      score: 0,
                      note: "Unproven",
                    };
                    const thumb =
                      char.portraits.neutral ?? Object.values(char.portraits)[0];

                    return (
                      <div
                        key={char.id}
                        className="flex gap-3 border border-[#2a2622] bg-[#171513] p-2.5"
                      >
                        <div className="loom-oil-frame h-20 w-[60px] shrink-0 overflow-hidden bg-[#121110]">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={char.name}
                              loading="lazy"
                              className="h-full w-full object-cover object-top"
                            />
                          ) : null}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span
                              className="truncate font-sans text-[11px] font-extrabold uppercase tracking-[0.08em]"
                              style={{ color: char.accentColor }}
                            >
                              {char.name}
                            </span>
                            <span className="font-mono text-[11px] text-[#d9a952]">
                              {rel.score > 0 ? `+${rel.score}` : rel.score}
                            </span>
                          </div>
                          <p className="font-sans text-[10px] uppercase tracking-[0.08em] text-[#8c8579]">
                            {char.role}
                          </p>
                          <p className="mt-1 line-clamp-2 font-serif text-[13px] leading-snug text-[#d4cdbe]">
                            {rel.note || char.bio}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {flags.length > 0 ? (
                <section className="space-y-2">
                  <h2 className="font-sans text-[10px] font-bold uppercase tracking-[0.18em] text-[#8c8579]">
                    Case Flags
                  </h2>
                  <div className="flex flex-wrap gap-1.5">
                    {flags.map(([key, value]) => (
                      <span
                        key={key}
                        className="border border-[#2a2622] bg-[#100f0e] px-2 py-0.5 font-mono text-[10.5px] text-[#9c9486]"
                      >
                        {key}={String(value)}
                      </span>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
