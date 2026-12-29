"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { buildProviderKeyHeaders, loadStoredApiKeys } from "@/lib/client-keys";
import {
  IMAGE_PROVIDERS,
  STORY_PRESETS,
  TEXT_PROVIDERS,
  getImageProviderMeta,
  getTextProviderMeta,
  getVoiceProviderMeta,
} from "@/lib/game/model-catalog";
import {
  EQUIPMENT_SLOTS,
  buildDefaultLoadoutForPreset,
  buildDefaultProtagonist,
} from "@/lib/game/protagonist";
import { DEFAULT_WORLD_TONE_DIALS } from "@/lib/game/state-engine";
import {
  VOICE_PALETTE,
  buildDemoVoicesForPreset,
  slugifyVoiceId,
} from "@/lib/game/voices";
import type {
  CastMode,
  EquipmentSlot,
  EquippedLoadout,
  ImageProviderId,
  ModelConfig,
  ServerStatus,
  SessionZeroMessage,
  StartingRelationship,
  StoryBlueprint,
  StoryVoice,
  TextProviderId,
  VoiceProviderId,
  WorldDarkness,
  WorldOpeningStyle,
  WorldPacing,
  WorldProseStyle,
  WorldToneDials,
} from "@/lib/game/types";
import { ModalDialog } from "./ModalDialog";

const TITLE_CANVAS_URL = "/demo-art/title-canvas.jpg";
const DEFAULT_ART_STYLE =
  "Expressive impasto oil-on-canvas painting, heavy palette-knife brushwork, rich atmospheric lighting, painterly character portraits";
const VOICE_POINT_BUDGET = 24;

type FolioTab = "world" | "character" | "voices" | "cast" | "chat";

const ARCHETYPE_CHIPS = [
  "Investigator",
  "Fixer",
  "Archivist",
  "Drifter",
  "Occultist",
  "Envoy",
  "Ghost Runner",
];

const FLAW_CHIPS = [
  "Haunted Past",
  "Blood Debt",
  "Can't Walk Away",
  "Paranoid",
  "Hiding a Secret",
  "Self-Destructive",
];

const PACING_OPTIONS: Array<{ value: WorldPacing; label: string }> = [
  { value: "slow-burn", label: "Slow Burn" },
  { value: "balanced", label: "Balanced" },
  { value: "tight-thriller", label: "Tight Thriller" },
];

const DARKNESS_OPTIONS: Array<{ value: WorldDarkness; label: string }> = [
  { value: "grounded", label: "Grounded" },
  { value: "gritty-noir", label: "Gritty Noir" },
  { value: "bleak", label: "Bleak" },
  { value: "mature-unfiltered", label: "Unfiltered" },
];

const PROSE_OPTIONS: Array<{ value: WorldProseStyle; label: string }> = [
  { value: "literary-disco", label: "Literary Disco" },
  { value: "cinematic", label: "Cinematic" },
  { value: "spare-pulp", label: "Spare Pulp" },
  { value: "poetic", label: "Poetic" },
];

const OPENING_OPTIONS: Array<{ value: WorldOpeningStyle; label: string }> = [
  { value: "in-media-res", label: "In Media Res" },
  { value: "quiet-arrival", label: "Quiet Arrival" },
  { value: "interrogation", label: "Interrogation" },
  { value: "waking-lost", label: "Waking Lost" },
];

const RELATIONSHIP_OPTIONS: Array<{
  value: StartingRelationship;
  label: string;
  color: string;
}> = [
  { value: "devoted", label: "Devoted", color: "#88c999" },
  { value: "ally", label: "Ally", color: "#9ec084" },
  { value: "stranger", label: "Stranger", color: "#a99e90" },
  { value: "complicated", label: "Complicated", color: "#d9a952" },
  { value: "rival", label: "Rival", color: "#e06a61" },
];

const STARTER_GM_SPARKS = [
  "Pitch a gritty twist for the opening scene",
  "Flesh out my character, flaw & all 6 gear slots",
  "Invent bespoke Disco-style inner voices",
  "Keep the cast mysterious (GM auto) and sharpen the tone",
];

function buildStarterVoices(): StoryVoice[] {
  return [
    {
      id: "sharp-eye",
      name: "Sharp Eye",
      persona: "Reads contradictions, worn hinges, and what people hide behind their cuffs.",
      color: "#5cb6d4",
      startingLevel: 5,
    },
    {
      id: "inland-echo",
      name: "Inland Echo",
      persona: "Listens for ghosts, memory flashes, and the wrong silence inside a room.",
      color: "#a578d6",
      startingLevel: 5,
    },
    {
      id: "iron-nerve",
      name: "Iron Nerve",
      persona: "Keeps your pulse level and your voice flat when the room turns hostile.",
      color: "#d05147",
      startingLevel: 4,
    },
    {
      id: "gilded-tongue",
      name: "Gilded Tongue",
      persona: "Turns flattery, rank, and quiet bluffs into leverage before blades appear.",
      color: "#d9a952",
      startingLevel: 4,
    },
  ];
}

function emptyEquipped(): Record<EquipmentSlot, string> {
  return {
    head: "",
    outerwear: "",
    outfit: "",
    accessory: "",
    leftHand: "",
    rightHand: "",
  };
}

function equippedToRecord(
  eq?: Partial<EquippedLoadout>
): Record<EquipmentSlot, string> {
  return {
    head: eq?.head ?? "",
    outerwear: eq?.outerwear ?? "",
    outfit: eq?.outfit ?? "",
    accessory: eq?.accessory ?? "",
    leftHand: eq?.leftHand ?? "",
    rightHand: eq?.rightHand ?? "",
  };
}

function cleanEquippedPayload(
  eq: Record<EquipmentSlot, string>
): Partial<EquippedLoadout> {
  const out: Partial<EquippedLoadout> = {};
  for (const meta of EQUIPMENT_SLOTS) {
    const val = eq[meta.slot]?.trim() ?? "";
    if (val) {
      out[meta.slot] = val;
    }
  }
  return out;
}

function InlineStepper({
  label,
  value,
  onPrev,
  onNext,
}: {
  label: string;
  value: string;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-2">
      <span className="font-mono text-[0.65rem] uppercase tracking-[0.14em] text-[#9c9486]">
        {label}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onPrev}
          aria-label={`Previous ${label}`}
          className="inline-flex min-h-[32px] min-w-[24px] items-center justify-center text-xs text-[#9c9486] transition-colors hover:text-[#d9a952]"
        >
          &#9664;
        </button>
        <span className="min-w-[82px] text-center font-display text-[0.7rem] font-medium uppercase tracking-[0.09em] text-[#f2ebdc]">
          {value}
        </span>
        <button
          type="button"
          onClick={onNext}
          aria-label={`Next ${label}`}
          className="inline-flex min-h-[32px] min-w-[24px] items-center justify-center text-xs text-[#9c9486] transition-colors hover:text-[#d9a952]"
        >
          &#9654;
        </button>
      </div>
    </div>
  );
}

function ToneDialRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (next: T) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
      <span className="w-24 shrink-0 font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#9c9486]">
        {label}
      </span>
      <div className="flex flex-wrap gap-1.5">
        {options.map((opt) => {
          const active = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              aria-pressed={active}
              className={`inline-flex min-h-[34px] items-center border px-3 py-1 font-mono text-[0.67rem] uppercase tracking-[0.11em] transition-colors focus-visible:outline-none ${
                active
                  ? "border-[#d9a952] bg-[#d9a952]/18 font-semibold text-[#faf4e8]"
                  : "border-[#2f2922] bg-[#14110e]/75 text-[#9c9486] hover:border-[#5a4c3b] hover:text-[#e9e0cf]"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface CastDraftItem {
  id: string;
  name: string;
  role: string;
  bio: string;
  visualPrompt: string;
  accentColor: string;
  relationship: StartingRelationship;
}

interface NewStoryModalProps {
  open: boolean;
  onClose: () => void;
  status: ServerStatus | null;
  modelConfig: ModelConfig;
  onChangeModelConfig: (updater: (prev: ModelConfig) => ModelConfig) => void;
  onOpenSettings: () => void;
}

const INITIAL_GM_MESSAGE: SessionZeroMessage = {
  role: "gm",
  text: "Welcome to Session Zero. Tell me the spark of your story—a mood, a twist, a flawed protagonist, or a blank slate—and I'll shape this CRPG folio with you live before Turn 1.",
};

export function NewStoryModal({
  open,
  onClose,
  status,
  modelConfig,
  onChangeModelConfig,
  onOpenSettings,
}: NewStoryModalProps) {
  const router = useRouter();
  const chatEndRef = useRef<HTMLDivElement>(null);

  const [folioTab, setFolioTab] = useState<FolioTab>("world");
  const [selectedSeed, setSelectedSeed] = useState<string>("blank");
  const [updatedTabs, setUpdatedTabs] = useState<Partial<Record<FolioTab, boolean>>>({});

  // World & Tone Dials
  const [title, setTitle] = useState("");
  const [genre, setGenre] = useState("");
  const [premise, setPremise] = useState("");
  const [toneDials, setToneDials] = useState<WorldToneDials>(DEFAULT_WORLD_TONE_DIALS);
  const [openingHook, setOpeningHook] = useState("");
  const [directorNotes, setDirectorNotes] = useState("");
  const [artStyle, setArtStyle] = useState(DEFAULT_ART_STYLE);
  const [locationDraft, setLocationDraft] = useState({
    id: "opening-scene",
    name: "Opening Scene",
    description: "An atmospheric opening room or stretch of street.",
    visualPrompt: "",
    moodColor: "#d9a952",
  });

  // Character & Gear (Tactile CRPG Builder)
  const [protName, setProtName] = useState("");
  const [protArchetype, setProtArchetype] = useState("");
  const [protFlaw, setProtFlaw] = useState("");
  const [protAppearance, setProtAppearance] = useState("");
  const [protVisualPrompt, setProtVisualPrompt] = useState("");
  const [protSecret, setProtSecret] = useState("");
  const [protCondition, setProtCondition] = useState("");
  const [equipped, setEquipped] = useState<Record<EquipmentSlot, string>>(emptyEquipped);

  // Inner Voices (Point-Buy)
  const [voices, setVoices] = useState<StoryVoice[]>(() => buildStarterVoices());

  // Cast & Relationships (Optional — default GM Auto)
  const [castMode, setCastMode] = useState<CastMode>("gm-auto");
  const [castList, setCastList] = useState<CastDraftItem[]>([]);

  // Pre-Play Artwork Previews (reused verbatim on Turn 1)
  const [previewLocationUrl, setPreviewLocationUrl] = useState<string | null>(null);
  const [previewProtagonistUrl, setPreviewProtagonistUrl] = useState<string | null>(null);
  const [paintingKind, setPaintingKind] = useState<"location" | "protagonist" | null>(null);

  // Live Multi-Turn Session Zero GM Chat
  const [messages, setMessages] = useState<SessionZeroMessage[]>([INITIAL_GM_MESSAGE]);
  const [quickReplies, setQuickReplies] = useState<string[]>(STARTER_GM_SPARKS);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);

  // Create state
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
  }, [open]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, chatBusy]);

  const totalVoicePoints = voices.reduce((acc, v) => acc + v.startingLevel, 0);
  const pointsRemaining = VOICE_POINT_BUDGET - totalVoicePoints;

  const markTab = (tab: FolioTab) => {
    setFolioTab(tab);
    setUpdatedTabs((prev) => (prev[tab] ? { ...prev, [tab]: false } : prev));
  };

  const applySeed = (seedId: string) => {
    setSelectedSeed(seedId);
    setPreviewLocationUrl(null);
    setPreviewProtagonistUrl(null);
    setUpdatedTabs({});
    setError(null);
    if (seedId === "blank") {
      setTitle("");
      setGenre("");
      setPremise("");
      setToneDials(DEFAULT_WORLD_TONE_DIALS);
      setOpeningHook("");
      setDirectorNotes("");
      setArtStyle(DEFAULT_ART_STYLE);
      setLocationDraft({
        id: "opening-scene",
        name: "Opening Scene",
        description: "An atmospheric opening room or stretch of street.",
        visualPrompt: "",
        moodColor: "#d9a952",
      });
      setProtName("");
      setProtArchetype("");
      setProtFlaw("");
      setProtAppearance("");
      setProtVisualPrompt("");
      setProtSecret("");
      setProtCondition("");
      setEquipped(emptyEquipped());
      setVoices(buildStarterVoices());
      setCastMode("gm-auto");
      setCastList([]);
      return;
    }

    const preset = STORY_PRESETS.find((p) => p.id === seedId);
    if (!preset) return;
    setTitle(preset.title);
    setGenre(preset.genre);
    setPremise(preset.premise);
    setArtStyle(preset.artStyle);
    const defaultProt = buildDefaultProtagonist(preset.title, preset.genre);
    const defaultLoadout = buildDefaultLoadoutForPreset(preset.title);
    setProtName(defaultProt.name);
    setProtArchetype(defaultProt.archetype);
    setProtAppearance(defaultProt.appearance);
    setProtVisualPrompt(defaultProt.visualPrompt);
    setProtCondition(defaultLoadout.conditionNote);
    setProtFlaw("");
    setProtSecret("");
    setEquipped(equippedToRecord(defaultLoadout.equipped));
    const lower = preset.title.toLowerCase();
    setLocationDraft(
      lower.includes("cinder")
        ? {
            id: "eclipse-gallery",
            name: "The Eclipse Gallery",
            description:
              "Vaulted hall lit by suspended copper lanterns and silent brass ballot urns.",
            visualPrompt:
              "Grand vaulted clockwork palace gallery during an eclipse, impasto oil painting",
            moodColor: "#d9a952",
          }
        : lower.includes("orbital")
          ? {
              id: "observatory-ring",
              name: "Observatory Ring B",
              description:
                "Curved viewport framing Jupiter's amber rim, streaked with condensation.",
              visualPrompt:
                "Dark orbital observatory ring with amber storm glow outside rain-streaked glass, impasto oil painting",
              moodColor: "#5cb6d4",
            }
          : {
              id: "harbor-archive",
              name: "Tide-Locked Harbor Archive",
              description:
                "Salt-timber chart room overlooking a fog-drowned breakwater and the dark beacon.",
              visualPrompt:
                "Dusk fog-choked coastal harbor archive with amber desk lamp and distant lighthouse beam, impasto oil painting",
              moodColor: "#d9a952",
            }
    );
    const presetVoices = buildDemoVoicesForPreset(preset.title);
    // Keep 18-23 points so player can immediately tweak with + / - pips
    setVoices(
      presetVoices.slice(0, 5).map((v, idx) => ({
        ...v,
        startingLevel: idx < 2 ? 5 : 4,
      }))
    );
    setCastMode("gm-auto");
    setCastList([]);
  };

  const buildCurrentBlueprint = (): StoryBlueprint => {
    const cleanedEq = cleanEquippedPayload(equipped);
    const gearItems = Object.values(cleanedEq).filter(
      (v): v is string => typeof v === "string" && v.trim().length > 0
    );
    const fallbackTitle = title.trim() || "Untitled Story";
    const fallbackPremise =
      premise.trim() || "An interactive literary story shaped in Session Zero.";

    return {
      openingHook: openingHook.trim() || fallbackPremise,
      ...(directorNotes.trim() ? { directorNotes: directorNotes.trim() } : {}),
      toneDials,
      castMode,
      location: {
        id: slugifyVoiceId(locationDraft.id || locationDraft.name || "opening-scene"),
        name: locationDraft.name.trim() || `${fallbackTitle} — Opening`,
        description:
          locationDraft.description.trim() || fallbackPremise.slice(0, 180),
        visualPrompt:
          locationDraft.visualPrompt.trim() ||
          locationDraft.description.trim() ||
          `${fallbackTitle} opening backdrop, impasto oil painting`,
        moodColor: /^#[0-9a-fA-F]{6}$/.test(locationDraft.moodColor)
          ? locationDraft.moodColor
          : "#d9a952",
      },
      protagonist: {
        name: protName.trim() || "The Drifter",
        archetype: protArchetype.trim() || "Investigator",
        ...(protFlaw.trim() ? { flaw: protFlaw.trim() } : {}),
        appearance:
          protAppearance.trim() ||
          "Weathered bearing, sharp watchful eyes, worn dark travel attire.",
        visualPrompt:
          protVisualPrompt.trim() ||
          protAppearance.trim() ||
          "Full-body impasto oil-painted portrait",
        conditionNote: protCondition.trim() || "Steady, alert, and watchful.",
        ...(protSecret.trim() ? { goalOrSecret: protSecret.trim() } : {}),
        startingGear: gearItems,
        ...(Object.keys(cleanedEq).length > 0
          ? { startingEquipped: cleanedEq }
          : {}),
      },
      cast:
        castMode === "custom"
          ? castList
              .filter((c) => c.name.trim().length > 0)
              .map((c, idx) => ({
                id: slugifyVoiceId(c.id || c.name || `npc-${idx + 1}`),
                name: c.name.trim(),
                role: c.role.trim() || "Contact",
                bio: c.bio.trim() || "Keeps their real motives close.",
                visualPrompt:
                  c.visualPrompt.trim() ||
                  `${c.name}, ${c.role || "character"}. Impasto oil portrait`,
                accentColor: /^#[0-9a-fA-F]{6}$/.test(c.accentColor)
                  ? c.accentColor
                  : VOICE_PALETTE[idx % VOICE_PALETTE.length],
                relationship: c.relationship,
              }))
          : [],
      voices:
        voices.length > 0
          ? voices.map((v, idx) => ({
              ...v,
              id: slugifyVoiceId(v.id || v.name || `voice-${idx + 1}`),
              name: v.name.trim() || `Voice ${idx + 1}`,
              persona: v.persona.trim() || "Watches closely from inside your head.",
              color: /^#[0-9a-fA-F]{6}$/.test(v.color)
                ? v.color
                : VOICE_PALETTE[idx % VOICE_PALETTE.length],
              startingLevel: Math.max(1, Math.min(8, Math.round(v.startingLevel))),
            }))
          : buildStarterVoices(),
      gmQuestions: [],
      ...(previewProtagonistUrl ? { previewProtagonistUrl } : {}),
      ...(previewLocationUrl ? { previewLocationUrl } : {}),
    };
  };

  const applyBlueprintFromGm = (
    bp: StoryBlueprint,
    suggestions: {
      titleSuggestion: string | null;
      genreSuggestion: string | null;
      premiseSuggestion: string | null;
    }
  ) => {
    const touched: Partial<Record<FolioTab, boolean>> = {};
    if (suggestions.titleSuggestion && !title.trim()) {
      setTitle(suggestions.titleSuggestion);
      touched.world = true;
    }
    if (suggestions.genreSuggestion && !genre.trim()) {
      setGenre(suggestions.genreSuggestion);
      touched.world = true;
    }
    if (suggestions.premiseSuggestion && premise.trim().length < 10) {
      setPremise(suggestions.premiseSuggestion);
      touched.world = true;
    }
    if (bp.openingHook && bp.openingHook !== openingHook) {
      setOpeningHook(bp.openingHook);
      touched.world = true;
    }
    if (bp.directorNotes && bp.directorNotes !== directorNotes) {
      setDirectorNotes(bp.directorNotes);
      touched.world = true;
    }
    if (bp.location) {
      setLocationDraft(bp.location);
    }

    const p = bp.protagonist;
    if (
      p.name !== protName ||
      p.archetype !== protArchetype ||
      (p.flaw ?? "") !== protFlaw ||
      p.appearance !== protAppearance ||
      (p.goalOrSecret ?? "") !== protSecret
    ) {
      touched.character = true;
    }
    setProtName(p.name);
    setProtArchetype(p.archetype);
    setProtFlaw(p.flaw ?? "");
    setProtAppearance(p.appearance);
    setProtVisualPrompt(p.visualPrompt);
    setProtCondition(p.conditionNote);
    if (p.goalOrSecret !== undefined) {
      setProtSecret(p.goalOrSecret);
    }
    if (p.startingEquipped) {
      const nextEq = equippedToRecord(p.startingEquipped);
      const changed = EQUIPMENT_SLOTS.some(
        (m) => (nextEq[m.slot] || "") !== (equipped[m.slot] || "")
      );
      if (changed) {
        setEquipped(nextEq);
        touched.character = true;
      }
    }

    if (bp.voices && bp.voices.length > 0) {
      const prevSig = voices.map((v) => `${v.id}:${v.startingLevel}:${v.name}`).join("|");
      const nextSig = bp.voices.map((v) => `${v.id}:${v.startingLevel}:${v.name}`).join("|");
      if (prevSig !== nextSig) {
        setVoices(bp.voices);
        touched.voices = true;
      }
    }

    if (bp.castMode === "custom" && bp.cast.length > 0) {
      setCastMode("custom");
      setCastList(bp.cast.map((c) => ({ ...c })));
      touched.cast = true;
    } else if (bp.castMode === "gm-auto" && castMode !== "gm-auto") {
      setCastMode("gm-auto");
      touched.cast = true;
    }

    setUpdatedTabs((prev) => ({
      ...prev,
      ...Object.fromEntries(
        Object.entries(touched).filter(([tab]) => tab !== folioTab)
      ),
    }));
  };

  const sendGmMessage = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || chatBusy) return;
    setError(null);
    const nextMessages: SessionZeroMessage[] = [
      ...messages,
      { role: "user", text: clean },
    ];
    setMessages(nextMessages);
    setChatInput("");
    setChatBusy(true);

    try {
      const currentBp = buildCurrentBlueprint();
      const res = await fetch("/api/stories/session-zero", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildProviderKeyHeaders(modelConfig.textProvider, undefined),
        },
        body: JSON.stringify({
          messages: nextMessages.slice(-24),
          title: title.trim(),
          genre: genre.trim(),
          premise: premise.trim(),
          artStyle: artStyle.trim() || DEFAULT_ART_STYLE,
          openingHook: openingHook.trim() || undefined,
          directorNotes: directorNotes.trim() || undefined,
          toneDials,
          castMode,
          protagonistSeed: {
            name: protName.trim() || undefined,
            archetype: protArchetype.trim() || undefined,
            flaw: protFlaw.trim() || undefined,
            appearance: protAppearance.trim() || undefined,
            visualPrompt: protVisualPrompt.trim() || undefined,
            conditionNote: protCondition.trim() || undefined,
            goalOrSecret: protSecret.trim() || undefined,
            startingEquipped: cleanEquippedPayload(equipped),
          },
          castSeeds:
            castMode === "custom"
              ? castList
                  .filter((c) => c.name.trim())
                  .map((c) => ({
                    id: c.id,
                    name: c.name.trim(),
                    role: c.role.trim() || undefined,
                    bio: c.bio.trim() || undefined,
                    visualPrompt: c.visualPrompt.trim() || undefined,
                    accentColor: c.accentColor,
                    relationship: c.relationship,
                  }))
              : undefined,
          customVoices: voices
            .filter((v) => v.name.trim())
            .map((v) => ({
              name: v.name.trim(),
              persona: v.persona.trim() || undefined,
              color: v.color,
              startingLevel: v.startingLevel,
            })),
          existingBlueprint: currentBp,
          modelConfig,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        gmReply?: string;
        quickReplies?: string[];
        patchSummary?: string;
        titleSuggestion?: string | null;
        genreSuggestion?: string | null;
        premiseSuggestion?: string | null;
        blueprint?: StoryBlueprint;
        error?: string;
      };
      if (!res.ok || !data.gmReply || !data.blueprint) {
        throw new Error(data.error || "GM could not answer that turn.");
      }
      setMessages((prev) => [
        ...prev,
        {
          role: "gm",
          text: data.gmReply!,
          patchSummary: data.patchSummary,
        },
      ]);
      if (data.quickReplies && data.quickReplies.length > 0) {
        setQuickReplies(data.quickReplies);
      }
      applyBlueprintFromGm(data.blueprint, {
        titleSuggestion: data.titleSuggestion ?? null,
        genreSuggestion: data.genreSuggestion ?? null,
        premiseSuggestion: data.premiseSuggestion ?? null,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "GM could not answer that turn."
      );
    } finally {
      setChatBusy(false);
    }
  };

  const paintPreview = async (kind: "protagonist" | "location") => {
    setError(null);
    setPaintingKind(kind);
    try {
      const res = await fetch("/api/stories/preview-art", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildProviderKeyHeaders(undefined, modelConfig.imageProvider),
        },
        body: JSON.stringify({
          kind,
          title: title.trim() || "Untitled Story",
          genre: genre.trim() || "Literary Noir",
          artStyle: artStyle.trim() || DEFAULT_ART_STYLE,
          ...(kind === "protagonist"
            ? {
                protagonist: {
                  name: protName.trim() || "The Drifter",
                  archetype: protArchetype.trim() || "Investigator",
                  appearance:
                    protAppearance.trim() ||
                    "Weathered bearing, sharp watchful eyes, worn dark travel attire.",
                  visualPrompt: protVisualPrompt.trim() || undefined,
                  conditionNote: protCondition.trim() || undefined,
                  equipped: cleanEquippedPayload(equipped),
                },
              }
            : {
                location: {
                  id: slugifyVoiceId(
                    locationDraft.id || locationDraft.name || "opening-scene"
                  ),
                  name: locationDraft.name.trim() || title.trim() || "Opening Scene",
                  description:
                    locationDraft.description.trim() ||
                    openingHook.trim() ||
                    premise.trim() ||
                    "An atmospheric opening room.",
                  visualPrompt: locationDraft.visualPrompt.trim() || undefined,
                  moodColor: locationDraft.moodColor,
                  mood: "mysterious",
                },
              }),
          modelConfig,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        url?: string;
        error?: string;
      };
      if (!res.ok || !data.url) {
        throw new Error(data.error || "Could not paint preview artwork.");
      }
      if (kind === "protagonist") {
        setPreviewProtagonistUrl(data.url);
      } else {
        setPreviewLocationUrl(data.url);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not paint preview artwork."
      );
    } finally {
      setPaintingKind(null);
    }
  };

  const handleBeginStory = async () => {
    if (!title.trim()) {
      markTab("world");
      setError("Give your story a title first (or ask the GM to pitch one).");
      return;
    }
    if (!genre.trim()) {
      markTab("world");
      setError("Add a genre or tone (e.g. Coastal Noir, Grimdark Fantasy).");
      return;
    }
    if (premise.trim().length < 10) {
      markTab("world");
      setError("Write at least a sentence for your premise (10+ characters).");
      return;
    }

    setCreating(true);
    setError(null);
    try {
      const bp = buildCurrentBlueprint();
      const res = await fetch("/api/stories", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildProviderKeyHeaders(
            modelConfig.textProvider,
            modelConfig.imageProvider
          ),
        },
        body: JSON.stringify({
          title: title.trim(),
          genre: genre.trim(),
          premise: premise.trim(),
          artStyle: artStyle.trim() || DEFAULT_ART_STYLE,
          openingHook: openingHook.trim() || undefined,
          directorNotes: directorNotes.trim() || undefined,
          toneDials,
          castMode,
          modelConfig,
          customVoices:
            voices.length > 0
              ? voices.map((v) => ({
                  name: v.name.trim(),
                  persona: v.persona.trim() || undefined,
                  color: v.color,
                  startingLevel: v.startingLevel,
                }))
              : undefined,
          blueprint: bp,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        story?: { id: string };
        error?: string;
      };
      if (!res.ok || !data.story) {
        throw new Error(data.error || "Failed to begin story.");
      }
      onClose();
      router.push(`/play/${data.story.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to begin story.");
    } finally {
      setCreating(false);
    }
  };

  const adjustVoiceLevel = (index: number, delta: 1 | -1) => {
    setVoices((prev) => {
      const spent = prev.reduce((sum, v) => sum + v.startingLevel, 0);
      const current = prev[index];
      if (!current) return prev;
      if (delta === 1 && (current.startingLevel >= 8 || spent >= VOICE_POINT_BUDGET)) {
        return prev;
      }
      if (delta === -1 && current.startingLevel <= 1) {
        return prev;
      }
      return prev.map((v, i) =>
        i === index ? { ...v, startingLevel: v.startingLevel + delta } : v
      );
    });
  };

  const balanceVoices = () => {
    setVoices((prev) => {
      if (prev.length === 0) return prev;
      const base = Math.max(1, Math.min(8, Math.floor(VOICE_POINT_BUDGET / prev.length)));
      let extra = VOICE_POINT_BUDGET - base * prev.length;
      return prev.map((v) => {
        const bump = extra > 0 && base < 8 ? 1 : 0;
        if (bump) extra -= 1;
        return { ...v, startingLevel: base + bump };
      });
    });
  };

  const addVoice = () => {
    setVoices((prev) => {
      if (prev.length >= 8) return prev;
      const nextColor = VOICE_PALETTE[prev.length % VOICE_PALETTE.length];
      const nextLevel = pointsRemaining >= 3 ? 3 : Math.max(1, pointsRemaining);
      return [
        ...prev,
        {
          id: `voice-${prev.length + 1}-${Date.now().toString(36).slice(-3)}`,
          name: "New Voice",
          persona: "Speaks when the story leans toward its obsession.",
          color: nextColor,
          startingLevel: nextLevel,
        },
      ];
    });
  };

  const addCastMember = () => {
    setCastMode("custom");
    setCastList((prev) => {
      if (prev.length >= 6) return prev;
      const idx = prev.length;
      return [
        ...prev,
        {
          id: `npc-${idx + 1}-${Date.now().toString(36).slice(-3)}`,
          name: "",
          role: "",
          bio: "",
          visualPrompt: "",
          accentColor: VOICE_PALETTE[idx % VOICE_PALETTE.length],
          relationship: "stranger",
        },
      ];
    });
  };

  const cycleTextProvider = (dir: 1 | -1) => {
    const idx = TEXT_PROVIDERS.findIndex((p) => p.id === modelConfig.textProvider);
    const next =
      TEXT_PROVIDERS[(idx + dir + TEXT_PROVIDERS.length) % TEXT_PROVIDERS.length];
    onChangeModelConfig((prev) => ({
      ...prev,
      textProvider: next.id as TextProviderId,
      textModel: next.models[0]?.id ?? "",
      ...(next.id === "custom"
        ? {
            customBaseUrl:
              prev.customBaseUrl?.trim() || "https://api.refuseless.com/v1",
          }
        : {}),
    }));
  };

  const cycleImageProvider = (dir: 1 | -1) => {
    const idx = IMAGE_PROVIDERS.findIndex((p) => p.id === modelConfig.imageProvider);
    const next =
      IMAGE_PROVIDERS[(idx + dir + IMAGE_PROVIDERS.length) % IMAGE_PROVIDERS.length];
    onChangeModelConfig((prev) => ({
      ...prev,
      imageProvider: next.id as ImageProviderId,
      imageModel: next.models[0]?.id ?? "",
      ...(next.id === "custom"
        ? {
            customBaseUrl:
              prev.customBaseUrl?.trim() || "https://api.refuseless.com/v1",
          }
        : {}),
    }));
  };

  const toggleVoiceQuick = () => {
    onChangeModelConfig((p) => {
      const currentlyOn = p.enableVoiceNarration && p.voiceProvider !== "off";
      if (currentlyOn) {
        return { ...p, enableVoiceNarration: false, voiceProvider: "off" };
      }
      if (p.voiceProvider !== "off") {
        return { ...p, enableVoiceNarration: true };
      }
      const localKeys = loadStoredApiKeys();
      const candidates: Array<Exclude<VoiceProviderId, "off">> = [
        "elevenlabs",
        "fish",
        "deepinfra",
        "google",
      ];
      const matched =
        candidates.find(
          (provider) =>
            Boolean(status?.profileKeys?.[provider]) ||
            Boolean(status?.configuredProviders?.[provider]) ||
            Boolean(localKeys[provider]?.trim())
        ) ?? "elevenlabs";
      const meta = getVoiceProviderMeta(matched);
      return {
        ...p,
        enableVoiceNarration: true,
        voiceProvider: matched,
        voiceModel: meta.models[0]?.id ?? "",
        narratorVoiceId: meta.voices[0]?.id ?? "",
      };
    });
  };

  const equippedCount = EQUIPMENT_SLOTS.filter((s) => equipped[s.slot]?.trim()).length;
  const activeCastCount =
    castMode === "custom" ? castList.filter((c) => c.name.trim()).length : 0;

  const folioTabs: Array<{
    id: FolioTab;
    label: string;
    mobileOnly?: boolean;
    meta?: string;
  }> = [
    { id: "world", label: "World & Dials" },
    {
      id: "character",
      label: "Character & Gear",
      meta: equippedCount > 0 ? `${equippedCount}/6` : undefined,
    },
    {
      id: "voices",
      label: "Inner Voices",
      meta: `${totalVoicePoints}/${VOICE_POINT_BUDGET}`,
    },
    {
      id: "cast",
      label: "Cast",
      meta: castMode === "gm-auto" ? "Auto" : String(activeCastCount),
    },
    {
      id: "chat",
      label: "GM Chat",
      mobileOnly: true,
      meta: messages.length > 1 ? String(messages.length - 1) : undefined,
    },
  ];

  const renderGmChatPanel = (compactHeight = false) => (
    <div className="flex h-full min-h-0 flex-col border border-[#2b251f] bg-[#100e0c]/90">
      <div className="flex items-center justify-between gap-2 border-b border-[#2b251f] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rotate-45 bg-[#d9a952]" aria-hidden="true" />
            <h3 className="font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#faf4e8]">
              Session Zero GM
            </h3>
          </div>
          <p className="truncate font-serif text-[0.72rem] italic text-[#938a7c]">
            Multi-turn chat live-updates your folio
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setMessages([INITIAL_GM_MESSAGE]);
            setQuickReplies(STARTER_GM_SPARKS);
          }}
          className="shrink-0 font-mono text-[0.6rem] uppercase tracking-[0.14em] text-[#8a8174] transition-colors hover:text-[#d9a952]"
        >
          Reset
        </button>
      </div>

      <div
        className={`loom-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 ${
          compactHeight ? "max-h-[380px]" : "max-h-[540px]"
        }`}
      >
        {messages.map((msg, idx) => (
          <div
            key={idx}
            className={`space-y-1.5 ${msg.role === "user" ? "pl-5" : "pr-3"}`}
          >
            <div className="flex items-center gap-2">
              <span
                className={`font-mono text-[0.58rem] uppercase tracking-[0.16em] ${
                  msg.role === "user" ? "text-[#a99e90]" : "text-[#d9a952]"
                }`}
              >
                {msg.role === "user" ? "You" : "Game Master"}
              </span>
            </div>
            <div
              className={`border px-3 py-2.5 font-serif text-[0.86rem] leading-[1.55] ${
                msg.role === "user"
                  ? "border-[#3c342b] bg-[#1a1612] text-[#efe8d8]"
                  : "border-[#2a241d] bg-[#14110e] text-[#dbd2c1]"
              }`}
            >
              {msg.text}
            </div>
            {msg.patchSummary ? (
              <p className="font-mono text-[0.6rem] uppercase tracking-[0.1em] text-[#d9a952]">
                &#10003; Folio updated: {msg.patchSummary}
              </p>
            ) : null}
          </div>
        ))}
        {chatBusy ? (
          <div className="pr-3">
            <p className="font-mono text-[0.62rem] uppercase tracking-[0.14em] text-[#d9a952] animate-pulse">
              GM is shaping your folio...
            </p>
          </div>
        ) : null}
        <div ref={chatEndRef} />
      </div>

      {/* Quick Reply Sparks */}
      {quickReplies.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 border-t border-[#221d18] px-3 py-2.5">
          {quickReplies.slice(0, 4).map((spark) => (
            <button
              key={spark}
              type="button"
              disabled={chatBusy}
              onClick={() => void sendGmMessage(spark)}
              className="border border-[#342c24] bg-[#15120f] px-2.5 py-1 text-left font-serif text-[0.72rem] italic text-[#cbbda4] transition-colors hover:border-[#d9a952] hover:text-[#faf4e8] disabled:opacity-50"
            >
              &ldquo;{spark}&rdquo;
            </button>
          ))}
        </div>
      ) : null}

      {/* Freeform input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendGmMessage(chatInput);
        }}
        className="flex items-end gap-2 border-t border-[#2b251f] bg-[#0d0c0b]/90 p-3"
      >
        <textarea
          rows={2}
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void sendGmMessage(chatInput);
            }
          }}
          placeholder="Ask for a twist, rename, gear change, darker tone, or NPC..."
          className="loom-ink-input min-w-0 flex-1 resize-none py-1 font-serif text-[0.84rem] leading-snug"
        />
        <button
          type="submit"
          disabled={chatBusy || !chatInput.trim()}
          className="inline-flex min-h-[38px] shrink-0 items-center border border-[#d9a952]/70 bg-[#d9a952]/14 px-3 font-mono text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-[#faf4e8] transition-colors hover:bg-[#d9a952]/28 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Send
        </button>
      </form>
    </div>
  );

  const previewBadges = [
    previewLocationUrl ? "Scene Ready" : null,
    previewProtagonistUrl ? "Portrait Ready" : null,
  ].filter(Boolean);

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="New Story Studio"
      subtitle="Interactive CRPG Folio · Live Multi-Turn Session Zero"
      maxWidthClass="max-w-7xl"
      backdropImageUrl={TITLE_CANVAS_URL}
    >
      <div className="space-y-6">
        <div className="grid min-w-0 gap-6 xl:grid-cols-[190px_minmax(0,1fr)_336px] xl:gap-7">
          {/* Left Rail: Seeds & Quick Engine Steppers */}
          <aside className="min-w-0 space-y-6">
            <div>
              <h3 className="mb-2.5 font-mono text-[0.64rem] uppercase tracking-[0.18em] text-[#9c9486]">
                Seeds
              </h3>
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-4 xl:grid-cols-1">
                {[
                  {
                    id: "blank",
                    num: "00",
                    label: "Blank Canvas",
                    sub: "Build from scratch",
                  },
                  ...STORY_PRESETS.map((p, i) => ({
                    id: p.id,
                    num: String(i + 1).padStart(2, "0"),
                    label: p.title,
                    sub: p.genre,
                  })),
                ].map((seed) => {
                  const active = selectedSeed === seed.id;
                  return (
                    <button
                      key={seed.id}
                      type="button"
                      onClick={() => applySeed(seed.id)}
                      className={`group flex min-h-[42px] w-full items-start gap-2.5 border px-2 py-1.5 text-left transition-colors focus-visible:outline-none ${
                        active
                          ? "border-[#d9a952]/60 bg-[#d9a952]/10"
                          : "border-transparent hover:border-[#2b251f] hover:bg-[#14110e]/60"
                      }`}
                    >
                      <span className="mt-1.5 flex w-4 shrink-0 items-center justify-center">
                        {active ? (
                          <span className="h-1.5 w-1.5 rotate-45 bg-[#d9a952]" />
                        ) : (
                          <span className="font-mono text-[0.62rem] text-[#7d7468]">
                            {seed.num}
                          </span>
                        )}
                      </span>
                      <span className="min-w-0">
                        <span
                          className={`block truncate font-display text-[0.76rem] uppercase tracking-[0.08em] transition-colors ${
                            active
                              ? "font-semibold text-[#faf4e8]"
                              : "font-medium text-[#b5aa98] group-hover:text-[#f2ebdc]"
                          }`}
                        >
                          {seed.label}
                        </span>
                        <span className="block truncate font-serif text-[0.68rem] italic text-[#8a8174]">
                          {seed.sub}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="divide-y divide-[#2b251f] border-t border-b border-[#2b251f]">
              <InlineStepper
                label="Rules"
                value={modelConfig.enableSkillChecks ? "2d6 Checks" : "Narrative"}
                onPrev={() =>
                  onChangeModelConfig((p) => ({
                    ...p,
                    enableSkillChecks: !p.enableSkillChecks,
                  }))
                }
                onNext={() =>
                  onChangeModelConfig((p) => ({
                    ...p,
                    enableSkillChecks: !p.enableSkillChecks,
                  }))
                }
              />
              <InlineStepper
                label="Text"
                value={
                  modelConfig.textProvider === "custom"
                    ? "Custom"
                    : modelConfig.textProvider === "runware"
                      ? "Runware"
                      : modelConfig.textProvider === "openrouter"
                        ? "OpenRouter"
                        : getTextProviderMeta(modelConfig.textProvider).label.split(" ")[0]
                }
                onPrev={() => cycleTextProvider(-1)}
                onNext={() => cycleTextProvider(1)}
              />
              <InlineStepper
                label="Art"
                value={
                  modelConfig.imageProvider === "mock"
                    ? "Demo Oil"
                    : modelConfig.imageProvider === "custom"
                      ? "Custom"
                      : modelConfig.imageProvider === "runware"
                        ? "Runware"
                        : modelConfig.imageProvider === "openrouter"
                          ? "OpenRouter"
                          : getImageProviderMeta(modelConfig.imageProvider).label.split(" ")[0]
                }
                onPrev={() => cycleImageProvider(-1)}
                onNext={() => cycleImageProvider(1)}
              />
              <InlineStepper
                label="Voice"
                value={
                  modelConfig.enableVoiceNarration && modelConfig.voiceProvider !== "off"
                    ? "On"
                    : "Off"
                }
                onPrev={toggleVoiceQuick}
                onNext={toggleVoiceQuick}
              />
            </div>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="font-mono text-[0.68rem] uppercase tracking-[0.14em] text-[#a99e90] transition-colors hover:text-[#d9a952]"
            >
              All Settings &rarr;
            </button>
          </aside>

          {/* Center Column: Interactive CRPG Folio */}
          <section className="min-w-0 space-y-5">
            <div
              role="tablist"
              aria-label="CRPG Folio Sections"
              className="flex flex-wrap gap-x-4 gap-y-1.5 border-b border-[#2b251f] pb-2.5"
            >
              {folioTabs.map((tab) => {
                const active = folioTab === tab.id;
                const badge = updatedTabs[tab.id];
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => markTab(tab.id)}
                    className={`${
                      tab.mobileOnly ? "xl:hidden " : ""
                    }inline-flex min-h-[36px] items-center gap-1.5 font-display text-[0.74rem] uppercase tracking-[0.13em] transition-colors focus-visible:outline-none sm:text-xs ${
                      active
                        ? "font-semibold text-[#faf4e8]"
                        : "font-medium text-[#8a8174] hover:text-[#dfd6c5]"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rotate-45 ${
                        active
                          ? "bg-[#d9a952]"
                          : badge
                            ? "bg-[#8e3226]"
                            : "bg-transparent"
                      }`}
                    />
                    <span>{tab.label}</span>
                    {tab.meta ? (
                      <span className="font-mono text-[0.62rem] text-[#d9a952]">
                        {tab.meta}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {/* TAB 1 — WORLD & TONE DIALS */}
            {folioTab === "world" ? (
              <div className="space-y-5">
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
                  <div>
                    <label
                      htmlFor="studio-title"
                      className="mb-1 block font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#9c9486]"
                    >
                      Title
                    </label>
                    <input
                      id="studio-title"
                      type="text"
                      placeholder="Untitled Story..."
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="loom-ink-input w-full py-1.5 font-display text-2xl font-semibold uppercase tracking-[0.06em] sm:text-3xl"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="studio-genre"
                      className="mb-1 block font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#9c9486]"
                    >
                      Genre &amp; Tone
                    </label>
                    <input
                      id="studio-genre"
                      type="text"
                      placeholder="Coastal noir, grimdark fantasy, sci-fi..."
                      value={genre}
                      onChange={(e) => setGenre(e.target.value)}
                      className="loom-ink-input w-full py-2 font-serif text-base italic"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="studio-premise"
                    className="mb-1 block font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#9c9486]"
                  >
                    Premise
                  </label>
                  <textarea
                    id="studio-premise"
                    rows={3}
                    placeholder="Describe the world, the core conflict, and who you are..."
                    value={premise}
                    onChange={(e) => setPremise(e.target.value)}
                    className="loom-ink-input w-full resize-none py-1.5 font-serif text-[0.95rem] leading-[1.65]"
                  />
                </div>

                {/* Clickable Tone Dials */}
                <div className="space-y-2.5 border border-[#2b251f] bg-[#100e0c]/75 p-4">
                  <h4 className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-[#d9a952]">
                    World &amp; Tone Dials
                  </h4>
                  <ToneDialRow
                    label="Pacing"
                    value={toneDials.pacing}
                    options={PACING_OPTIONS}
                    onChange={(pacing) =>
                      setToneDials((prev) => ({ ...prev, pacing }))
                    }
                  />
                  <ToneDialRow
                    label="Darkness"
                    value={toneDials.darkness}
                    options={DARKNESS_OPTIONS}
                    onChange={(darkness) =>
                      setToneDials((prev) => ({ ...prev, darkness }))
                    }
                  />
                  <ToneDialRow
                    label="Prose"
                    value={toneDials.proseStyle}
                    options={PROSE_OPTIONS}
                    onChange={(proseStyle) =>
                      setToneDials((prev) => ({ ...prev, proseStyle }))
                    }
                  />
                  <ToneDialRow
                    label="Opening"
                    value={toneDials.openingStyle}
                    options={OPENING_OPTIONS}
                    onChange={(openingStyle) =>
                      setToneDials((prev) => ({ ...prev, openingStyle }))
                    }
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="studio-hook"
                      className="mb-1 block font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#9c9486]"
                    >
                      Opening Situation / Hook
                    </label>
                    <textarea
                      id="studio-hook"
                      rows={2}
                      placeholder="Start mid-argument, waking in a cell, stepping off a ferry..."
                      value={openingHook}
                      onChange={(e) => setOpeningHook(e.target.value)}
                      className="loom-ink-input w-full resize-none py-1 font-serif text-sm italic leading-relaxed"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="studio-director"
                      className="mb-1 block font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#9c9486]"
                    >
                      Director Notes &amp; Boundaries
                    </label>
                    <textarea
                      id="studio-director"
                      rows={2}
                      placeholder="Rules, tropes to embrace, or hard boundaries..."
                      value={directorNotes}
                      onChange={(e) => setDirectorNotes(e.target.value)}
                      className="loom-ink-input w-full resize-none py-1 font-serif text-sm italic leading-relaxed"
                    />
                  </div>
                </div>

                {/* Art Direction + 16:9 Scene Preview */}
                <div className="grid gap-4 border border-[#2b251f] bg-[#100e0c]/75 p-4 md:grid-cols-[minmax(0,1fr)_240px]">
                  <div className="space-y-3">
                    <div>
                      <label
                        htmlFor="studio-loc-name"
                        className="mb-1 block font-mono text-[0.62rem] uppercase tracking-[0.16em] text-[#9c9486]"
                      >
                        Opening Location
                      </label>
                      <input
                        id="studio-loc-name"
                        type="text"
                        value={locationDraft.name}
                        onChange={(e) =>
                          setLocationDraft((prev) => ({
                            ...prev,
                            name: e.target.value,
                            id: slugifyVoiceId(e.target.value || "opening-scene"),
                          }))
                        }
                        className="loom-ink-input w-full py-1 font-serif text-sm text-[#f2ebdc]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="studio-art"
                        className="mb-1 block font-mono text-[0.62rem] uppercase tracking-[0.16em] text-[#9c9486]"
                      >
                        Art Direction
                      </label>
                      <textarea
                        id="studio-art"
                        rows={2}
                        value={artStyle}
                        onChange={(e) => setArtStyle(e.target.value)}
                        className="loom-ink-input w-full resize-none py-1 font-serif text-xs italic leading-relaxed text-[#d4ccbc]"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={paintingKind !== null}
                        onClick={() => void paintPreview("location")}
                        className="inline-flex min-h-[36px] items-center border border-[#d9a952]/70 bg-[#d9a952]/12 px-3.5 font-mono text-[0.64rem] font-semibold uppercase tracking-[0.13em] text-[#faf4e8] transition-colors hover:bg-[#d9a952]/25 disabled:opacity-50"
                      >
                        {paintingKind === "location"
                          ? "Painting..."
                          : previewLocationUrl
                            ? "Repaint Scene"
                            : "Paint Scene Preview"}
                      </button>
                      {previewLocationUrl ? (
                        <button
                          type="button"
                          onClick={() => setPreviewLocationUrl(null)}
                          className="font-mono text-[0.62rem] uppercase tracking-[0.12em] text-[#8a8174] hover:text-[#e06a61]"
                        >
                          Clear
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <div className="relative aspect-[16/9] w-full overflow-hidden border border-[#2f2922] bg-[#0d0c0b]">
                    {previewLocationUrl ? (
                      <>
                        <img
                          src={previewLocationUrl}
                          alt="Opening scene preview"
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute bottom-1.5 left-1.5 border border-[#d9a952]/70 bg-[#0d0c0b]/85 px-1.5 py-0.5 font-mono text-[0.55rem] uppercase tracking-[0.12em] text-[#d9a952]">
                          Reused on Turn 1
                        </span>
                      </>
                    ) : (
                      <div className="flex h-full items-center justify-center px-4 text-center font-serif text-xs italic text-[#7a7165]">
                        Optional 16:9 opening scene canvas
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : null}

            {/* TAB 2 — CHARACTER & GEAR (TACTILE CRPG SHEET) */}
            {folioTab === "character" ? (
              <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_210px]">
                <div className="min-w-0 space-y-5">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="studio-prot-name"
                        className="mb-1 block font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#9c9486]"
                      >
                        Name
                      </label>
                      <input
                        id="studio-prot-name"
                        type="text"
                        placeholder="Inspector Mercer..."
                        value={protName}
                        onChange={(e) => setProtName(e.target.value)}
                        className="loom-ink-input w-full py-1.5 font-display text-lg font-medium uppercase tracking-[0.06em] text-[#faf4e8]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="studio-prot-arch"
                        className="mb-1 block font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#9c9486]"
                      >
                        Archetype
                      </label>
                      <input
                        id="studio-prot-arch"
                        type="text"
                        placeholder="Disgraced Auditor, Ghost Runner..."
                        value={protArchetype}
                        onChange={(e) => setProtArchetype(e.target.value)}
                        className="loom-ink-input w-full py-1.5 font-serif text-base italic"
                      />
                    </div>
                  </div>

                  {/* Clickable Archetype Chips */}
                  <div className="flex flex-wrap gap-1.5">
                    {ARCHETYPE_CHIPS.map((chip) => {
                      const active = protArchetype.toLowerCase() === chip.toLowerCase();
                      return (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => setProtArchetype(chip)}
                          className={`border px-2.5 py-1 font-mono text-[0.62rem] uppercase tracking-[0.1em] transition-colors ${
                            active
                              ? "border-[#d9a952] bg-[#d9a952]/18 text-[#faf4e8]"
                              : "border-[#2f2922] bg-[#14110e]/70 text-[#9c9486] hover:border-[#5a4c3b] hover:text-[#e9e0cf]"
                          }`}
                        >
                          {chip}
                        </button>
                      );
                    })}
                  </div>

                  {/* Core Flaw / Burden */}
                  <div className="space-y-2">
                    <label
                      htmlFor="studio-prot-flaw"
                      className="block font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#9c9486]"
                    >
                      Core Flaw / Burden
                    </label>
                    <input
                      id="studio-prot-flaw"
                      type="text"
                      placeholder="What compulsion or scar keeps dragging you back?"
                      value={protFlaw}
                      onChange={(e) => setProtFlaw(e.target.value)}
                      className="loom-ink-input w-full py-1 font-serif text-sm italic"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {FLAW_CHIPS.map((chip) => {
                        const active = protFlaw.toLowerCase() === chip.toLowerCase();
                        return (
                          <button
                            key={chip}
                            type="button"
                            onClick={() => setProtFlaw(chip)}
                            className={`border px-2.5 py-1 font-mono text-[0.6rem] uppercase tracking-[0.1em] transition-colors ${
                              active
                                ? "border-[#8e3226] bg-[#8e3226]/28 text-[#faf4e8]"
                                : "border-[#2f2922] bg-[#14110e]/70 text-[#9c9486] hover:border-[#6e3830] hover:text-[#f0cfc9]"
                            }`}
                          >
                            {chip}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="studio-prot-look"
                      className="mb-1 block font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#9c9486]"
                    >
                      Appearance &amp; Bearing
                    </label>
                    <textarea
                      id="studio-prot-look"
                      rows={2}
                      placeholder="Weathered face, damp dark hair, tired sharp eyes, steady jaw..."
                      value={protAppearance}
                      onChange={(e) => setProtAppearance(e.target.value)}
                      className="loom-ink-input w-full resize-none py-1 font-serif text-sm leading-relaxed"
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="studio-prot-secret"
                        className="mb-1 block font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#9c9486]"
                      >
                        Secret / Drive
                      </label>
                      <input
                        id="studio-prot-secret"
                        type="text"
                        placeholder="What do you refuse to lose?"
                        value={protSecret}
                        onChange={(e) => setProtSecret(e.target.value)}
                        className="loom-ink-input w-full py-1 font-serif text-sm italic"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="studio-prot-cond"
                        className="mb-1 block font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#9c9486]"
                      >
                        Condition
                      </label>
                      <input
                        id="studio-prot-cond"
                        type="text"
                        placeholder="Sleepless, damp coat, sharp focus..."
                        value={protCondition}
                        onChange={(e) => setProtCondition(e.target.value)}
                        className="loom-ink-input w-full py-1 font-serif text-sm italic"
                      />
                    </div>
                  </div>

                  {/* 6 Real Equipment Slots */}
                  <div className="border border-[#2b251f] bg-[#100e0c]/75 p-4">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <h4 className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-[#d9a952]">
                        Starting Equipment Slots
                      </h4>
                      <span className="font-mono text-[0.6rem] uppercase tracking-[0.12em] text-[#8a8174]">
                        {equippedCount}/6 Equipped
                      </span>
                    </div>
                    <div className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
                      {EQUIPMENT_SLOTS.map((slotMeta) => {
                        const val = equipped[slotMeta.slot] ?? "";
                        return (
                          <div key={slotMeta.slot}>
                            <div className="mb-0.5 flex items-center justify-between">
                              <label
                                htmlFor={`equip-${slotMeta.slot}`}
                                className="font-mono text-[0.6rem] uppercase tracking-[0.14em] text-[#9c9486]"
                              >
                                {slotMeta.label}
                              </label>
                              {val ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEquipped((prev) => ({
                                      ...prev,
                                      [slotMeta.slot]: "",
                                    }))
                                  }
                                  className="font-mono text-[0.58rem] uppercase text-[#7a7165] hover:text-[#e06a61]"
                                >
                                  Clear
                                </button>
                              ) : null}
                            </div>
                            <input
                              id={`equip-${slotMeta.slot}`}
                              type="text"
                              placeholder={slotMeta.emptyText}
                              value={val}
                              onChange={(e) =>
                                setEquipped((prev) => ({
                                  ...prev,
                                  [slotMeta.slot]: e.target.value,
                                }))
                              }
                              className="loom-ink-input w-full py-1 font-serif text-sm text-[#f0e9da]"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Right Portrait Preview Frame */}
                <div className="space-y-3">
                  <div className="relative aspect-[3/4] w-full overflow-hidden border border-[#2f2922] bg-[#0d0c0b]">
                    {previewProtagonistUrl ? (
                      <>
                        <img
                          src={previewProtagonistUrl}
                          alt="Protagonist portrait preview"
                          className="h-full w-full object-cover object-top"
                        />
                        <span className="absolute bottom-2 left-2 border border-[#d9a952]/70 bg-[#0d0c0b]/85 px-1.5 py-0.5 font-mono text-[0.55rem] uppercase tracking-[0.12em] text-[#d9a952]">
                          Reused on Turn 1
                        </span>
                      </>
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                        <span className="mb-2 h-2.5 w-2.5 rotate-45 border border-[#d9a952]/60" />
                        <p className="font-serif text-xs italic text-[#7a7165]">
                          Paint a full-body oil preview matching your clothes &amp; gear
                        </p>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      disabled={paintingKind !== null}
                      onClick={() => void paintPreview("protagonist")}
                      className="inline-flex min-h-[38px] w-full items-center justify-center border border-[#d9a952]/70 bg-[#d9a952]/14 px-3 font-mono text-[0.64rem] font-semibold uppercase tracking-[0.13em] text-[#faf4e8] transition-colors hover:bg-[#d9a952]/28 disabled:opacity-50"
                    >
                      {paintingKind === "protagonist"
                        ? "Painting..."
                        : previewProtagonistUrl
                          ? "Repaint Portrait"
                          : "Paint Portrait Preview"}
                    </button>
                    {previewProtagonistUrl ? (
                      <button
                        type="button"
                        onClick={() => setPreviewProtagonistUrl(null)}
                        className="font-mono text-[0.6rem] uppercase tracking-[0.12em] text-[#8a8174] hover:text-[#e06a61]"
                      >
                        Clear Preview
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}

            {/* TAB 3 — INNER VOICES (DISCO ELYSIUM POINT-BUY) */}
            {folioTab === "voices" ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border border-[#2b251f] bg-[#100e0c]/80 p-3.5">
                  <div>
                    <div className="flex items-baseline gap-2.5">
                      <span className="font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#9c9486]">
                        Stat Pool
                      </span>
                      <span
                        className={`font-display text-lg font-semibold uppercase tracking-[0.06em] ${
                          pointsRemaining > 0
                            ? "text-[#d9a952]"
                            : pointsRemaining === 0
                              ? "text-[#9ec084]"
                              : "text-[#e06a61]"
                        }`}
                      >
                        {pointsRemaining} pts left
                      </span>
                      <span className="font-mono text-[0.62rem] text-[#7a7165]">
                        ({totalVoicePoints}/{VOICE_POINT_BUDGET})
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-48 overflow-hidden bg-[#241f1a]">
                      <div
                        className="h-full transition-all duration-200"
                        style={{
                          width: `${Math.min(100, Math.max(0, (totalVoicePoints / VOICE_POINT_BUDGET) * 100))}%`,
                          backgroundColor:
                            pointsRemaining < 0 ? "#e06a61" : "#d9a952",
                        }}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={balanceVoices}
                      className="border border-[#342c24] px-2.5 py-1.5 font-mono text-[0.6rem] uppercase tracking-[0.12em] text-[#bfb5a2] hover:border-[#d9a952] hover:text-[#faf4e8]"
                    >
                      Balance
                    </button>
                    <button
                      type="button"
                      disabled={chatBusy}
                      onClick={() =>
                        void sendGmMessage(
                          "Invent 4 bespoke Disco-Elysium-style inner voices tailored to this story and premise"
                        )
                      }
                      className="border border-[#d9a952]/60 bg-[#d9a952]/12 px-2.5 py-1.5 font-mono text-[0.6rem] uppercase tracking-[0.12em] text-[#faf4e8] hover:bg-[#d9a952]/25 disabled:opacity-50"
                    >
                      Ask GM to Invent
                    </button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {voices.map((voice, idx) => (
                    <div
                      key={voice.id}
                      className="space-y-3 border border-[#2b251f] bg-[#100e0c]/80 p-3.5"
                    >
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          title="Cycle voice pigment"
                          aria-label={`Cycle color for ${voice.name}`}
                          onClick={() => {
                            const curIdx = (VOICE_PALETTE as readonly string[]).indexOf(
                              voice.color.toLowerCase()
                            );
                            const nextColor =
                              VOICE_PALETTE[(curIdx + 1) % VOICE_PALETTE.length];
                            setVoices((prev) =>
                              prev.map((v, i) =>
                                i === idx ? { ...v, color: nextColor } : v
                              )
                            );
                          }}
                          className="h-4 w-4 shrink-0 rotate-45 border border-[#faf4e8]/30 transition-transform hover:scale-110"
                          style={{ backgroundColor: voice.color }}
                        />
                        <input
                          type="text"
                          value={voice.name}
                          onChange={(e) =>
                            setVoices((prev) =>
                              prev.map((v, i) =>
                                i === idx
                                  ? {
                                      ...v,
                                      name: e.target.value,
                                      id: slugifyVoiceId(e.target.value || v.id),
                                    }
                                  : v
                              )
                            )
                          }
                          aria-label="Voice name"
                          className="loom-ink-input min-w-0 flex-1 py-0.5 font-display text-sm font-semibold uppercase tracking-[0.09em] text-[#faf4e8]"
                        />
                        {voices.length > 1 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setVoices((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label={`Remove ${voice.name}`}
                            className="font-mono text-[0.6rem] uppercase text-[#7a7165] hover:text-[#e06a61]"
                          >
                            &times;
                          </button>
                        ) : null}
                      </div>

                      <textarea
                        rows={2}
                        value={voice.persona}
                        onChange={(e) =>
                          setVoices((prev) =>
                            prev.map((v, i) =>
                              i === idx ? { ...v, persona: e.target.value } : v
                            )
                          )
                        }
                        aria-label={`${voice.name} persona`}
                        className="loom-ink-input w-full resize-none py-1 font-serif text-xs italic leading-snug text-[#cbc2b2]"
                      />

                      {/* Tactile 8-pip Level Meter + - / + */}
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-1" aria-label={`Level ${voice.startingLevel} of 8`}>
                          {Array.from({ length: 8 }).map((_, pipIdx) => {
                            const filled = pipIdx < voice.startingLevel;
                            return (
                              <button
                                key={pipIdx}
                                type="button"
                                aria-label={`Set ${voice.name} to ${pipIdx + 1}`}
                                onClick={() => {
                                  const target = pipIdx + 1;
                                  const delta = target - voice.startingLevel;
                                  if (delta <= pointsRemaining) {
                                    setVoices((prev) =>
                                      prev.map((v, i) =>
                                        i === idx ? { ...v, startingLevel: target } : v
                                      )
                                    );
                                  }
                                }}
                                className="h-3 w-3 border transition-colors"
                                style={{
                                  backgroundColor: filled ? voice.color : "transparent",
                                  borderColor: filled ? voice.color : "#3b332b",
                                }}
                              />
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={voice.startingLevel <= 1}
                            onClick={() => adjustVoiceLevel(idx, -1)}
                            aria-label={`Decrease ${voice.name}`}
                            className="inline-flex h-7 w-7 items-center justify-center border border-[#362e26] font-mono text-sm text-[#dcd5c7] hover:border-[#d9a952] disabled:opacity-35"
                          >
                            &minus;
                          </button>
                          <span className="w-4 text-center font-mono text-xs font-semibold text-[#faf4e8]">
                            {voice.startingLevel}
                          </span>
                          <button
                            type="button"
                            disabled={voice.startingLevel >= 8 || pointsRemaining <= 0}
                            onClick={() => adjustVoiceLevel(idx, 1)}
                            aria-label={`Increase ${voice.name}`}
                            className="inline-flex h-7 w-7 items-center justify-center border border-[#362e26] font-mono text-sm text-[#dcd5c7] hover:border-[#d9a952] disabled:opacity-35"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {voices.length < 8 ? (
                  <button
                    type="button"
                    onClick={addVoice}
                    className="inline-flex min-h-[36px] items-center border border-dashed border-[#3b332b] px-4 font-mono text-[0.65rem] uppercase tracking-[0.14em] text-[#a99e90] transition-colors hover:border-[#d9a952] hover:text-[#faf4e8]"
                  >
                    + Add Inner Voice
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* TAB 4 — CAST & RELATIONSHIPS (OPTIONAL; DEFAULT GM AUTO) */}
            {folioTab === "cast" ? (
              <div className="space-y-5">
                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setCastMode("gm-auto")}
                    className={`border p-4 text-left transition-colors ${
                      castMode === "gm-auto"
                        ? "border-[#d9a952] bg-[#d9a952]/12"
                        : "border-[#2b251f] bg-[#100e0c]/70 hover:border-[#4e4336]"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 rotate-45 ${
                          castMode === "gm-auto" ? "bg-[#d9a952]" : "bg-[#4a4138]"
                        }`}
                      />
                      <span className="font-display text-xs font-semibold uppercase tracking-[0.13em] text-[#faf4e8]">
                        GM Casts As Story Unfolds
                      </span>
                    </div>
                    <p className="mt-1.5 font-serif text-xs italic leading-relaxed text-[#a99e90]">
                      Default. Keep faces mysterious until Turn 1 and let the GM weave allies, witnesses, and rivals organically.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setCastMode("custom");
                      if (castList.length === 0) addCastMember();
                    }}
                    className={`border p-4 text-left transition-colors ${
                      castMode === "custom"
                        ? "border-[#d9a952] bg-[#d9a952]/12"
                        : "border-[#2b251f] bg-[#100e0c]/70 hover:border-[#4e4336]"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 rotate-45 ${
                          castMode === "custom" ? "bg-[#d9a952]" : "bg-[#4a4138]"
                        }`}
                      />
                      <span className="font-display text-xs font-semibold uppercase tracking-[0.13em] text-[#faf4e8]">
                        Custom Cast Dossier
                      </span>
                    </div>
                    <p className="mt-1.5 font-serif text-xs italic leading-relaxed text-[#a99e90]">
                      Optional. Pin starting NPCs with names, motives, visual cues, and relationship stances before Turn 1.
                    </p>
                  </button>
                </div>

                {castMode === "gm-auto" ? (
                  <div className="border border-[#2b251f] bg-[#100e0c]/60 px-5 py-8 text-center">
                    <p className="font-serif text-sm italic text-[#b5aa98]">
                      No NPCs spoiled ahead of time. You&rsquo;ll meet your cast organically when the story opens.
                    </p>
                    <button
                      type="button"
                      onClick={addCastMember}
                      className="mt-4 inline-flex min-h-[36px] items-center border border-[#3c342b] px-4 font-mono text-[0.64rem] uppercase tracking-[0.14em] text-[#d9a952] transition-colors hover:border-[#d9a952] hover:bg-[#d9a952]/10"
                    >
                      + Add a Specific Character
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {castList.map((npc, idx) => (
                      <div
                        key={npc.id}
                        className="space-y-3 border border-[#2b251f] bg-[#100e0c]/80 p-4"
                      >
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            aria-label="Cycle NPC accent color"
                            onClick={() => {
                              const curIdx = (VOICE_PALETTE as readonly string[]).indexOf(
                                npc.accentColor.toLowerCase()
                              );
                              const nextColor =
                                VOICE_PALETTE[(curIdx + 1) % VOICE_PALETTE.length];
                              setCastList((prev) =>
                                prev.map((c, i) =>
                                  i === idx ? { ...c, accentColor: nextColor } : c
                                )
                              );
                            }}
                            className="h-3.5 w-3.5 shrink-0 rotate-45"
                            style={{ backgroundColor: npc.accentColor }}
                          />
                          <input
                            type="text"
                            placeholder="Character Name..."
                            value={npc.name}
                            onChange={(e) =>
                              setCastList((prev) =>
                                prev.map((c, i) =>
                                  i === idx
                                    ? {
                                        ...c,
                                        name: e.target.value,
                                        id: slugifyVoiceId(e.target.value || c.id),
                                      }
                                    : c
                                )
                              )
                            }
                            className="loom-ink-input min-w-0 flex-1 py-0.5 font-display text-sm font-semibold uppercase tracking-[0.08em] text-[#faf4e8]"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setCastList((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Remove character"
                            className="font-mono text-[0.62rem] uppercase text-[#7a7165] hover:text-[#e06a61]"
                          >
                            Remove
                          </button>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <input
                            type="text"
                            placeholder="Role (e.g. Harbor Archivist)"
                            value={npc.role}
                            onChange={(e) =>
                              setCastList((prev) =>
                                prev.map((c, i) =>
                                  i === idx ? { ...c, role: e.target.value } : c
                                )
                              )
                            }
                            className="loom-ink-input w-full py-1 font-serif text-sm italic"
                          />
                          <input
                            type="text"
                            placeholder="Visual cue (for oil portrait)"
                            value={npc.visualPrompt}
                            onChange={(e) =>
                              setCastList((prev) =>
                                prev.map((c, i) =>
                                  i === idx
                                    ? { ...c, visualPrompt: e.target.value }
                                    : c
                                )
                              )
                            }
                            className="loom-ink-input w-full py-1 font-serif text-sm italic"
                          />
                        </div>

                        <textarea
                          rows={2}
                          placeholder="Motive, secret, or history with you..."
                          value={npc.bio}
                          onChange={(e) =>
                            setCastList((prev) =>
                              prev.map((c, i) =>
                                i === idx ? { ...c, bio: e.target.value } : c
                              )
                            )
                          }
                          className="loom-ink-input w-full resize-none py-1 font-serif text-xs leading-relaxed text-[#cfc6b5]"
                        />

                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="mr-1 font-mono text-[0.58rem] uppercase tracking-[0.14em] text-[#8a8174]">
                            Stance
                          </span>
                          {RELATIONSHIP_OPTIONS.map((opt) => {
                            const active = npc.relationship === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() =>
                                  setCastList((prev) =>
                                    prev.map((c, i) =>
                                      i === idx
                                        ? { ...c, relationship: opt.value }
                                        : c
                                    )
                                  )
                                }
                                className="border px-2.5 py-1 font-mono text-[0.6rem] uppercase tracking-[0.1em] transition-colors"
                                style={{
                                  borderColor: active ? opt.color : "#2f2922",
                                  backgroundColor: active
                                    ? `${opt.color}22`
                                    : "transparent",
                                  color: active ? "#faf4e8" : "#9c9486",
                                }}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}

                    {castList.length < 6 ? (
                      <button
                        type="button"
                        onClick={addCastMember}
                        className="inline-flex min-h-[36px] items-center border border-dashed border-[#3b332b] px-4 font-mono text-[0.65rem] uppercase tracking-[0.14em] text-[#a99e90] transition-colors hover:border-[#d9a952] hover:text-[#faf4e8]"
                      >
                        + Add Character Dossier
                      </button>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}

            {/* MOBILE / TABLET GM CHAT TAB */}
            {folioTab === "chat" ? (
              <div className="xl:hidden">{renderGmChatPanel(true)}</div>
            ) : null}
          </section>

          {/* Right Dock (Desktop xl+): Live Session Zero GM Chat */}
          <aside className="hidden min-h-0 flex-col xl:flex">
            {renderGmChatPanel(false)}
          </aside>
        </div>

        {/* Error Strip & Persistent Action Footer */}
        <footer className="space-y-3 border-t border-[#2b251f] pt-4">
          {error ? (
            <p className="border border-[#8e3226]/70 bg-[#8e3226]/16 px-3.5 py-2 font-serif text-sm text-[#f4c6be]">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[0.64rem] uppercase tracking-[0.12em] text-[#9c9486]">
              <span>
                {voices.length} Voices ({totalVoicePoints}/{VOICE_POINT_BUDGET} pts)
              </span>
              <span className="text-[#453d34]">&middot;</span>
              <span>
                {castMode === "gm-auto"
                  ? "GM Auto-Cast"
                  : `${activeCastCount} Pinned NPC${activeCastCount === 1 ? "" : "s"}`}
              </span>
              <span className="text-[#453d34]">&middot;</span>
              <span>{equippedCount}/6 Gear Slots</span>
              {previewBadges.map((b) => (
                <span key={b} className="text-[#d9a952]">
                  &middot; {b}
                </span>
              ))}
            </div>

            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-3 font-mono text-[0.68rem] uppercase tracking-[0.14em] text-[#a99e90] transition-colors hover:text-[#faf4e8]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={creating}
                onClick={() => void handleBeginStory()}
                className="inline-flex min-h-[44px] items-center gap-2 border border-[#d9a952] bg-[#8e3226] px-6 font-display text-sm font-semibold uppercase tracking-[0.16em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f] disabled:cursor-not-allowed disabled:opacity-55"
              >
                <span>{creating ? "Opening Turn 1..." : "Begin Story"}</span>
                <span aria-hidden="true">&rarr;</span>
              </button>
            </div>
          </div>
        </footer>
      </div>
    </ModalDialog>
  );
}
