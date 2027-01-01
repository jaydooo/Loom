"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { buildProviderKeyHeaders, loadStoredApiKeys } from "@/lib/client-keys";
import { pickPreferredModelForProvider } from "@/lib/client-model-catalog";
import {
  formatReasoningEffortLabel,
  resolveEffectiveReasoningEffort,
} from "@/lib/ai/reasoning-options";
import {
  NDJSON_CONTENT_TYPE,
  readNdjsonProgressStream,
  type StreamProgressPayload,
} from "@/lib/stream-progress";
import { LoomProgressBar } from "./LoomProgressBar";
import {
  IMAGE_PROVIDERS,
  TEXT_PROVIDERS,
  getImageProviderMeta,
  getTextProviderMeta,
  getVoiceProviderMeta,
} from "@/lib/game/model-catalog";
import {
  EQUIPMENT_SLOTS,
  composeAppearanceFromTraits,
  pickDemoProtagonistPortrait,
} from "@/lib/game/protagonist";
import { buildExplicitEquippedPayload } from "@/lib/game/inventory";
import { DEFAULT_WORLD_TONE_DIALS } from "@/lib/game/state-engine";
import {
  VOICE_PALETTE,
  pickDemoVoicePortrait,
  slugifyVoiceId,
} from "@/lib/game/voices";
import type {
  ArtVibeCandidate,
  CastMode,
  CharacterConceptOption,
  EquipmentSlot,
  EquippedLoadout,
  ImageProviderId,
  ModelConfig,
  ProtagonistTraits,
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
  WorldSeedOption,
  WorldToneDials,
} from "@/lib/game/types";
import { ModalDialog } from "./ModalDialog";

const TITLE_CANVAS_URL = "/demo-art/title-canvas.jpg";
const DEFAULT_ART_STYLE =
  "Expressive impasto oil-on-canvas painting, heavy palette-knife brushwork, warm amber lamplight cutting through deep umber shadows, literary noir atmosphere";
const VOICE_POINT_BUDGET = 24;

type StudioStep = "world" | "vibes" | "character" | "atelier";
type AtelierTab = "character" | "world" | "vibes" | "cast";
type CharacterSubTab = "identity" | "appearance" | "wardrobe" | "voices";

const WORLD_QUIPS = [
  "What story wants to be told tonight?",
  "Drop a spark in the dark — what catches fire?",
  "Give me a city, a lie, a mood, or nothing at all.",
  "Where does the smoke rise from, and who refuses to look away?",
  "Name an obsession, a genre, a bad omen — or let me roll five worlds.",
  "If tonight opens on a single striking frame, what's inside it?",
  "Pitch a whisper, a thesis, or leave the page blank and be surprised.",
  "What kind of trouble feels worth stepping into right now?",
  "Tell me the weather and the crime — I'll dream up the rest.",
  "Clean canvas, low lamp, sharp pen. What world are we pulling from the fog?",
];

const CHARACTER_QUIPS = [
  "Who walks into this mess with their collar turned up?",
  "Every world has someone who knows too much or owns too little. Who are you?",
  "Name an occupation, a bad habit, a scar — or let me cast five strangers.",
  "What keeps your protagonist awake at three in the morning?",
  "Give me a silhouette, a flaw, or a vibe — I'll pitch five lives to try on.",
  "Who had no business getting dragged into tonight — and walked in anyway?",
  "Tell me how they survive a bad room, or leave it blank and be surprised.",
  "A quiet liar, a tired fixer, a ruined idealist? Sketch a line or roll five.",
  "Whose shoes are we ruining tonight?",
  "What's the one thing they swore they'd never do again?",
];

const ART_SPARKS = [
  "Impasto noir oil",
  "Ink wash & muted gouache",
  "35mm analog film grain",
  "Gothic woodcut & gold leaf",
  "Ligne claire dusk watercolor",
  "90s dark cel anime",
  "Raw charcoal & terracotta",
];

const PRONOUN_OPTIONS = ["He/Him", "She/Her", "They/Them", "Any"];
const ARCHETYPE_OPTIONS = [
  "Investigator",
  "Disgraced Auditor",
  "Velvet Fixer",
  "Archivist",
  "Drifter",
  "Occultist",
  "Envoy",
  "Burnt-Out Enforcer",
  "Contraband Broker",
  "Ghost Runner",
];
const BACKGROUND_OPTIONS = [
  "Harbor Slums",
  "Old Money Ruin",
  "Military Defector",
  "Academic Exile",
  "Street Syndicate",
  "Borderland Nomad",
  "Church Apostate",
  "Factory Floor",
  "Civil Clerk",
];
const FLAW_OPTIONS = [
  "Haunted Past",
  "Blood Debt",
  "Can't Walk Away",
  "Paranoid",
  "Hiding a Secret",
  "Self-Destructive",
  "Can't Trust Anyone",
  "Old Obsession",
];
const VICE_OPTIONS = [
  "Chain-Smokes Cloves",
  "Compulsive Note-Taker",
  "Drinks Alone",
  "Sleeps With Boots On",
  "Counts Exits",
  "Keeps Dead Letters",
  "Talks to Mirrors",
  "Twists a Worn Ring",
];

const AGE_OPTIONS = ["Early 20s", "Late 20s", "Mid 30s", "Late 40s", "50s+", "Weathered Ageless"];
const BUILD_OPTIONS = ["Lean", "Wiry", "Compact", "Broad-Shouldered", "Gaunt", "Lanky", "Solid"];
const SKIN_OPTIONS = ["Pale Alabaster", "Fair Freckled", "Olive", "Warm Amber", "Deep Umber", "Dark Ebony", "Ashen"];
const HAIR_STYLE_OPTIONS = ["Windswept", "Slicked Back", "Cropped", "Shaggy", "Dark Braid", "Curly", "Tied Low", "Shaved"];
const HAIR_COLOR_OPTIONS = ["Coal Black", "Dark Chestnut", "Silver-Streaked", "Salt & Pepper", "Copper", "Ash Blonde", "White"];
const EYES_OPTIONS = ["Sharp Grey", "Tired Amber", "Cold Hazel", "Dark Obsidian", "Pale Blue", "Bloodshot", "Hooded"];
const FEATURE_OPTIONS = ["Light Stubble", "Sharp Jaw", "Wire Spectacles", "Angular Cheekbones", "Full Beard", "Hollow Cheeks", "Wry Half-Smile", "None"];
const MARK_OPTIONS = ["None", "Bridge-of-Nose Scar", "Burned Knuckle", "Ink-Stained Fingers", "Faded Tattoo", "Split Eyebrow", "Chipped Ear", "Bandaged Hand"];
const POSTURE_OPTIONS = ["Watchful", "Stooped", "Poised", "Guarded", "Loose & Reckless", "Rigid"];

const SLOT_SUGGESTIONS: Record<EquipmentSlot, string[]> = {
  head: ["", "Oilskin Harbor Cap", "Scuffed Flat Cap", "Wire-Rimmed Spectacles", "Worn Wool Watchcap", "Folded Leather Goggles"],
  outerwear: ["", "Charcoal Waxed Trench Coat", "Burgundy Envoy Greatcoat", "Frayed Olive Field Coat", "Ash-Dusted Velvet Overcoat", "Patched Thermal Parka", "Cropped Leather Courier Coat"],
  outfit: ["Salt-Knit Wool Sweater", "Tailored Charcoal Suit", "Worn Canvas Harness & Boots", "Ribbed Slate Turtleneck", "Worn Ivory Waistcoat", "Orbital Flight Suit"],
  accessory: ["", "Frayed Ochre Signal Scarf", "Tarnished Brass Whistle", "Forged Signet Ring", "Silver Pocket Chronometer", "Braided Wax Cord"],
  leftHand: ["", "Waterlogged Field Ledger", "Annotated Cipher Notebook", "Locked Oilskin Satchel", "Silver Flask", "Heavy Iron Torch", "Diagnostic Slate"],
  rightHand: ["", "Cracked Brass Receiver", "Slim Brass Lighter", "Storm Lantern", "Ivory-Handled Cane", "Compact Flare Pistol", "Copper Signal Loupe"],
};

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
const RELATIONSHIP_OPTIONS: Array<{ value: StartingRelationship; label: string; color: string }> = [
  { value: "devoted", label: "Devoted", color: "#88c999" },
  { value: "ally", label: "Ally", color: "#9ec084" },
  { value: "stranger", label: "Stranger", color: "#a99e90" },
  { value: "complicated", label: "Complicated", color: "#d9a952" },
  { value: "rival", label: "Rival", color: "#e06a61" },
];

const DEFAULT_TRAITS: ProtagonistTraits = {
  pronouns: "He/Him",
  age: "Mid 30s",
  build: "Lean",
  skinTone: "Olive",
  hairStyle: "Windswept",
  hairColor: "Coal Black",
  eyes: "Sharp Grey",
  facialFeature: "Light Stubble",
  distinctiveMark: "None",
  posture: "Watchful",
  background: "Harbor Slums",
  vice: "Compulsive Note-Taker",
  extraDetails: "",
};

const FOLIO_DEFAULT_SPARKS = [
  "Tighten the opening hook with a sharper twist",
  "Make the protagonist's flaw hit harder",
  "Invent 4 bespoke inner voices for this mood",
];

function pickDifferentQuip(pool: string[], previous: string): string {
  const candidates = pool.filter((q) => q !== previous);
  const source = candidates.length > 0 ? candidates : pool;
  return source[Math.floor(Math.random() * source.length)];
}

function clampClient(value: string | undefined | null, max: number): string {
  const clean = (value ?? "").trim();
  return clean.length > max ? clean.slice(0, max).trimEnd() : clean;
}

type ClientApiErrorBody = {
  error?: string;
  issues?: Array<{ path?: Array<string | number>; message?: string }>;
};

function formatClientApiError(
  res: Response,
  data: ClientApiErrorBody,
  fallback: string
): string {
  if (typeof data.error === "string" && data.error.trim()) {
    if (
      Array.isArray(data.issues) &&
      data.issues.length > 0 &&
      !data.error.includes("(")
    ) {
      const detail = data.issues
        .slice(0, 2)
        .map((i) => {
          const p = Array.isArray(i.path) ? i.path.join(".") : "";
          return p ? `${p}: ${i.message ?? "invalid"}` : i.message ?? "invalid";
        })
        .join("; ");
      if (detail) return `${data.error} (${detail})`;
    }
    return data.error;
  }
  return res.status >= 500
    ? `${fallback} (HTTP ${res.status} — check timeout or provider logs).`
    : `${fallback} (HTTP ${res.status}).`;
}

function cycleList(list: string[], current: string | undefined, dir: 1 | -1): string {
  const clean = (current ?? "").trim();
  const idx = list.findIndex((item) => item.toLowerCase() === clean.toLowerCase());
  if (idx === -1) return dir === 1 ? list[0] : list[list.length - 1];
  return list[(idx + dir + list.length) % list.length];
}

function buildStarterVoices(): StoryVoice[] {
  return [
    { id: "sharp-eye", name: "Sharp Eye", persona: "Reads contradictions, worn hinges, and what people hide behind their cuffs.", color: "#5cb6d4", startingLevel: 5 },
    { id: "inland-echo", name: "Inland Echo", persona: "Listens for ghosts, memory flashes, and the wrong silence inside a room.", color: "#a578d6", startingLevel: 5 },
    { id: "iron-nerve", name: "Iron Nerve", persona: "Keeps your pulse level and your voice flat when the room turns hostile.", color: "#d05147", startingLevel: 4 },
    { id: "gilded-tongue", name: "Gilded Tongue", persona: "Turns flattery, rank, and quiet bluffs into leverage before blades appear.", color: "#d9a952", startingLevel: 4 },
  ];
}

function emptyEquipped(): Record<EquipmentSlot, string> {
  return { head: "", outerwear: "", outfit: "", accessory: "", leftHand: "", rightHand: "" };
}

function equippedToRecord(eq?: Partial<EquippedLoadout>): Record<EquipmentSlot, string> {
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
  eq: Record<EquipmentSlot, string>,
  includeEmpty = false
): Partial<EquippedLoadout> {
  return buildExplicitEquippedPayload(eq, includeEmpty);
}

function SlotIcon({ slot }: { slot: EquipmentSlot }) {
  const cls = "h-3.5 w-3.5 shrink-0 text-[#b5a996]";
  switch (slot) {
    case "head":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" className={cls} aria-hidden="true">
          <path d="M2.5 10.5c0-3 2.5-5.5 5.5-5.5s5.5 2.5 5.5 5.5M1.5 10.5h13" />
        </svg>
      );
    case "outerwear":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" className={cls} aria-hidden="true">
          <path d="M5 2.5 2.5 5l1 2.5L5 7v6.5h6V7l1.5.5 1-2.5L11 2.5 8 5 5 2.5Z" />
        </svg>
      );
    case "outfit":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" className={cls} aria-hidden="true">
          <path d="M5 2h6l2 3-2 1.5V14H5V6.5L3 5l2-3ZM8 5v9" />
        </svg>
      );
    case "accessory":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" className={cls} aria-hidden="true">
          <circle cx="8" cy="6.5" r="3" />
          <path d="M6.2 9.2 5 14l3-1.6L11 14 9.8 9.2" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" className={cls} aria-hidden="true">
          <path d="M5 8V4.5a1 1 0 0 1 2 0V7m0-3.5a1 1 0 0 1 2 0V7m0-2.5a1 1 0 0 1 2 0V9c0 2.8-1.8 4.5-4 4.5S3 12 3 9.5V7a1 1 0 0 1 2 0" />
        </svg>
      );
  }
}

function HairlineStepper({
  label,
  value,
  onPrev,
  onNext,
  compact = false,
}: {
  label: string;
  value: string;
  onPrev: () => void;
  onNext: () => void;
  compact?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-2 ${
        compact ? "py-1" : "border-b border-[#28221c] py-2.5"
      }`}
    >
      <span className="font-mono text-[0.62rem] uppercase tracking-[0.14em] text-[#968c7d]">
        {label}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onPrev}
          aria-label={`Previous ${label}`}
          className="inline-flex h-7 w-6 items-center justify-center text-[0.68rem] text-[#8d8476] transition-colors hover:text-[#d9a952]"
        >
          &#9664;
        </button>
        <span
          className={`${
            compact ? "min-w-[54px]" : "min-w-[116px]"
          } truncate text-center font-display text-[0.76rem] font-medium uppercase tracking-[0.09em] text-[#f4eee1]`}
        >
          {value || "—"}
        </span>
        <button
          type="button"
          onClick={onNext}
          aria-label={`Next ${label}`}
          className="inline-flex h-7 w-6 items-center justify-center text-[0.68rem] text-[#8d8476] transition-colors hover:text-[#d9a952]"
        >
          &#9654;
        </button>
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

interface PortraitTake {
  url: string;
  label: string;
  sig: string;
}

interface NewStoryModalProps {
  open: boolean;
  onClose: () => void;
  status: ServerStatus | null;
  modelConfig: ModelConfig;
  onChangeModelConfig: (updater: (prev: ModelConfig) => ModelConfig) => void;
  onOpenSettings: () => void;
}

export function NewStoryModal({
  open,
  onClose,
  status,
  modelConfig,
  onChangeModelConfig,
  onOpenSettings,
}: NewStoryModalProps) {
  const router = useRouter();
  const wasOpenRef = useRef(false);

  const [step, setStep] = useState<StudioStep>("world");
  const [worldQuip, setWorldQuip] = useState<string>(WORLD_QUIPS[0]);
  const [characterQuip, setCharacterQuip] = useState<string>(CHARACTER_QUIPS[0]);

  // Act 1 & 2 — World pitching
  const [worldInput, setWorldInput] = useState("");
  const [worldMessages, setWorldMessages] = useState<SessionZeroMessage[]>([]);
  const [worldQuickReplies, setWorldQuickReplies] = useState<string[]>([]);
  const [worldSeeds, setWorldSeeds] = useState<WorldSeedOption[]>([]);
  const [selectedSeedId, setSelectedSeedId] = useState<string | null>(null);
  const [hoveredSeedId, setHoveredSeedId] = useState<string | null>(null);
  const [worldHistoryOpen, setWorldHistoryOpen] = useState(false);
  const [worldBusy, setWorldBusy] = useState(false);

  // Act 2.5 — Art Vibes Visual Contact Sheet
  const [vibeInput, setVibeInput] = useState("");
  const [vibeGmReply, setVibeGmReply] = useState<string>(
    "Tell me the visual medium you crave — or let me paint three contrasting directions side-by-side."
  );
  const [vibeCandidates, setVibeCandidates] = useState<ArtVibeCandidate[]>([]);
  const [paintingVibeIds, setPaintingVibeIds] = useState<Record<string, boolean>>({});
  const [vibesBusy, setVibesBusy] = useState(false);
  const [selectedVibeId, setSelectedVibeId] = useState<string | null>(null);
  const [reuseVibeBackdrop, setReuseVibeBackdrop] = useState(true);

  // Act 3 — Character pitching
  const [characterWorldId, setCharacterWorldId] = useState<string | null>(null);
  const [characterInput, setCharacterInput] = useState("");
  const [characterMessages, setCharacterMessages] = useState<SessionZeroMessage[]>([]);
  const [characterQuickReplies, setCharacterQuickReplies] = useState<string[]>([]);
  const [characterConcepts, setCharacterConcepts] = useState<CharacterConceptOption[]>([]);
  const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(null);
  const [hoveredCharacterId, setHoveredCharacterId] = useState<string | null>(null);
  const [characterHistoryOpen, setCharacterHistoryOpen] = useState(false);
  const [characterBusy, setCharacterBusy] = useState(false);

  // Act 4 — Pre-filled Atelier
  const [atelierTab, setAtelierTab] = useState<AtelierTab>("character");
  const [charSubTab, setCharSubTab] = useState<CharacterSubTab>("identity");
  const [updatedTabs, setUpdatedTabs] = useState<Partial<Record<AtelierTab, boolean>>>({});
  const [appliedWorldId, setAppliedWorldId] = useState<string | null>(null);
  const [appliedCharacterId, setAppliedCharacterId] = useState<string | null>(null);
  const [folioMessages, setFolioMessages] = useState<SessionZeroMessage[]>([]);
  const [folioQuickReplies, setFolioQuickReplies] = useState<string[]>(FOLIO_DEFAULT_SPARKS);
  const [folioInput, setFolioInput] = useState("");
  const [folioHistoryOpen, setFolioHistoryOpen] = useState(false);
  const [folioChatBusy, setFolioChatBusy] = useState(false);

  // World & Tone state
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

  // Deep Character Creator state
  const [protName, setProtName] = useState("");
  const [protArchetype, setProtArchetype] = useState("");
  const [protFlaw, setProtFlaw] = useState("");
  const [protTraits, setProtTraits] = useState<ProtagonistTraits>(DEFAULT_TRAITS);
  const [protAppearanceManual, setProtAppearanceManual] = useState("");
  const [protSecret, setProtSecret] = useState("");
  const [protCondition, setProtCondition] = useState("");
  const [equipped, setEquipped] = useState<Record<EquipmentSlot, string>>(emptyEquipped);
  const [gearTouched, setGearTouched] = useState(false);
  const [voices, setVoices] = useState<StoryVoice[]>(() => buildStarterVoices());
  const [castMode, setCastMode] = useState<CastMode>("gm-auto");
  const [castList, setCastList] = useState<CastDraftItem[]>([]);

  // Live Previews & Portrait Takes History
  const [previewLocationUrl, setPreviewLocationUrl] = useState<string | null>(null);
  const [previewProtagonistUrl, setPreviewProtagonistUrl] = useState<string | null>(null);
  const [paintedSig, setPaintedSig] = useState<string | null>(null);
  const [portraitTakes, setPortraitTakes] = useState<PortraitTake[]>([]);
  const [autoRepaint, setAutoRepaint] = useState(false);
  const [paintingKind, setPaintingKind] = useState<"location" | "protagonist" | null>(null);
  const [paintingVoiceIds, setPaintingVoiceIds] = useState<Record<string, boolean>>({});

  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Elapsed timers, live multi-step progress & abort controllers
  const [worldStartedAt, setWorldStartedAt] = useState<number | undefined>(undefined);
  const [vibesStartedAt, setVibesStartedAt] = useState<number | undefined>(undefined);
  const [vibeProgress, setVibeProgress] = useState<StreamProgressPayload | null>(null);
  const [characterStartedAt, setCharacterStartedAt] = useState<number | undefined>(undefined);
  const [previewStartedAt, setPreviewStartedAt] = useState<number | undefined>(undefined);
  const [voicesStartedAt, setVoicesStartedAt] = useState<number | undefined>(undefined);
  const [folioStartedAt, setFolioStartedAt] = useState<number | undefined>(undefined);
  const [createStartedAt, setCreateStartedAt] = useState<number | undefined>(undefined);
  const [createProgress, setCreateProgress] = useState<StreamProgressPayload | null>(null);

  const worldAbortRef = useRef<AbortController | null>(null);
  const vibesAbortRef = useRef<AbortController | null>(null);
  const characterAbortRef = useRef<AbortController | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const voicesAbortRef = useRef<AbortController | null>(null);
  const folioAbortRef = useRef<AbortController | null>(null);
  const createAbortRef = useRef<AbortController | null>(null);

  const resetCreation = () => {
    createAbortRef.current = null;
    setCreating(false);
    setCreateStartedAt(undefined);
    setCreateProgress(null);
  };

  const abortAllPending = () => {
    worldAbortRef.current?.abort();
    worldAbortRef.current = null;
    vibesAbortRef.current?.abort();
    vibesAbortRef.current = null;
    characterAbortRef.current?.abort();
    characterAbortRef.current = null;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    voicesAbortRef.current?.abort();
    voicesAbortRef.current = null;
    folioAbortRef.current?.abort();
    folioAbortRef.current = null;
    createAbortRef.current?.abort();
    createAbortRef.current = null;
  };

  useEffect(() => {
    return () => abortAllPending();
  }, []);

  const formatModelRunDetail = (kind: "text" | "image"): string => {
    if (kind === "image") {
      const imgMeta = getImageProviderMeta(modelConfig.imageProvider);
      return `${imgMeta.label} · ${modelConfig.imageModel}`;
    }
    const textMeta = getTextProviderMeta(modelConfig.textProvider);
    if (modelConfig.textProvider === "mock") {
      return `${textMeta.label} · ${modelConfig.textModel}`;
    }
    const effort = resolveEffectiveReasoningEffort(modelConfig);
    const effortLabel =
      effort && effort !== "default"
        ? ` · ${formatReasoningEffortLabel(effort)} effort`
        : "";
    return `${textMeta.label} · ${modelConfig.textModel}${effortLabel}`;
  };

  useEffect(() => {
    if (!open) {
      abortAllPending();
      resetCreation();
      wasOpenRef.current = false;
      return;
    }
    if (open && !wasOpenRef.current) {
      setError(null);
      setWorldQuip((prev) => pickDifferentQuip(WORLD_QUIPS, prev));
      setCharacterQuip((prev) => pickDifferentQuip(CHARACTER_QUIPS, prev));
    }
    wasOpenRef.current = open;
  }, [open]);

  const selectedWorld = worldSeeds.find((s) => s.id === selectedSeedId) ?? null;
  const activeDossierWorld =
    worldSeeds.find((s) => s.id === (hoveredSeedId ?? selectedSeedId)) ??
    selectedWorld ??
    worldSeeds[0] ??
    null;

  const selectedCharacter =
    characterConcepts.find((c) => c.id === selectedCharacterId) ?? null;
  const activeDossierChar =
    characterConcepts.find((c) => c.id === (hoveredCharacterId ?? selectedCharacterId)) ??
    selectedCharacter ??
    characterConcepts[0] ??
    null;

  const selectedVibe =
    vibeCandidates.find((v) => v.id === selectedVibeId) ?? null;

  const composedLook = useMemo(
    () => composeAppearanceFromTraits(protTraits, protAppearanceManual),
    [protTraits, protAppearanceManual]
  );

  const currentLookSignature = useMemo(
    () =>
      [
        composedLook.visualPrompt,
        artStyle,
        equipped.head,
        equipped.outerwear,
        equipped.outfit,
        equipped.accessory,
        equipped.leftHand,
        equipped.rightHand,
        protCondition,
      ].join("|"),
    [composedLook.visualPrompt, artStyle, equipped, protCondition]
  );

  const isMockImages = modelConfig.imageProvider === "mock";
  const liveEaselUrl = previewProtagonistUrl
    ? previewProtagonistUrl
    : isMockImages
      ? pickDemoProtagonistPortrait(
          title || selectedWorld?.title || "",
          equipped,
          composedLook.visualPrompt
        )
      : null;

  const lookDirty = Boolean(
    previewProtagonistUrl && paintedSig && paintedSig !== currentLookSignature
  );

  // Subtle backdrop cross-fade: chosen scene art or vibe plate paints the dark-linen stage
  const studioBackdropUrl =
    previewLocationUrl || selectedVibe?.imageUrl || TITLE_CANVAS_URL;

  const totalVoicePoints = voices.reduce((acc, v) => acc + v.startingLevel, 0);
  const pointsRemaining = VOICE_POINT_BUDGET - totalVoicePoints;
  const ptsWord = Math.abs(pointsRemaining) === 1 ? "pt" : "pts";
  const equippedCount = EQUIPMENT_SLOTS.filter((s) => equipped[s.slot]?.trim()).length;
  const activeCastCount =
    castMode === "custom" ? castList.filter((c) => c.name.trim()).length : 0;

  const liveManifestParts = [
    protTraits.age,
    protTraits.build,
    [protTraits.hairColor, protTraits.hairStyle].filter(Boolean).join(" "),
    protTraits.distinctiveMark && protTraits.distinctiveMark !== "None"
      ? protTraits.distinctiveMark
      : null,
    equipped.outerwear || equipped.outfit || null,
  ].filter(Boolean) as string[];

  const setTrait = (key: keyof ProtagonistTraits, val: string) => {
    setProtTraits((prev) => ({ ...prev, [key]: val }));
  };

  const resetAll = () => {
    setStep("world");
    setWorldQuip((prev) => pickDifferentQuip(WORLD_QUIPS, prev));
    setCharacterQuip((prev) => pickDifferentQuip(CHARACTER_QUIPS, prev));
    setWorldInput("");
    setWorldMessages([]);
    setWorldQuickReplies([]);
    setWorldSeeds([]);
    setSelectedSeedId(null);
    setHoveredSeedId(null);
    setWorldHistoryOpen(false);
    setVibeInput("");
    setVibeCandidates([]);
    setSelectedVibeId(null);
    setVibeGmReply(
      "Tell me the visual medium you crave — or let me paint three contrasting directions side-by-side."
    );
    setCharacterWorldId(null);
    setCharacterInput("");
    setCharacterMessages([]);
    setCharacterQuickReplies([]);
    setCharacterConcepts([]);
    setSelectedCharacterId(null);
    setHoveredCharacterId(null);
    setCharacterHistoryOpen(false);
    setAppliedWorldId(null);
    setAppliedCharacterId(null);
    setFolioMessages([]);
    setFolioQuickReplies(FOLIO_DEFAULT_SPARKS);
    setFolioInput("");
    setFolioHistoryOpen(false);
    setUpdatedTabs({});
    setAtelierTab("character");
    setCharSubTab("identity");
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
    setProtTraits(DEFAULT_TRAITS);
    setProtAppearanceManual("");
    setProtSecret("");
    setProtCondition("");
    setEquipped(emptyEquipped());
    setGearTouched(false);
    setVoices(buildStarterVoices());
    setCastMode("gm-auto");
    setCastList([]);
    setPreviewLocationUrl(null);
    setPreviewProtagonistUrl(null);
    setPaintedSig(null);
    setPortraitTakes([]);
    setError(null);
  };

  // --- API Actions ---

  const pitchWorlds = async (opts: { prompt: string; surpriseMe: boolean }) => {
    if (worldBusy) return;
    setError(null);
    const clean = opts.prompt.trim();
    const userMsgText = opts.surpriseMe
      ? "Surprise me — craft 5 wildly distinct worlds."
      : clean || "Surprise me — craft 5 wildly distinct worlds.";
    const nextMessages: SessionZeroMessage[] = [
      ...worldMessages,
      { role: "user", text: userMsgText },
    ];
    setWorldMessages(nextMessages);
    setWorldInput("");
    setWorldBusy(true);
    setWorldStartedAt(Date.now());
    worldAbortRef.current?.abort();
    const controller = new AbortController();
    worldAbortRef.current = controller;

    try {
      const res = await fetch("/api/stories/session-zero/pitch", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...buildProviderKeyHeaders(modelConfig.textProvider, undefined),
        },
        body: JSON.stringify({
          stage: "world",
          prompt: opts.surpriseMe ? "" : clean,
          surpriseMe: opts.surpriseMe || !clean,
          messages: nextMessages.slice(-24),
          currentSeeds:
            opts.surpriseMe || worldSeeds.length === 0 ? undefined : worldSeeds,
          selectedSeedId:
            opts.surpriseMe || !selectedSeedId ? undefined : selectedSeedId,
          modelConfig,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as ClientApiErrorBody & {
        gmReply?: string;
        quickReplies?: string[];
        selectedSeedId?: string | null;
        seeds?: WorldSeedOption[];
      };
      if (!res.ok || !data.gmReply || !data.seeds) {
        throw new Error(
          formatClientApiError(res, data, "Could not pitch worlds right now.")
        );
      }
      setWorldSeeds(data.seeds);
      const nextSelected =
        data.selectedSeedId ??
        (opts.surpriseMe || !selectedSeedId
          ? data.seeds[0]?.id ?? null
          : selectedSeedId);
      setSelectedSeedId(nextSelected);
      setHoveredSeedId(null);
      setWorldMessages((prev) => [...prev, { role: "gm", text: data.gmReply! }]);
      setWorldQuickReplies(data.quickReplies ?? []);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(
        err instanceof Error ? err.message : "Could not pitch worlds right now."
      );
    } finally {
      if (worldAbortRef.current === controller) {
        worldAbortRef.current = null;
      }
      setWorldBusy(false);
      setWorldStartedAt(undefined);
    }
  };

  const paintSingleVibePlate = async (
    candidate: ArtVibeCandidate,
    signal?: AbortSignal
  ) => {
    setPaintingVibeIds((prev) => ({ ...prev, [candidate.id]: true }));
    try {
      const locTitle =
        selectedWorld?.title || title.trim() || "Untitled Story";
      const locGenre =
        selectedWorld?.genre || genre.trim() || "Literary Fiction";
      const res = await fetch("/api/stories/preview-art", {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/json",
          ...buildProviderKeyHeaders(undefined, modelConfig.imageProvider),
        },
        body: JSON.stringify({
          kind: "location",
          title: locTitle,
          genre: locGenre,
          artStyle: candidate.artStyle,
          demoArtHint: candidate.demoArtKey,
          location: {
            id: slugifyVoiceId(
              selectedWorld?.locationName || locationDraft.name || "vibe-plate"
            ),
            name:
              selectedWorld?.locationName || locationDraft.name || locTitle,
            description:
              selectedWorld?.locationDescription ||
              locationDraft.description ||
              premise.trim() ||
              "An atmospheric opening setting.",
            visualPrompt:
              selectedWorld?.locationVisualPrompt ||
              locationDraft.visualPrompt ||
              undefined,
            moodColor: candidate.palette[2] || "#d9a952",
            mood: "mysterious",
          },
          modelConfig,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as ClientApiErrorBody & {
        url?: string;
      };
      if (!res.ok || !data.url) {
        throw new Error(
          formatClientApiError(res, data, "Could not paint visual sample.")
        );
      }
      setVibeCandidates((prev) =>
        prev.map((c) =>
          c.id === candidate.id ? { ...c, imageUrl: data.url } : c
        )
      );
      if (selectedVibeId === candidate.id && reuseVibeBackdrop) {
        setPreviewLocationUrl(data.url);
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(
        err instanceof Error ? err.message : "Could not paint visual sample."
      );
    } finally {
      setPaintingVibeIds((prev) => ({ ...prev, [candidate.id]: false }));
    }
  };

  const generateAndPaintVibes = async (opts?: {
    userNote?: string;
    likedCandidate?: ArtVibeCandidate;
  }) => {
    if (vibesBusy) return;
    setError(null);
    setVibesBusy(true);
    setVibesStartedAt(Date.now());
    setVibeProgress({
      step: "directions",
      percent: 15,
      label: "Designing 3 visual directions…",
      detail: formatModelRunDetail("text"),
    });
    vibesAbortRef.current?.abort();
    const controller = new AbortController();
    vibesAbortRef.current = controller;
    if (opts?.userNote) setVibeInput("");
    try {
      const res = await fetch("/api/stories/session-zero/art-vibes", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...buildProviderKeyHeaders(modelConfig.textProvider, undefined),
        },
        body: JSON.stringify({
          title: selectedWorld?.title || title.trim() || "Untitled Story",
          genre: selectedWorld?.genre || genre.trim() || "Literary Noir",
          premise:
            selectedWorld?.pitch ||
            premise.trim() ||
            "An atmospheric literary story.",
          locationName: selectedWorld?.locationName || locationDraft.name,
          locationDescription:
            selectedWorld?.locationDescription || locationDraft.description,
          userNote: opts?.userNote?.trim() || undefined,
          likedCandidate: opts?.likedCandidate,
          modelConfig,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as ClientApiErrorBody & {
        gmReply?: string;
        candidates?: ArtVibeCandidate[];
      };
      if (!res.ok || !data.candidates || data.candidates.length === 0) {
        throw new Error(
          formatClientApiError(res, data, "Could not draft art directions.")
        );
      }
      setVibeGmReply(data.gmReply || "Compare these three directions side-by-side.");
      setVibeCandidates(data.candidates);
      setVibesBusy(false);

      // Paint all 3 samples in parallel with live k-of-N progress updates
      const totalPlates = data.candidates.length;
      let donePlates = 0;
      setVibeProgress({
        step: "plates",
        percent: 38,
        completed: 0,
        total: totalPlates,
        label: `Painting sample plates (0 of ${totalPlates})…`,
        detail: formatModelRunDetail("image"),
      });
      await Promise.allSettled(
        data.candidates.map((cand) =>
          paintSingleVibePlate(cand, controller.signal).finally(() => {
            if (controller.signal.aborted) return;
            donePlates += 1;
            const pct = 38 + Math.round((donePlates / totalPlates) * 62);
            setVibeProgress({
              step: "plates",
              percent: pct,
              completed: donePlates,
              total: totalPlates,
              label: `Painting sample plates (${donePlates} of ${totalPlates})…`,
              detail: formatModelRunDetail("image"),
            });
          })
        )
      );
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(
        err instanceof Error ? err.message : "Could not draft art directions."
      );
    } finally {
      if (vibesAbortRef.current === controller) {
        vibesAbortRef.current = null;
      }
      setVibesBusy(false);
      setVibesStartedAt(undefined);
      setVibeProgress(null);
    }
  };

  const selectVibe = (candidate: ArtVibeCandidate) => {
    setSelectedVibeId(candidate.id);
    setArtStyle(candidate.artStyle);
    if (candidate.imageUrl && reuseVibeBackdrop) {
      setPreviewLocationUrl(candidate.imageUrl);
    }
  };

  const enterCharacterStep = () => {
    if (selectedWorld && characterWorldId !== selectedWorld.id) {
      setCharacterWorldId(selectedWorld.id);
      setCharacterConcepts([]);
      setSelectedCharacterId(null);
      setHoveredCharacterId(null);
      setCharacterMessages([]);
      setCharacterQuickReplies([]);
      setCharacterInput("");
      setCharacterHistoryOpen(false);
      setCharacterQuip((prev) => pickDifferentQuip(CHARACTER_QUIPS, prev));
    }
    setError(null);
    setStep("character");
  };

  const pitchCharacters = async (opts: { prompt: string; surpriseMe: boolean }) => {
    if (characterBusy || !selectedWorld) return;
    setError(null);
    const clean = opts.prompt.trim();
    const userMsgText = opts.surpriseMe
      ? "Surprise me — cast 5 very different protagonists."
      : clean || "Surprise me — cast 5 very different protagonists.";
    const nextMessages: SessionZeroMessage[] = [
      ...characterMessages,
      { role: "user", text: userMsgText },
    ];
    setCharacterMessages(nextMessages);
    setCharacterInput("");
    setCharacterBusy(true);
    setCharacterStartedAt(Date.now());
    characterAbortRef.current?.abort();
    const controller = new AbortController();
    characterAbortRef.current = controller;

    try {
      const res = await fetch("/api/stories/session-zero/pitch", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...buildProviderKeyHeaders(modelConfig.textProvider, undefined),
        },
        body: JSON.stringify({
          stage: "character",
          selectedWorld,
          prompt: opts.surpriseMe ? "" : clean,
          surpriseMe: opts.surpriseMe || !clean,
          messages: nextMessages.slice(-24),
          currentCharacters:
            opts.surpriseMe || characterConcepts.length === 0
              ? undefined
              : characterConcepts,
          selectedCharacterId:
            opts.surpriseMe || !selectedCharacterId
              ? undefined
              : selectedCharacterId,
          modelConfig,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as ClientApiErrorBody & {
        gmReply?: string;
        quickReplies?: string[];
        selectedCharacterId?: string | null;
        characters?: CharacterConceptOption[];
      };
      if (!res.ok || !data.gmReply || !data.characters) {
        throw new Error(
          formatClientApiError(
            res,
            data,
            "Could not pitch characters right now."
          )
        );
      }
      setCharacterConcepts(data.characters);
      const nextSelected =
        data.selectedCharacterId ??
        (opts.surpriseMe || !selectedCharacterId
          ? data.characters[0]?.id ?? null
          : selectedCharacterId);
      setSelectedCharacterId(nextSelected);
      setHoveredCharacterId(null);
      setCharacterMessages((prev) => [
        ...prev,
        { role: "gm", text: data.gmReply! },
      ]);
      setCharacterQuickReplies(data.quickReplies ?? []);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(
        err instanceof Error
          ? err.message
          : "Could not pitch characters right now."
      );
    } finally {
      if (characterAbortRef.current === controller) {
        characterAbortRef.current = null;
      }
      setCharacterBusy(false);
      setCharacterStartedAt(undefined);
    }
  };

  const applySelectionsToAtelier = (targetTab: AtelierTab = "character") => {
    if (selectedWorld && appliedWorldId !== selectedWorld.id) {
      setTitle(selectedWorld.title);
      setGenre(selectedWorld.genre);
      setPremise(selectedWorld.pitch);
      setOpeningHook(selectedWorld.openingHook);
      setDirectorNotes(selectedWorld.directorNotes ?? "");
      if (!selectedVibe) {
        setArtStyle(selectedWorld.artStyle || DEFAULT_ART_STYLE);
      }
      setToneDials(selectedWorld.toneDials);
      setLocationDraft({
        id: slugifyVoiceId(selectedWorld.locationName || selectedWorld.id),
        name: selectedWorld.locationName,
        description: selectedWorld.locationDescription,
        visualPrompt: selectedWorld.locationVisualPrompt,
        moodColor: selectedWorld.moodColor,
      });
      if (!selectedVibe?.imageUrl) {
        setPreviewLocationUrl(null);
      }
      setAppliedWorldId(selectedWorld.id);
    }

    if (selectedVibe) {
      setArtStyle(selectedVibe.artStyle);
      if (selectedVibe.imageUrl && reuseVibeBackdrop) {
        setPreviewLocationUrl(selectedVibe.imageUrl);
      }
    }

    if (selectedCharacter && appliedCharacterId !== selectedCharacter.id) {
      setProtName(selectedCharacter.name);
      setProtArchetype(selectedCharacter.archetype);
      setProtFlaw(selectedCharacter.flaw);
      setProtAppearanceManual(selectedCharacter.appearance);
      if (selectedCharacter.traits) {
        setProtTraits({ ...DEFAULT_TRAITS, ...selectedCharacter.traits });
      }
      setProtCondition(selectedCharacter.conditionNote);
      setProtSecret(selectedCharacter.goalOrSecret);
      setEquipped(equippedToRecord(selectedCharacter.startingEquipped));
      setGearTouched(true);
      if (selectedCharacter.voices.length > 0) {
        setVoices(selectedCharacter.voices.map((v) => ({ ...v })));
      }
      setPreviewProtagonistUrl(null);
      setPaintedSig(null);
      setAppliedCharacterId(selectedCharacter.id);
    }

    if (folioMessages.length === 0 && (selectedWorld || selectedCharacter)) {
      const worldPart = selectedWorld ? `"${selectedWorld.title}"` : "your story";
      const charPart = selectedCharacter
        ? ` as ${selectedCharacter.name} (${selectedCharacter.archetype})`
        : "";
      setFolioMessages([
        {
          role: "gm",
          text: `Your Atelier is ready for ${worldPart}${charPart}. Shape their face, coat, scars, or inner voices — watch the portrait easel update beside you — or launch Turn 1 anytime.`,
        },
      ]);
    }
    setUpdatedTabs({});
    setAtelierTab(targetTab);
    setError(null);
    setStep("atelier");
  };

  const paintPreview = async (kind: "protagonist" | "location") => {
    setError(null);
    setPaintingKind(kind);
    setPreviewStartedAt(Date.now());
    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    const sigSnapshot = currentLookSignature;
    try {
      const res = await fetch("/api/stories/preview-art", {
        method: "POST",
        signal: controller.signal,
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
                  appearance: composedLook.appearance,
                  visualPrompt: composedLook.visualPrompt,
                  traits: protTraits,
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
      const data = (await res.json().catch(() => ({}))) as ClientApiErrorBody & {
        url?: string;
      };
      if (!res.ok || !data.url) {
        throw new Error(
          formatClientApiError(res, data, "Could not paint preview artwork.")
        );
      }
      if (kind === "protagonist") {
        setPreviewProtagonistUrl(data.url);
        setPaintedSig(sigSnapshot);
        setPortraitTakes((prev) => {
          const take: PortraitTake = {
            url: data.url!,
            label: `${equipped.outerwear || protTraits.hairStyle || "Take"} · ${prev.length + 1}`,
            sig: sigSnapshot,
          };
          return [take, ...prev.filter((t) => t.url !== data.url)].slice(0, 4);
        });
      } else {
        setPreviewLocationUrl(data.url);
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(
        err instanceof Error ? err.message : "Could not paint preview artwork."
      );
    } finally {
      if (previewAbortRef.current === controller) {
        previewAbortRef.current = null;
      }
      setPaintingKind(null);
      setPreviewStartedAt(undefined);
    }
  };

  // Optional debounced auto-repaint when user enables Auto-Repaint inside Atelier
  useEffect(() => {
    if (!autoRepaint || step !== "atelier" || atelierTab !== "character") return;
    if (paintingKind !== null || currentLookSignature === paintedSig) return;
    const timer = setTimeout(() => {
      void paintPreview("protagonist");
    }, 950);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRepaint, step, atelierTab, currentLookSignature]);

  const buildCurrentBlueprint = (): StoryBlueprint => {
    const cleanedEq = cleanEquippedPayload(equipped, gearTouched || equippedCount > 0);
    const clampedEq: Partial<EquippedLoadout> = {};
    for (const [k, v] of Object.entries(cleanedEq) as Array<
      [keyof EquippedLoadout, string | null | undefined]
    >) {
      if (typeof v === "string" && v.trim()) {
        clampedEq[k] = clampClient(v, 150);
      } else if (v === null) {
        clampedEq[k] = null;
      }
    }
    const gearItems = Object.values(clampedEq).filter(
      (v): v is string => typeof v === "string" && v.trim().length > 0
    );
    const fallbackTitle = clampClient(title, 150) || "Untitled Story";
    const fallbackPremise =
      clampClient(premise, 2400) ||
      "An interactive literary story shaped in Session Zero.";

    return {
      openingHook: clampClient(openingHook, 1550) || fallbackPremise.slice(0, 1550),
      ...(directorNotes.trim()
        ? { directorNotes: clampClient(directorNotes, 1950) }
        : {}),
      toneDials,
      castMode,
      location: {
        id: slugifyVoiceId(locationDraft.id || locationDraft.name || "opening-scene"),
        name:
          clampClient(locationDraft.name, 150) || `${fallbackTitle} — Opening`,
        description:
          clampClient(locationDraft.description, 950) ||
          fallbackPremise.slice(0, 180),
        visualPrompt:
          clampClient(locationDraft.visualPrompt, 1150) ||
          clampClient(locationDraft.description, 1150) ||
          `${fallbackTitle} opening backdrop`,
        moodColor: /^#[0-9a-fA-F]{6}$/.test(locationDraft.moodColor)
          ? locationDraft.moodColor
          : "#d9a952",
      },
      protagonist: {
        name: clampClient(protName, 115) || "The Drifter",
        archetype: clampClient(protArchetype, 150) || "Investigator",
        ...(protFlaw.trim() ? { flaw: clampClient(protFlaw, 220) } : {}),
        appearance: clampClient(composedLook.appearance, 1150),
        visualPrompt: clampClient(composedLook.visualPrompt, 1150),
        traits: protTraits,
        conditionNote:
          clampClient(protCondition, 480) || "Steady, alert, and watchful.",
        ...(protSecret.trim()
          ? { goalOrSecret: clampClient(protSecret, 750) }
          : {}),
        startingGear: gearItems,
        ...(Object.keys(clampedEq).length > 0
          ? { startingEquipped: clampedEq }
          : {}),
      },
      cast:
        castMode === "custom"
          ? castList
              .filter((c) => c.name.trim().length > 0)
              .map((c, idx) => ({
                id: slugifyVoiceId(c.id || c.name || `npc-${idx + 1}`),
                name: clampClient(c.name, 115),
                role: clampClient(c.role, 150) || "Contact",
                bio:
                  clampClient(c.bio, 760) || "Keeps their real motives close.",
                visualPrompt:
                  clampClient(c.visualPrompt, 950) ||
                  `${clampClient(c.name, 80)}, ${clampClient(c.role, 60) || "character"}. Portrait`,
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
              name: clampClient(v.name, 58) || `Voice ${idx + 1}`,
              persona:
                clampClient(v.persona, 480) ||
                "Watches closely from inside your head.",
              color: /^#[0-9a-fA-F]{6}$/.test(v.color)
                ? v.color
                : VOICE_PALETTE[idx % VOICE_PALETTE.length],
              startingLevel: Math.max(1, Math.min(8, Math.round(v.startingLevel))),
              ...(v.visualPrompt?.trim()
                ? { visualPrompt: clampClient(v.visualPrompt, 780) }
                : {}),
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
    const touched: Partial<Record<AtelierTab, boolean>> = {};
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
    if (bp.location) setLocationDraft(bp.location);
    const p = bp.protagonist;
    if (p.name !== protName || p.archetype !== protArchetype || (p.flaw ?? "") !== protFlaw) {
      touched.character = true;
    }
    setProtName(p.name);
    setProtArchetype(p.archetype);
    setProtFlaw(p.flaw ?? "");
    if (p.appearance) setProtAppearanceManual(p.appearance);
    setProtCondition(p.conditionNote);
    if (p.goalOrSecret !== undefined) setProtSecret(p.goalOrSecret);
    if (p.startingEquipped) {
      setEquipped(equippedToRecord(p.startingEquipped));
      setGearTouched(true);
    }
    if (bp.voices && bp.voices.length > 0) setVoices(bp.voices);
    if (bp.castMode === "custom" && bp.cast.length > 0) {
      setCastMode("custom");
      setCastList(bp.cast.map((c) => ({ ...c })));
      touched.cast = true;
    }
    setUpdatedTabs((prev) => ({
      ...prev,
      ...Object.fromEntries(
        Object.entries(touched).filter(([tab]) => tab !== atelierTab)
      ),
    }));
  };

  const sendFolioMessage = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || folioChatBusy) return;
    setError(null);
    const nextMessages: SessionZeroMessage[] = [
      ...folioMessages,
      { role: "user", text: clean },
    ];
    setFolioMessages(nextMessages);
    setFolioInput("");
    setFolioChatBusy(true);
    setFolioStartedAt(Date.now());
    folioAbortRef.current?.abort();
    const controller = new AbortController();
    folioAbortRef.current = controller;
    try {
      const res = await fetch("/api/stories/session-zero", {
        method: "POST",
        signal: controller.signal,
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
            appearance: composedLook.appearance,
            visualPrompt: composedLook.visualPrompt,
            traits: protTraits,
            conditionNote: protCondition.trim() || undefined,
            goalOrSecret: protSecret.trim() || undefined,
            startingEquipped: cleanEquippedPayload(equipped),
          },
          customVoices: voices.filter((v) => v.name.trim()).map((v) => ({
            name: v.name.trim(),
            persona: v.persona.trim() || undefined,
            color: v.color,
            startingLevel: v.startingLevel,
          })),
          existingBlueprint: buildCurrentBlueprint(),
          modelConfig,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as ClientApiErrorBody & {
        gmReply?: string;
        quickReplies?: string[];
        patchSummary?: string;
        titleSuggestion?: string | null;
        genreSuggestion?: string | null;
        premiseSuggestion?: string | null;
        blueprint?: StoryBlueprint;
      };
      if (!res.ok || !data.gmReply || !data.blueprint) {
        throw new Error(
          formatClientApiError(res, data, "GM could not answer that turn.")
        );
      }
      setFolioMessages((prev) => [
        ...prev,
        { role: "gm", text: data.gmReply!, patchSummary: data.patchSummary },
      ]);
      if (data.quickReplies?.length) setFolioQuickReplies(data.quickReplies);
      applyBlueprintFromGm(data.blueprint, {
        titleSuggestion: data.titleSuggestion ?? null,
        genreSuggestion: data.genreSuggestion ?? null,
        premiseSuggestion: data.premiseSuggestion ?? null,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(
        err instanceof Error ? err.message : "GM could not answer that turn."
      );
    } finally {
      if (folioAbortRef.current === controller) {
        folioAbortRef.current = null;
      }
      setFolioChatBusy(false);
      setFolioStartedAt(undefined);
    }
  };

  const handleBeginStory = async () => {
    if (!title.trim()) {
      setAtelierTab("world");
      setError("Give your story a title first (or roll a world in Act I).");
      return;
    }
    if (!genre.trim()) {
      setAtelierTab("world");
      setError("Add a genre or tone (e.g. Coastal Noir, Weird Western).");
      return;
    }
    if (premise.trim().length < 10) {
      setAtelierTab("world");
      setError("Write at least a sentence for your premise (10+ characters).");
      return;
    }

    setCreating(true);
    setCreateStartedAt(Date.now());
    setCreateProgress({
      step: "opening",
      percent: 8,
      label: "Writing Turn 1 opening scene…",
      detail: formatModelRunDetail("text"),
    });
    createAbortRef.current?.abort();
    const controller = new AbortController();
    createAbortRef.current = controller;
    setError(null);
    try {
      const bp = buildCurrentBlueprint();
      const res = await fetch("/api/stories", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Accept: NDJSON_CONTENT_TYPE,
          ...buildProviderKeyHeaders(
            modelConfig.textProvider,
            modelConfig.imageProvider
          ),
        },
        body: JSON.stringify({
          title: clampClient(title, 155),
          genre: clampClient(genre, 135),
          premise: clampClient(premise, 2450),
          artStyle: clampClient(artStyle, 980) || DEFAULT_ART_STYLE,
          openingHook: clampClient(openingHook, 1550) || undefined,
          directorNotes: clampClient(directorNotes, 1950) || undefined,
          toneDials,
          castMode,
          modelConfig,
          protagonistSeed: {
            name: bp.protagonist.name,
            archetype: bp.protagonist.archetype,
            flaw: bp.protagonist.flaw,
            appearance: bp.protagonist.appearance,
            visualPrompt: bp.protagonist.visualPrompt,
            traits: protTraits,
            startingEquipped: bp.protagonist.startingEquipped,
          },
          customVoices: bp.voices.map((v) => ({
            name: v.name,
            persona: v.persona || undefined,
            color: v.color,
            startingLevel: v.startingLevel,
            ...(v.visualPrompt ? { visualPrompt: v.visualPrompt } : {}),
            ...(v.portraitUrl ? { portraitUrl: v.portraitUrl } : {}),
          })),
          blueprint: bp,
        }),
      });
      const data = await readNdjsonProgressStream<{ story?: { id: string } }>(
        res,
        (evt) => {
          if (controller.signal.aborted) return;
          setCreateProgress({
            ...evt,
            detail:
              evt.detail ??
              (evt.step === "art"
                ? formatModelRunDetail("image")
                : evt.step === "opening"
                  ? formatModelRunDetail("text")
                  : undefined),
          });
        }
      );
      if (controller.signal.aborted) return;
      if (!data.story) {
        throw new Error("Failed to begin story.");
      }
      onClose();
      router.push(`/play/${data.story.id}`);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) return;
      setError(err instanceof Error ? err.message : "Failed to begin story.");
    } finally {
      // A cancelled request can finish after the player has started a retry.
      if (createAbortRef.current === controller) resetCreation();
    }
  };

  // Voice & Cast helpers
  const paintSingleVoice = async (voice: StoryVoice, signal?: AbortSignal) => {
    setPaintingVoiceIds((prev) => ({ ...prev, [voice.id]: true }));
    setVoicesStartedAt((prev) => prev ?? Date.now());
    setError(null);
    try {
      const res = await fetch("/api/stories/preview-art", {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/json",
          ...buildProviderKeyHeaders(undefined, modelConfig.imageProvider),
        },
        body: JSON.stringify({
          kind: "voice",
          title: title.trim() || selectedWorld?.title || "Untitled Story",
          genre: genre.trim() || selectedWorld?.genre || "Literary Noir",
          premise: premise.trim() || selectedWorld?.pitch || "",
          artStyle: artStyle.trim() || DEFAULT_ART_STYLE,
          voice: {
            id: voice.id,
            name: voice.name,
            persona: voice.persona,
            color: voice.color,
            visualPrompt: voice.visualPrompt?.trim() || undefined,
          },
          modelConfig,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as ClientApiErrorBody & {
        url?: string;
      };
      if (!res.ok || !data.url) {
        throw new Error(
          formatClientApiError(res, data, `Could not paint ${voice.name}.`)
        );
      }
      setVoices((prev) =>
        prev.map((v) =>
          v.id === voice.id ? { ...v, portraitUrl: data.url } : v
        )
      );
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(
        err instanceof Error ? err.message : `Could not paint ${voice.name}.`
      );
    } finally {
      setPaintingVoiceIds((prev) => {
        const next = { ...prev, [voice.id]: false };
        if (!Object.values(next).some(Boolean)) {
          setVoicesStartedAt(undefined);
        }
        return next;
      });
    }
  };

  const paintAllVoices = async () => {
    voicesAbortRef.current?.abort();
    const controller = new AbortController();
    voicesAbortRef.current = controller;
    setVoicesStartedAt(Date.now());
    try {
      await Promise.allSettled(
        voices.map((v) => paintSingleVoice(v, controller.signal))
      );
    } finally {
      if (voicesAbortRef.current === controller) {
        voicesAbortRef.current = null;
      }
    }
  };

  const adjustVoiceLevel = (index: number, delta: 1 | -1) => {
    setVoices((prev) => {
      const spent = prev.reduce((sum, v) => sum + v.startingLevel, 0);
      const current = prev[index];
      if (!current) return prev;
      if (delta === 1 && (current.startingLevel >= 8 || spent >= VOICE_POINT_BUDGET)) return prev;
      if (delta === -1 && current.startingLevel <= 1) return prev;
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
    const next = TEXT_PROVIDERS[(idx + dir + TEXT_PROVIDERS.length) % TEXT_PROVIDERS.length];
    onChangeModelConfig((prev) => ({
      ...prev,
      textProvider: next.id as TextProviderId,
      textModel: pickPreferredModelForProvider(
        next.models,
        prev.enabledTextModels?.[next.id as TextProviderId]
      ),
      ...(next.id === "custom"
        ? { customBaseUrl: prev.customBaseUrl?.trim() || "https://api.refuseless.com/v1" }
        : {}),
    }));
  };

  const cycleImageProvider = (dir: 1 | -1) => {
    const idx = IMAGE_PROVIDERS.findIndex((p) => p.id === modelConfig.imageProvider);
    const next = IMAGE_PROVIDERS[(idx + dir + IMAGE_PROVIDERS.length) % IMAGE_PROVIDERS.length];
    onChangeModelConfig((prev) => ({
      ...prev,
      imageProvider: next.id as ImageProviderId,
      imageModel: pickPreferredModelForProvider(
        next.models,
        prev.enabledImageModels?.[next.id as ImageProviderId]
      ),
      ...(next.id === "custom"
        ? { customBaseUrl: prev.customBaseUrl?.trim() || "https://api.refuseless.com/v1" }
        : {}),
    }));
  };

  const toggleVoiceQuick = () => {
    onChangeModelConfig((p) => {
      const currentlyOn = p.enableVoiceNarration && p.voiceProvider !== "off";
      if (currentlyOn) return { ...p, enableVoiceNarration: false, voiceProvider: "off" };
      if (p.voiceProvider !== "off") return { ...p, enableVoiceNarration: true };
      const localKeys = loadStoredApiKeys();
      const candidates: Array<Exclude<VoiceProviderId, "off">> = [
        "fish",
        "elevenlabs",
        "deepinfra",
        "google",
      ];
      const matched =
        candidates.find(
          (provider) =>
            Boolean(status?.profileKeys?.[provider]) ||
            Boolean(status?.configuredProviders?.[provider]) ||
            Boolean(localKeys[provider]?.trim())
        ) ?? "fish";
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

  const renderGmVoiceStrip = (opts: {
    eyebrow: string;
    messages: SessionZeroMessage[];
    historyOpen: boolean;
    onToggleHistory: () => void;
    quickReplies: string[];
    input: string;
    onInputChange: (v: string) => void;
    placeholder: string;
    busy: boolean;
    busyLabel: string;
    busyStartedAt?: number;
    onCancelBusy?: () => void;
    onSend: (text: string) => void;
    onSurprise?: () => void;
    surpriseLabel?: string;
    fallbackText?: string;
  }) => {
    const latestGm = [...opts.messages].reverse().find((m) => m.role === "gm") ?? null;
    return (
      <section className="space-y-3 border-l-2 border-[#d9a952] pl-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-[#d9a952]">
            {opts.eyebrow}
          </span>
          {opts.messages.length > 1 ? (
            <button
              type="button"
              onClick={opts.onToggleHistory}
              className="font-mono text-[0.6rem] uppercase tracking-[0.14em] text-[#968c7d] transition-colors hover:text-[#faf4e8]"
            >
              {opts.historyOpen ? "Hide History" : `History (${opts.messages.length})`}
            </button>
          ) : null}
        </div>

        {opts.historyOpen && opts.messages.length > 0 ? (
          <div className="loom-scroll max-h-44 space-y-2 overflow-y-auto border-b border-[#2b241d] pb-3">
            {opts.messages.map((msg, idx) => (
              <div key={idx} className={msg.role === "user" ? "pl-5" : ""}>
                <span className="font-mono text-[0.55rem] uppercase tracking-[0.14em] text-[#8d8476]">
                  {msg.role === "user" ? "You" : "GM"}
                </span>
                <p className="font-serif text-[0.86rem] italic leading-snug text-[#dcd3c2]">
                  {msg.text}
                </p>
                {msg.patchSummary ? (
                  <p className="font-mono text-[0.56rem] uppercase tracking-[0.1em] text-[#d9a952]">
                    &#10003; {msg.patchSummary}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-1">
            <p className="max-w-4xl font-serif text-[0.98rem] italic leading-[1.65] text-[#ede5d6]">
              {latestGm?.text ?? opts.fallbackText}
            </p>
            {latestGm?.patchSummary ? (
              <p className="font-mono text-[0.58rem] uppercase tracking-[0.12em] text-[#d9a952]">
                &#10003; Updated: {latestGm.patchSummary}
              </p>
            ) : null}
          </div>
        )}

        {opts.busy ? (
          <LoomProgressBar
            compact
            label={opts.busyLabel}
            detail={formatModelRunDetail("text")}
            startedAt={opts.busyStartedAt}
            onCancel={opts.onCancelBusy}
          />
        ) : null}

        {opts.quickReplies.length > 0 ? (
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            {opts.quickReplies.slice(0, 3).map((spark) => (
              <button
                key={spark}
                type="button"
                disabled={opts.busy}
                onClick={() => opts.onSend(spark)}
                className="loom-brush-hover py-0.5 pl-2.5 pr-2 font-serif text-[0.78rem] italic text-[#bfb39f] hover:text-[#faf4e8] disabled:opacity-45"
              >
                &rarr; {spark}
              </button>
            ))}
          </div>
        ) : null}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            opts.onSend(opts.input);
          }}
          className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-end"
        >
          <input
            type="text"
            value={opts.input}
            onChange={(e) => opts.onInputChange(e.target.value)}
            placeholder={opts.placeholder}
            className="loom-ink-input min-w-0 flex-1 py-1.5 font-serif text-[0.92rem]"
          />
          <div className="flex shrink-0 items-center gap-4">
            {opts.onSurprise ? (
              <button
                type="button"
                disabled={opts.busy}
                onClick={opts.onSurprise}
                className="font-mono text-[0.64rem] uppercase tracking-[0.14em] text-[#d9a952] underline decoration-[#d9a952]/40 underline-offset-4 transition-colors hover:text-[#faf4e8] disabled:opacity-45"
              >
                {opts.surpriseLabel ?? "Roll Fresh"}
              </button>
            ) : null}
            <button
              type="submit"
              disabled={opts.busy || !opts.input.trim()}
              className="font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#faf4e8] transition-colors hover:text-[#d9a952] disabled:opacity-35"
            >
              Send &rarr;
            </button>
          </div>
        </form>
      </section>
    );
  };

  const renderArtVibesGallery = (embedded = false) => (
    <div className="space-y-8">
      {/* Unboxed Art Director strip */}
      <section className="space-y-4 border-l-2 border-[#c95d43] pl-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-[#e07e64]">
            {embedded ? "Visual Direction · Compare & Lock" : "Session Zero · Act II — Art Direction"}
          </span>
          {selectedVibe ? (
            <span className="font-mono text-[0.6rem] uppercase tracking-[0.12em] text-[#d9a952]">
              Active: {selectedVibe.name}
            </span>
          ) : null}
        </div>
        <p className="max-w-3xl font-serif text-[0.98rem] italic leading-[1.65] text-[#ede5d6]">
          {vibeGmReply}
        </p>

        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {ART_SPARKS.map((spark) => (
            <button
              key={spark}
              type="button"
              disabled={vibesBusy}
              onClick={() => void generateAndPaintVibes({ userNote: spark })}
              className="loom-brush-hover py-0.5 pl-2 pr-1.5 font-mono text-[0.62rem] uppercase tracking-[0.1em] text-[#aba08e] hover:text-[#faf4e8] disabled:opacity-45"
            >
              {spark}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void generateAndPaintVibes({ userNote: vibeInput });
          }}
          className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-end"
        >
          <input
            type="text"
            value={vibeInput}
            onChange={(e) => setVibeInput(e.target.value)}
            placeholder="Describe any vibe — rain-soaked gouache, 70s film noir, gothic woodcut, dark anime..."
            className="loom-ink-input min-w-0 flex-1 py-1.5 font-serif text-[0.92rem]"
          />
          <div className="flex shrink-0 flex-wrap items-center gap-4">
            <button
              type="button"
              disabled={vibesBusy}
              onClick={() => void generateAndPaintVibes()}
              className="font-mono text-[0.64rem] uppercase tracking-[0.14em] text-[#d9a952] underline decoration-[#d9a952]/40 underline-offset-4 hover:text-[#faf4e8] disabled:opacity-45"
            >
              Surprise Me
            </button>
            <button
              type="submit"
              disabled={vibesBusy}
              className="loom-cut-corner inline-flex min-h-[40px] items-center gap-2 border border-[#d9a952]/70 bg-[#8e3226] px-5 font-display text-xs font-semibold uppercase tracking-[0.15em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f] disabled:opacity-50"
            >
              {vibesBusy ? "Preparing Plates..." : "Paint 3 Samples"}
            </button>
          </div>
        </form>

        {vibesBusy || vibeProgress ? (
          <div className="pt-2">
            <LoomProgressBar
              label={vibeProgress?.label ?? "Preparing art directions…"}
              detail={vibeProgress?.detail ?? formatModelRunDetail("text")}
              percent={vibeProgress?.percent ?? null}
              countLabel={
                typeof vibeProgress?.completed === "number" &&
                typeof vibeProgress?.total === "number"
                  ? `${vibeProgress.completed} of ${vibeProgress.total}`
                  : undefined
              }
              startedAt={vibesStartedAt}
              onCancel={() => {
                vibesAbortRef.current?.abort();
                vibesAbortRef.current = null;
                setVibesBusy(false);
                setVibeProgress(null);
                setVibesStartedAt(undefined);
              }}
            />
          </div>
        ) : null}
      </section>

      {/* 3-Plate Museum Contact Sheet */}
      {vibeCandidates.length > 0 ? (
        <div className="space-y-6">
          <div className="grid gap-8 md:grid-cols-3">
            {vibeCandidates.map((cand, idx) => {
              const isSelected = selectedVibeId === cand.id;
              const isPainting = Boolean(paintingVibeIds[cand.id]);
              return (
                <article key={cand.id} className="flex flex-col gap-3.5">
                  <button
                    type="button"
                    onClick={() => selectVibe(cand)}
                    className={`loom-frame-canvas group relative aspect-[16/9] w-full overflow-hidden text-left focus-visible:outline-none ${
                      isSelected ? "ring-1 ring-[#d9a952]" : ""
                    }`}
                  >
                    {cand.imageUrl ? (
                      <img
                        src={cand.imageUrl}
                        alt={cand.name}
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-[#12100d] px-4 text-center">
                        <span className="animate-pulse font-mono text-[0.62rem] uppercase tracking-[0.14em] text-[#d9a952]">
                          {isPainting ? "Painting plate..." : "Queued..."}
                        </span>
                      </div>
                    )}
                    {isPainting && cand.imageUrl ? (
                      <div className="absolute inset-0 flex items-center justify-center bg-[#0d0c0b]/60">
                        <span className="animate-pulse font-mono text-[0.6rem] uppercase tracking-[0.14em] text-[#d9a952]">
                          Repainting...
                        </span>
                      </div>
                    ) : null}
                    {isSelected ? (
                      <span className="loom-stamp absolute bottom-2.5 right-2.5 border border-[#d9a952] bg-[#0d0c0b]/88 px-2 py-0.5 text-[0.62rem] font-semibold text-[#d9a952]">
                        Chosen Vibe
                      </span>
                    ) : null}
                  </button>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="font-display text-base font-semibold uppercase tracking-[0.07em] text-[#faf4e8]">
                        <span className="mr-2 font-mono text-[0.64rem] text-[#8d8476]">
                          0{idx + 1}
                        </span>
                        {cand.name}
                      </h4>
                      <div className="flex items-center gap-1.5" aria-label="Color palette">
                        {cand.palette.slice(0, 4).map((hex, pi) => (
                          <span
                            key={`${cand.id}-${pi}`}
                            className="h-2.5 w-2.5 rotate-45 border border-[#faf4e8]/20"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                    </div>

                    <p className="font-serif text-[0.82rem] italic leading-relaxed text-[#bdb2a0]">
                      {cand.tagline}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[#26201a] pt-2 font-mono text-[0.6rem] uppercase tracking-[0.12em]">
                      <button
                        type="button"
                        onClick={() => selectVibe(cand)}
                        className={
                          isSelected
                            ? "font-semibold text-[#d9a952]"
                            : "text-[#e5dccb] hover:text-[#d9a952]"
                        }
                      >
                        {isSelected ? "✓ Selected" : "Select Vibe"}
                      </button>
                      <button
                        type="button"
                        disabled={vibesBusy}
                        onClick={() => void generateAndPaintVibes({ likedCandidate: cand })}
                        className="text-[#a99e90] hover:text-[#faf4e8] disabled:opacity-45"
                      >
                        More Like This
                      </button>
                      <button
                        type="button"
                        disabled={isPainting}
                        onClick={() => void paintSingleVibePlate(cand)}
                        className="text-[#8a8174] hover:text-[#d9a952] disabled:opacity-45"
                      >
                        Repaint
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {selectedVibe ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#2a231d] pt-3">
              <p className="max-w-3xl font-serif text-xs italic text-[#b5aa98]">
                <span className="mr-2 font-mono text-[0.58rem] uppercase not-italic tracking-[0.14em] text-[#d9a952]">
                  Locked Style Prompt:
                </span>
                {selectedVibe.artStyle}
              </p>
              <button
                type="button"
                onClick={() => {
                  const next = !reuseVibeBackdrop;
                  setReuseVibeBackdrop(next);
                  if (next && selectedVibe.imageUrl) {
                    setPreviewLocationUrl(selectedVibe.imageUrl);
                  }
                }}
                className="font-mono text-[0.6rem] uppercase tracking-[0.12em] text-[#d9a952] hover:text-[#faf4e8]"
              >
                {reuseVibeBackdrop
                  ? "◆ Reusing plate as Turn 1 backdrop"
                  : "◇ Paint fresh Turn 1 backdrop instead"}
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="loom-tape-rule py-10">
          <span className="font-serif text-sm italic text-[#8d8476]">
            Paint three samples above to compare brushwork, lighting, and palettes side-by-side
          </span>
        </div>
      )}
    </div>
  );

  const textProviderLabel =
    modelConfig.textProvider === "custom"
      ? "Custom"
      : modelConfig.textProvider === "runware"
        ? "Runware"
        : modelConfig.textProvider === "openrouter"
          ? "OpenRouter"
          : getTextProviderMeta(modelConfig.textProvider).label.split(" ")[0];

  const imageProviderLabel =
    modelConfig.imageProvider === "mock"
      ? "Demo Oil"
      : modelConfig.imageProvider === "custom"
        ? "Custom"
        : modelConfig.imageProvider === "runware"
          ? "Runware"
          : modelConfig.imageProvider === "openrouter"
            ? "OpenRouter"
            : getImageProviderMeta(modelConfig.imageProvider).label.split(" ")[0];

  const stepsNav: Array<{ id: StudioStep; num: string; label: string }> = [
    { id: "world", num: "01", label: "World" },
    { id: "vibes", num: "02", label: "Art Vibes" },
    { id: "character", num: "03", label: "Character" },
    { id: "atelier", num: "04", label: "Atelier" },
  ];

  const atelierTabs: Array<{ id: AtelierTab; label: string; meta?: string }> = [
    { id: "character", label: "Character Atelier", meta: `${equippedCount}/6` },
    { id: "world", label: "World & Tone" },
    { id: "vibes", label: "Art Vibes", meta: selectedVibe ? "Locked" : undefined },
    {
      id: "cast",
      label: "Cast",
      meta: castMode === "gm-auto" ? "Auto" : String(activeCastCount),
    },
  ];

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="New Story Atelier"
      subtitle="World · Visual Vibes · Character · Opening Folio"
      maxWidthClass="max-w-6xl"
      backdropImageUrl={studioBackdropUrl}
    >
      <div className="space-y-8">
        {/* Open hairline breadcrumb + unboxed inline engine steppers */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2c251f] pb-3.5">
          <nav aria-label="Studio chapters" className="flex flex-wrap items-center gap-3 sm:gap-4">
            {stepsNav.map((s, idx) => {
              const active = step === s.id;
              return (
                <div key={s.id} className="flex items-center gap-3 sm:gap-4">
                  <button
                    type="button"
                    onClick={() => {
                      if (s.id === "character" && selectedWorld) {
                        enterCharacterStep();
                      } else if (s.id === "atelier") {
                        applySelectionsToAtelier("character");
                      } else {
                        setStep(s.id);
                      }
                    }}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 font-display text-xs uppercase tracking-[0.15em] transition-colors ${
                      active
                        ? "font-semibold text-[#faf4e8]"
                        : "font-medium text-[#867d70] hover:text-[#e5dccb]"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rotate-45 ${
                        active ? "bg-[#d9a952]" : "bg-transparent"
                      }`}
                    />
                    <span className="font-mono text-[0.6rem] text-[#7c7366]">
                      {s.num}
                    </span>
                    <span>{s.label}</span>
                  </button>
                  {idx < stepsNav.length - 1 ? (
                    <span className="text-[#3f372e]" aria-hidden="true">
                      /
                    </span>
                  ) : null}
                </div>
              );
            })}
          </nav>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <HairlineStepper
              compact
              label="Rules"
              value={modelConfig.enableSkillChecks ? "2d6" : "Story"}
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
            <HairlineStepper
              compact
              label="Text"
              value={textProviderLabel}
              onPrev={() => cycleTextProvider(-1)}
              onNext={() => cycleTextProvider(1)}
            />
            <HairlineStepper
              compact
              label="Art"
              value={imageProviderLabel}
              onPrev={() => cycleImageProvider(-1)}
              onNext={() => cycleImageProvider(1)}
            />
            <HairlineStepper
              compact
              label="Voice"
              value={
                modelConfig.enableVoiceNarration && modelConfig.voiceProvider !== "off"
                  ? "On"
                  : "Off"
              }
              onPrev={toggleVoiceQuick}
              onNext={toggleVoiceQuick}
            />
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="font-mono text-[0.6rem] uppercase tracking-[0.14em] text-[#9c9486] hover:text-[#d9a952]"
            >
              Settings &rarr;
            </button>
          </div>
        </div>

        {/* ============================================================
            ACT 1 & 2: WORLD BLANK SLATE -> 2-COLUMN MANUSCRIPT SPREAD
           ============================================================ */}
        {step === "world" ? (
          worldSeeds.length === 0 ? (
            <div className="mx-auto max-w-2xl space-y-8 py-8 sm:py-14">
              <div className="space-y-3 text-center">
                <span className="font-mono text-[0.64rem] uppercase tracking-[0.22em] text-[#d9a952]">
                  &#9670; Chapter I · The World
                </span>
                <h2 className="loom-headline font-display text-3xl font-semibold uppercase tracking-[0.06em] text-[#faf4e8] sm:text-5xl">
                  {worldQuip}
                </h2>
                <p className="font-serif text-base italic leading-relaxed text-[#a99e90]">
                  Speak a single word, a messy premise, or leave the page blank and let five distinct worlds surface from the fog.
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void pitchWorlds({
                    prompt: worldInput,
                    surpriseMe: !worldInput.trim(),
                  });
                }}
                className="space-y-6"
              >
                <textarea
                  rows={2}
                  value={worldInput}
                  onChange={(e) => setWorldInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void pitchWorlds({
                        prompt: worldInput,
                        surpriseMe: !worldInput.trim(),
                      });
                    }
                  }}
                  placeholder="Write anything — or nothing at all..."
                  className="loom-ink-input w-full resize-none py-2.5 text-center font-serif text-lg italic text-[#faf4e8]"
                />
                <div className="flex flex-wrap items-center justify-center gap-6">
                  <button
                    type="submit"
                    disabled={worldBusy}
                    className="loom-cut-corner inline-flex min-h-[46px] items-center gap-2 border border-[#d9a952]/75 bg-[#8e3226] px-7 font-display text-sm font-semibold uppercase tracking-[0.16em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f] disabled:opacity-50"
                  >
                    <span>{worldBusy ? "Dreaming Worlds..." : "Pitch 5 Worlds"}</span>
                    <span aria-hidden="true">&rarr;</span>
                  </button>
                  <button
                    type="button"
                    disabled={worldBusy}
                    onClick={() => void pitchWorlds({ prompt: "", surpriseMe: true })}
                    className="font-mono text-[0.68rem] uppercase tracking-[0.16em] text-[#d9a952] underline decoration-[#d9a952]/45 underline-offset-8 transition-colors hover:text-[#faf4e8] disabled:opacity-50"
                  >
                    Surprise Me
                  </button>
                </div>

                {worldBusy ? (
                  <div className="mx-auto max-w-md pt-2 text-left">
                    <LoomProgressBar
                      label="Drafting 5 worlds…"
                      detail={formatModelRunDetail("text")}
                      startedAt={worldStartedAt}
                      onCancel={() => {
                        worldAbortRef.current?.abort();
                        worldAbortRef.current = null;
                        setWorldBusy(false);
                        setWorldStartedAt(undefined);
                      }}
                    />
                  </div>
                ) : null}
              </form>

              <div className="pt-4 text-center">
                <button
                  type="button"
                  onClick={() => applySelectionsToAtelier("character")}
                  className="font-mono text-[0.6rem] uppercase tracking-[0.16em] text-[#7f7668] hover:text-[#d9a952]"
                >
                  Skip straight to blank Atelier &rarr;
                </button>
              </div>
              {error ? (
                <p className="text-center font-serif text-sm italic text-[#f09e90]">
                  {error}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="space-y-8">
              {renderGmVoiceStrip({
                eyebrow: "Game Master · World Pitch",
                messages: worldMessages,
                historyOpen: worldHistoryOpen,
                onToggleHistory: () => setWorldHistoryOpen((p) => !p),
                quickReplies: worldQuickReplies,
                input: worldInput,
                onInputChange: setWorldInput,
                placeholder: selectedWorld
                  ? `Bend "${selectedWorld.title}", fuse two ideas, or roll 5 fresh worlds...`
                  : "Pick a world below to elaborate on it, or roll 5 new ones...",
                busy: worldBusy,
                busyLabel: "Shaping worlds…",
                busyStartedAt: worldStartedAt,
                onCancelBusy: () => {
                  worldAbortRef.current?.abort();
                  worldAbortRef.current = null;
                  setWorldBusy(false);
                  setWorldStartedAt(undefined);
                },
                onSend: (text) => void pitchWorlds({ prompt: text, surpriseMe: false }),
                onSurprise: () => void pitchWorlds({ prompt: "", surpriseMe: true }),
                surpriseLabel: "5 Fresh Worlds",
              })}

              {/* Asymmetric 2-Column Editorial Dossier Spread */}
              <div className="grid gap-8 border-t border-[#2c251f] pt-6 lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-12">
                <div className="divide-y divide-[#251f19]">
                  {worldSeeds.map((seed, idx) => {
                    const active = selectedSeedId === seed.id;
                    return (
                      <button
                        key={seed.id}
                        type="button"
                        onClick={() => setSelectedSeedId(seed.id)}
                        onMouseEnter={() => setHoveredSeedId(seed.id)}
                        onMouseLeave={() => setHoveredSeedId(null)}
                        aria-pressed={active}
                        className={`loom-brush-hover flex w-full items-start gap-3.5 py-4 pl-3 pr-2 text-left ${
                          active ? "border-l-[#d9a952] bg-[#d9a952]/[0.07]" : ""
                        }`}
                      >
                        <span
                          className="mt-1.5 h-2 w-2 shrink-0 rotate-45"
                          style={{
                            backgroundColor: active ? "#d9a952" : seed.moodColor,
                          }}
                        />
                        <div className="min-w-0">
                          <div className="font-mono text-[0.58rem] uppercase tracking-[0.14em] text-[#8d8476]">
                            0{idx + 1} · {seed.genre}
                          </div>
                          <div
                            className={`mt-0.5 font-display text-lg uppercase tracking-[0.06em] ${
                              active ? "font-semibold text-[#faf4e8]" : "font-medium text-[#d4cbb9]"
                            }`}
                          >
                            {seed.title}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {activeDossierWorld ? (
                  <article className="flex flex-col justify-between gap-6 py-2">
                    <div className="space-y-4">
                      <div className="flex items-center gap-3">
                        <span
                          className="h-2.5 w-2.5 rotate-45"
                          style={{ backgroundColor: activeDossierWorld.moodColor }}
                        />
                        <span className="font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#a99e90]">
                          {activeDossierWorld.genre}
                        </span>
                        <span className="font-mono text-[0.6rem] uppercase tracking-[0.12em] text-[#6d6458]">
                          · {activeDossierWorld.toneDials.darkness.replace("-", " ")}
                        </span>
                      </div>

                      <h3 className="loom-headline font-display text-3xl font-semibold uppercase leading-tight tracking-[0.05em] text-[#faf4e8] sm:text-5xl">
                        {activeDossierWorld.title}
                      </h3>

                      <p className="max-w-2xl font-serif text-[1.06rem] leading-[1.75] text-[#e3dac9]">
                        {activeDossierWorld.pitch}
                      </p>

                      <div className="space-y-1.5 border-l border-[#3e352b] pl-4">
                        <span className="font-mono text-[0.58rem] uppercase tracking-[0.16em] text-[#d9a952]">
                          Opening Moment · {activeDossierWorld.locationName}
                        </span>
                        <p className="font-serif text-sm italic leading-relaxed text-[#beb4a2]">
                          {activeDossierWorld.openingHook}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-6 border-t border-[#26201a] pt-4 font-mono text-[0.6rem] uppercase tracking-[0.14em] text-[#8d8476]">
                      <span>Pacing: {activeDossierWorld.toneDials.pacing.replace("-", " ")}</span>
                      <span>Prose: {activeDossierWorld.toneDials.proseStyle.replace("-", " ")}</span>
                      <span>Opening: {activeDossierWorld.toneDials.openingStyle.replace("-", " ")}</span>
                    </div>
                  </article>
                ) : null}
              </div>

              {error ? (
                <p className="font-serif text-sm italic text-[#f09e90]">{error}</p>
              ) : null}

              <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-[#2c251f] pt-4">
                <button
                  type="button"
                  onClick={resetAll}
                  className="font-mono text-[0.64rem] uppercase tracking-[0.14em] text-[#968c7d] hover:text-[#faf4e8]"
                >
                  Start Over
                </button>
                <div className="flex items-center gap-5">
                  <button
                    type="button"
                    disabled={!selectedWorld}
                    onClick={enterCharacterStep}
                    className="font-mono text-[0.64rem] uppercase tracking-[0.14em] text-[#a99e90] hover:text-[#faf4e8] disabled:opacity-40"
                  >
                    Skip to Character &rarr;
                  </button>
                  <button
                    type="button"
                    disabled={!selectedWorld}
                    onClick={() => setStep("vibes")}
                    className="loom-cut-corner inline-flex min-h-[44px] items-center gap-2 border border-[#d9a952]/75 bg-[#8e3226] px-6 font-display text-sm font-semibold uppercase tracking-[0.15em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f] disabled:opacity-40"
                  >
                    <span>Next: Set Art Vibes</span>
                    <span aria-hidden="true">&rarr;</span>
                  </button>
                </div>
              </footer>
            </div>
          )
        ) : null}

        {/* ============================================================
            ACT 2.5: ART VIBES VISUAL COMPARISON CONTACT SHEET
           ============================================================ */}
        {step === "vibes" ? (
          <div className="space-y-8">
            {renderArtVibesGallery(false)}
            {error ? (
              <p className="font-serif text-sm italic text-[#f09e90]">{error}</p>
            ) : null}
            <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-[#2c251f] pt-4">
              <button
                type="button"
                onClick={() => setStep("world")}
                className="font-mono text-[0.64rem] uppercase tracking-[0.14em] text-[#968c7d] hover:text-[#faf4e8]"
              >
                &larr; Back to World
              </button>
              <button
                type="button"
                onClick={enterCharacterStep}
                className="loom-cut-corner inline-flex min-h-[44px] items-center gap-2 border border-[#d9a952]/75 bg-[#8e3226] px-6 font-display text-sm font-semibold uppercase tracking-[0.15em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f]"
              >
                <span>{selectedVibe ? "Next: Who Are You?" : "Skip to Character"}</span>
                <span aria-hidden="true">&rarr;</span>
              </button>
            </footer>
          </div>
        ) : null}

        {/* ============================================================
            ACT 3: CHARACTER BLANK SLATE -> 2-COLUMN DOSSIER SPREAD
           ============================================================ */}
        {step === "character" ? (
          <div className="space-y-7">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#26201a] pb-3 font-mono text-[0.62rem] uppercase tracking-[0.14em] text-[#968c7d]">
              <div className="flex flex-wrap items-center gap-4">
                {selectedWorld ? (
                  <span className="inline-flex items-center gap-2 text-[#ebe3d4]">
                    <span
                      className="h-2 w-2 rotate-45"
                      style={{ backgroundColor: selectedWorld.moodColor }}
                    />
                    {selectedWorld.title}
                  </span>
                ) : null}
                {selectedVibe ? (
                  <span className="inline-flex items-center gap-2 text-[#d9a952]">
                    {selectedVibe.palette.slice(0, 3).map((hex, i) => (
                      <span
                        key={i}
                        className="h-2 w-2 rotate-45"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                    {selectedVibe.name}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setStep("world")}
                  className="hover:text-[#faf4e8]"
                >
                  Change World
                </button>
                <button
                  type="button"
                  onClick={() => setStep("vibes")}
                  className="text-[#d9a952] hover:text-[#faf4e8]"
                >
                  Art Vibes
                </button>
              </div>
            </div>

            {characterConcepts.length === 0 ? (
              <div className="mx-auto max-w-2xl space-y-8 py-6 sm:py-12">
                <div className="space-y-3 text-center">
                  <span className="font-mono text-[0.64rem] uppercase tracking-[0.22em] text-[#d9a952]">
                    &#9670; Chapter III · The Protagonist
                  </span>
                  <h2 className="loom-headline font-display text-3xl font-semibold uppercase tracking-[0.06em] text-[#faf4e8] sm:text-5xl">
                    {characterQuip}
                  </h2>
                  <p className="font-serif text-base italic leading-relaxed text-[#a99e90]">
                    Sketch a silhouette, a flaw, or an obsession — or leave it blank and let five strangers step forward.
                  </p>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void pitchCharacters({
                      prompt: characterInput,
                      surpriseMe: !characterInput.trim(),
                    });
                  }}
                  className="space-y-6"
                >
                  <textarea
                    rows={2}
                    value={characterInput}
                    onChange={(e) => setCharacterInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void pitchCharacters({
                          prompt: characterInput,
                          surpriseMe: !characterInput.trim(),
                        });
                      }
                    }}
                    placeholder="Who are you walking into tonight as?"
                    className="loom-ink-input w-full resize-none py-2.5 text-center font-serif text-lg italic text-[#faf4e8]"
                  />
                  <div className="flex flex-wrap items-center justify-center gap-6">
                    <button
                      type="submit"
                      disabled={characterBusy || !selectedWorld}
                      className="loom-cut-corner inline-flex min-h-[46px] items-center gap-2 border border-[#d9a952]/75 bg-[#8e3226] px-7 font-display text-sm font-semibold uppercase tracking-[0.16em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f] disabled:opacity-50"
                    >
                      <span>
                        {characterBusy ? "Casting Lives..." : "Pitch 5 Characters"}
                      </span>
                      <span aria-hidden="true">&rarr;</span>
                    </button>
                    <button
                      type="button"
                      disabled={characterBusy || !selectedWorld}
                      onClick={() =>
                        void pitchCharacters({ prompt: "", surpriseMe: true })
                      }
                      className="font-mono text-[0.68rem] uppercase tracking-[0.16em] text-[#d9a952] underline decoration-[#d9a952]/45 underline-offset-8 hover:text-[#faf4e8] disabled:opacity-50"
                    >
                      Surprise Me
                    </button>
                  </div>

                  {characterBusy ? (
                    <div className="mx-auto max-w-md pt-2 text-left">
                      <LoomProgressBar
                        label="Drafting 5 characters…"
                        detail={formatModelRunDetail("text")}
                        startedAt={characterStartedAt}
                        onCancel={() => {
                          characterAbortRef.current?.abort();
                          characterAbortRef.current = null;
                          setCharacterBusy(false);
                          setCharacterStartedAt(undefined);
                        }}
                      />
                    </div>
                  ) : null}
                </form>

                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => applySelectionsToAtelier("character")}
                    className="font-mono text-[0.6rem] uppercase tracking-[0.16em] text-[#7f7668] hover:text-[#d9a952]"
                  >
                    Build manually in Character Atelier &rarr;
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-8">
                {renderGmVoiceStrip({
                  eyebrow: "Game Master · Casting",
                  messages: characterMessages,
                  historyOpen: characterHistoryOpen,
                  onToggleHistory: () => setCharacterHistoryOpen((p) => !p),
                  quickReplies: characterQuickReplies,
                  input: characterInput,
                  onInputChange: setCharacterInput,
                  placeholder: selectedCharacter
                    ? `Reshape "${selectedCharacter.name}", deepen their flaw, or cast 5 new strangers...`
                    : "Select a concept below to refine it, or cast 5 new ones...",
                  busy: characterBusy,
                  busyLabel: "Casting protagonists…",
                  busyStartedAt: characterStartedAt,
                  onCancelBusy: () => {
                    characterAbortRef.current?.abort();
                    characterAbortRef.current = null;
                    setCharacterBusy(false);
                    setCharacterStartedAt(undefined);
                  },
                  onSend: (text) =>
                    void pitchCharacters({ prompt: text, surpriseMe: false }),
                  onSurprise: () =>
                    void pitchCharacters({ prompt: "", surpriseMe: true }),
                  surpriseLabel: "5 Fresh Strangers",
                })}

                <div className="grid gap-8 border-t border-[#2c251f] pt-6 lg:grid-cols-[320px_minmax(0,1fr)] lg:gap-12">
                  <div className="divide-y divide-[#251f19]">
                    {characterConcepts.map((char, idx) => {
                      const active = selectedCharacterId === char.id;
                      return (
                        <button
                          key={char.id}
                          type="button"
                          onClick={() => setSelectedCharacterId(char.id)}
                          onMouseEnter={() => setHoveredCharacterId(char.id)}
                          onMouseLeave={() => setHoveredCharacterId(null)}
                          aria-pressed={active}
                          className={`loom-brush-hover flex w-full items-start gap-3.5 py-4 pl-3 pr-2 text-left ${
                            active ? "border-l-[#d9a952] bg-[#d9a952]/[0.07]" : ""
                          }`}
                        >
                          <span
                            className={`mt-1.5 h-2 w-2 shrink-0 rotate-45 ${
                              active ? "bg-[#d9a952]" : "bg-[#6c6256]"
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="font-mono text-[0.58rem] uppercase tracking-[0.14em] text-[#8d8476]">
                              0{idx + 1} · {char.archetype}
                            </div>
                            <div
                              className={`mt-0.5 font-display text-lg uppercase tracking-[0.06em] ${
                                active ? "font-semibold text-[#faf4e8]" : "font-medium text-[#d4cbb9]"
                              }`}
                            >
                              {char.name}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {activeDossierChar ? (
                    <article className="space-y-5 py-2">
                      <div className="flex flex-wrap items-center gap-4">
                        <span className="font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#a99e90]">
                          {activeDossierChar.archetype}
                        </span>
                        <span className="loom-stamp border border-[#8e3226] px-2 py-0.5 text-[0.62rem] font-semibold text-[#e68b7c]">
                          Flaw · {activeDossierChar.flaw}
                        </span>
                      </div>

                      <h3 className="font-display text-3xl font-semibold uppercase tracking-[0.05em] text-[#faf4e8] sm:text-5xl">
                        {activeDossierChar.name}
                      </h3>

                      <p className="max-w-2xl font-serif text-[1.02rem] leading-[1.7] text-[#e3dac9]">
                        {activeDossierChar.appearance}
                      </p>

                      <p className="border-l border-[#3e352b] pl-4 font-serif text-sm italic text-[#beb4a2]">
                        {activeDossierChar.goalOrSecret}
                      </p>

                      <div className="grid gap-6 border-t border-[#26201a] pt-4 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <span className="font-mono text-[0.58rem] uppercase tracking-[0.16em] text-[#968c7d]">
                            Signature Gear
                          </span>
                          <p className="font-serif text-sm text-[#d4cbb9]">
                            {Object.values(activeDossierChar.startingEquipped)
                              .filter(Boolean)
                              .join(" · ") || "Minimalist traveler"}
                          </p>
                        </div>
                        <div className="space-y-2">
                          <span className="font-mono text-[0.58rem] uppercase tracking-[0.16em] text-[#968c7d]">
                            Inner Chorus
                          </span>
                          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                            {activeDossierChar.voices.slice(0, 4).map((v) => {
                              const thumb =
                                v.portraitUrl ||
                                (isMockImages ? pickDemoVoicePortrait(v) : null);
                              return (
                                <div key={v.id} className="flex items-center gap-2.5">
                                  {thumb ? (
                                    <div
                                      className="loom-oil-frame aspect-[3/4] w-9 shrink-0 overflow-hidden"
                                      style={{ borderColor: `${v.color}aa` }}
                                    >
                                      <img
                                        src={thumb}
                                        alt={v.name}
                                        className="h-full w-full object-cover object-top"
                                      />
                                    </div>
                                  ) : null}
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div
                                      className="flex items-center justify-between font-mono text-[0.58rem] uppercase tracking-[0.08em]"
                                      style={{ color: v.color }}
                                    >
                                      <span className="truncate">{v.name}</span>
                                      <span>{v.startingLevel}</span>
                                    </div>
                                    <div className="h-[3px] w-full bg-[#241f1a]">
                                      <div
                                        className="h-full"
                                        style={{
                                          width: `${(v.startingLevel / 8) * 100}%`,
                                          backgroundColor: v.color,
                                        }}
                                      />
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </article>
                  ) : null}
                </div>

                <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-[#2c251f] pt-4">
                  <button
                    type="button"
                    onClick={() => setStep("vibes")}
                    className="font-mono text-[0.64rem] uppercase tracking-[0.14em] text-[#968c7d] hover:text-[#faf4e8]"
                  >
                    &larr; Back to Art Vibes
                  </button>
                  <button
                    type="button"
                    disabled={!selectedCharacter}
                    onClick={() => applySelectionsToAtelier("character")}
                    className="loom-cut-corner inline-flex min-h-[44px] items-center gap-2 border border-[#d9a952]/75 bg-[#8e3226] px-6 font-display text-sm font-semibold uppercase tracking-[0.15em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f] disabled:opacity-40"
                  >
                    <span>Open Character Atelier</span>
                    <span aria-hidden="true">&rarr;</span>
                  </button>
                </footer>
              </div>
            )}
            {error ? (
              <p className="font-serif text-sm italic text-[#f09e90]">{error}</p>
            ) : null}
          </div>
        ) : null}

        {/* ============================================================
            ACT 4: UNBOXED CRPG ATELIER WITH LIVE PORTRAIT EASEL
           ============================================================ */}
        {step === "atelier" ? (
          <div className="space-y-8">
            {renderGmVoiceStrip({
              eyebrow: "Game Master · Fine-Tune Atelier",
              messages: folioMessages,
              historyOpen: folioHistoryOpen,
              onToggleHistory: () => setFolioHistoryOpen((p) => !p),
              quickReplies: folioQuickReplies,
              input: folioInput,
              onInputChange: setFolioInput,
              placeholder:
                "Ask the GM to tweak your hook, flaw, coat, inner voices, or cast...",
              busy: folioChatBusy,
              busyLabel: "Updating Atelier…",
              busyStartedAt: folioStartedAt,
              onCancelBusy: () => {
                folioAbortRef.current?.abort();
                folioAbortRef.current = null;
                setFolioChatBusy(false);
                setFolioStartedAt(undefined);
              },
              onSend: (text) => void sendFolioMessage(text),
              fallbackText:
                "Everything below is yours to sculpt — or ask me to tighten any detail before Turn 1.",
            })}

            {/* Unboxed Atelier Tabs */}
            <div
              role="tablist"
              aria-label="Atelier sections"
              className="flex flex-wrap gap-x-7 gap-y-2 border-b border-[#2c251f] pb-3"
            >
              {atelierTabs.map((tab) => {
                const active = atelierTab === tab.id;
                const badge = updatedTabs[tab.id];
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setAtelierTab(tab.id);
                      setUpdatedTabs((prev) =>
                        prev[tab.id] ? { ...prev, [tab.id]: false } : prev
                      );
                    }}
                    className={`inline-flex min-h-[36px] items-center gap-2 font-display text-xs uppercase tracking-[0.15em] transition-colors sm:text-sm ${
                      active
                        ? "font-semibold text-[#faf4e8]"
                        : "font-medium text-[#867d70] hover:text-[#e5dccb]"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rotate-45 ${
                        active
                          ? "bg-[#d9a952]"
                          : badge
                            ? "bg-[#c95d43]"
                            : "bg-transparent"
                      }`}
                    />
                    <span>{tab.label}</span>
                    {tab.meta ? (
                      <span className="font-mono text-[0.6rem] text-[#d9a952]">
                        {tab.meta}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {/* CHARACTER ATELIER: STICKY LIVE PORTRAIT EASEL + DEEP CUSTOMIZER */}
            {atelierTab === "character" ? (
              <div className="grid gap-10 lg:grid-cols-[310px_minmax(0,1fr)] lg:gap-12">
                {/* Left Sticky Live Portrait Easel */}
                <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
                  <div className="loom-frame-canvas relative aspect-[3/4] w-full overflow-hidden">
                    {liveEaselUrl ? (
                      <img
                        src={liveEaselUrl}
                        alt={protName || "Protagonist live preview"}
                        className="h-full w-full object-cover object-top transition-opacity duration-300"
                      />
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center bg-[#12100d] px-6 text-center">
                        <span className="mb-3 h-3 w-3 rotate-45 border border-[#d9a952]/60" />
                        <p className="font-serif text-sm italic text-[#8d8476]">
                          Sculpt your look on the right, then paint your portrait here
                        </p>
                      </div>
                    )}
                    {paintingKind === "protagonist" ? (
                      <div className="absolute inset-0 flex items-center justify-center bg-[#0d0c0b]/65">
                        <span className="animate-pulse font-mono text-[0.64rem] uppercase tracking-[0.16em] text-[#d9a952]">
                          Painting Portrait...
                        </span>
                      </div>
                    ) : null}
                    {previewProtagonistUrl && !lookDirty ? (
                      <span className="loom-stamp absolute bottom-3 left-3 border border-[#d9a952]/80 bg-[#0d0c0b]/86 px-2 py-0.5 text-[0.58rem] font-semibold text-[#d9a952]">
                        Reused Turn 1
                      </span>
                    ) : null}
                    {lookDirty ? (
                      <span className="absolute bottom-3 left-3 bg-[#8e3226]/92 px-2 py-0.5 font-mono text-[0.56rem] uppercase tracking-[0.12em] text-[#faf4e8]">
                        Look edited · Repaint
                      </span>
                    ) : null}
                  </div>

                  {/* Live Trait Manifest updating on every stepper click */}
                  <div className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="truncate font-display text-lg font-semibold uppercase tracking-[0.07em] text-[#faf4e8]">
                        {protName || "Unnamed Protagonist"}
                      </h3>
                      <span className="shrink-0 font-mono text-[0.58rem] uppercase tracking-[0.12em] text-[#968c7d]">
                        {protTraits.pronouns}
                      </span>
                    </div>
                    <p className="font-serif text-xs italic leading-relaxed text-[#bdb2a0]">
                      {liveManifestParts.join(" · ") || composedLook.appearance}
                    </p>
                  </div>

                  <div className="flex flex-col gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={paintingKind !== null}
                      onClick={() => void paintPreview("protagonist")}
                      className="loom-cut-corner inline-flex min-h-[42px] w-full items-center justify-center border border-[#d9a952]/75 bg-[#8e3226] px-4 font-display text-xs font-semibold uppercase tracking-[0.15em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f] disabled:opacity-50"
                    >
                      {paintingKind === "protagonist"
                        ? "Painting..."
                        : previewProtagonistUrl
                          ? "Repaint Live Look"
                          : "Paint Live Portrait"}
                    </button>
                    {paintingKind !== null ? (
                      <LoomProgressBar
                        compact
                        label={
                          paintingKind === "protagonist"
                            ? "Painting portrait…"
                            : "Painting scene…"
                        }
                        detail={formatModelRunDetail("image")}
                        startedAt={previewStartedAt}
                        onCancel={() => {
                          previewAbortRef.current?.abort();
                          previewAbortRef.current = null;
                          setPaintingKind(null);
                          setPreviewStartedAt(undefined);
                        }}
                      />
                    ) : null}
                    <HairlineStepper
                      compact
                      label="Auto-Repaint"
                      value={autoRepaint ? "On" : "Off"}
                      onPrev={() => setAutoRepaint((p) => !p)}
                      onNext={() => setAutoRepaint((p) => !p)}
                    />
                  </div>

                  {/* Portrait Takes Strip */}
                  {portraitTakes.length > 0 ? (
                    <div className="space-y-2 border-t border-[#26201a] pt-3">
                      <span className="font-mono text-[0.58rem] uppercase tracking-[0.16em] text-[#968c7d]">
                        Portrait Takes ({portraitTakes.length})
                      </span>
                      <div className="flex gap-2.5">
                        {portraitTakes.map((take, idx) => {
                          const active = previewProtagonistUrl === take.url;
                          return (
                            <button
                              key={`${take.url}-${idx}`}
                              type="button"
                              title={take.label}
                              onClick={() => {
                                setPreviewProtagonistUrl(take.url);
                                setPaintedSig(take.sig);
                              }}
                              className={`relative aspect-[3/4] w-14 overflow-hidden border ${
                                active
                                  ? "border-[#d9a952]"
                                  : "border-[#383027] opacity-65 hover:opacity-100"
                              }`}
                            >
                              <img
                                src={take.url}
                                alt={take.label}
                                className="h-full w-full object-cover object-top"
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </aside>

                {/* Right Deep Unboxed Customizer */}
                <div className="min-w-0 space-y-6">
                  {/* Sub-navigation underline strip */}
                  <div className="flex flex-wrap gap-x-6 gap-y-2 border-b border-[#251f19] pb-2">
                    {(
                      [
                        { id: "identity", label: "01 Identity" },
                        { id: "appearance", label: "02 Face & Body" },
                        { id: "wardrobe", label: "03 Wardrobe & Gear" },
                        { id: "voices", label: `04 Inner Voices (${totalVoicePoints}/${VOICE_POINT_BUDGET})` },
                      ] as Array<{ id: CharacterSubTab; label: string }>
                    ).map((st) => {
                      const active = charSubTab === st.id;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => setCharSubTab(st.id)}
                          className={`pb-1 font-mono text-[0.66rem] uppercase tracking-[0.14em] transition-colors ${
                            active
                              ? "border-b border-[#d9a952] font-semibold text-[#faf4e8]"
                              : "text-[#8a8174] hover:text-[#dfd6c5]"
                          }`}
                        >
                          {st.label}
                        </button>
                      );
                    })}
                  </div>

                  {charSubTab === "identity" ? (
                    <div className="space-y-4">
                      <div className="grid gap-6 sm:grid-cols-2">
                        <div>
                          <label htmlFor="at-name" className="font-mono text-[0.6rem] uppercase tracking-[0.16em] text-[#968c7d]">
                            Full Name
                          </label>
                          <input
                            id="at-name"
                            type="text"
                            value={protName}
                            onChange={(e) => setProtName(e.target.value)}
                            placeholder="Rowan Mercer..."
                            className="loom-ink-input w-full py-1.5 font-display text-xl uppercase tracking-[0.06em]"
                          />
                        </div>
                        <div>
                          <label htmlFor="at-arch" className="font-mono text-[0.6rem] uppercase tracking-[0.16em] text-[#968c7d]">
                            Archetype
                          </label>
                          <input
                            id="at-arch"
                            type="text"
                            value={protArchetype}
                            onChange={(e) => setProtArchetype(e.target.value)}
                            placeholder="Investigator, Fixer..."
                            className="loom-ink-input w-full py-1.5 font-serif text-base italic"
                          />
                        </div>
                      </div>

                      <div className="pt-1">
                        <HairlineStepper
                          label="Pronouns"
                          value={protTraits.pronouns || "He/Him"}
                          onPrev={() => setTrait("pronouns", cycleList(PRONOUN_OPTIONS, protTraits.pronouns, -1))}
                          onNext={() => setTrait("pronouns", cycleList(PRONOUN_OPTIONS, protTraits.pronouns, 1))}
                        />
                        <HairlineStepper
                          label="Quick Archetype"
                          value={protArchetype || "Investigator"}
                          onPrev={() => setProtArchetype(cycleList(ARCHETYPE_OPTIONS, protArchetype, -1))}
                          onNext={() => setProtArchetype(cycleList(ARCHETYPE_OPTIONS, protArchetype, 1))}
                        />
                        <HairlineStepper
                          label="Origin / Background"
                          value={protTraits.background || "Harbor Slums"}
                          onPrev={() => setTrait("background", cycleList(BACKGROUND_OPTIONS, protTraits.background, -1))}
                          onNext={() => setTrait("background", cycleList(BACKGROUND_OPTIONS, protTraits.background, 1))}
                        />
                        <HairlineStepper
                          label="Core Flaw / Burden"
                          value={protFlaw || "Haunted Past"}
                          onPrev={() => setProtFlaw(cycleList(FLAW_OPTIONS, protFlaw, -1))}
                          onNext={() => setProtFlaw(cycleList(FLAW_OPTIONS, protFlaw, 1))}
                        />
                        <HairlineStepper
                          label="Habit / Vice"
                          value={protTraits.vice || "Compulsive Note-Taker"}
                          onPrev={() => setTrait("vice", cycleList(VICE_OPTIONS, protTraits.vice, -1))}
                          onNext={() => setTrait("vice", cycleList(VICE_OPTIONS, protTraits.vice, 1))}
                        />
                      </div>

                      <div className="grid gap-6 pt-2 sm:grid-cols-2">
                        <div>
                          <label htmlFor="at-secret" className="font-mono text-[0.6rem] uppercase tracking-[0.16em] text-[#968c7d]">
                            Secret / Drive
                          </label>
                          <textarea
                            id="at-secret"
                            rows={2}
                            value={protSecret}
                            onChange={(e) => setProtSecret(e.target.value)}
                            placeholder="What pulls you into tonight against your better judgment?"
                            className="loom-ink-input w-full resize-none py-1.5 font-serif text-sm italic"
                          />
                        </div>
                        <div>
                          <label htmlFor="at-cond" className="font-mono text-[0.6rem] uppercase tracking-[0.16em] text-[#968c7d]">
                            Opening Condition
                          </label>
                          <textarea
                            id="at-cond"
                            rows={2}
                            value={protCondition}
                            onChange={(e) => setProtCondition(e.target.value)}
                            placeholder="Sleepless, rain-soaked, pulse too calm..."
                            className="loom-ink-input w-full resize-none py-1.5 font-serif text-sm italic"
                          />
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {charSubTab === "appearance" ? (
                    <div className="space-y-4">
                      <div>
                        <HairlineStepper
                          label="Apparent Age"
                          value={protTraits.age || "Mid 30s"}
                          onPrev={() => setTrait("age", cycleList(AGE_OPTIONS, protTraits.age, -1))}
                          onNext={() => setTrait("age", cycleList(AGE_OPTIONS, protTraits.age, 1))}
                        />
                        <HairlineStepper
                          label="Build"
                          value={protTraits.build || "Lean"}
                          onPrev={() => setTrait("build", cycleList(BUILD_OPTIONS, protTraits.build, -1))}
                          onNext={() => setTrait("build", cycleList(BUILD_OPTIONS, protTraits.build, 1))}
                        />
                        <HairlineStepper
                          label="Complexion"
                          value={protTraits.skinTone || "Olive"}
                          onPrev={() => setTrait("skinTone", cycleList(SKIN_OPTIONS, protTraits.skinTone, -1))}
                          onNext={() => setTrait("skinTone", cycleList(SKIN_OPTIONS, protTraits.skinTone, 1))}
                        />
                        <HairlineStepper
                          label="Hair Style"
                          value={protTraits.hairStyle || "Windswept"}
                          onPrev={() => setTrait("hairStyle", cycleList(HAIR_STYLE_OPTIONS, protTraits.hairStyle, -1))}
                          onNext={() => setTrait("hairStyle", cycleList(HAIR_STYLE_OPTIONS, protTraits.hairStyle, 1))}
                        />
                        <HairlineStepper
                          label="Hair Color"
                          value={protTraits.hairColor || "Coal Black"}
                          onPrev={() => setTrait("hairColor", cycleList(HAIR_COLOR_OPTIONS, protTraits.hairColor, -1))}
                          onNext={() => setTrait("hairColor", cycleList(HAIR_COLOR_OPTIONS, protTraits.hairColor, 1))}
                        />
                        <HairlineStepper
                          label="Eyes & Gaze"
                          value={protTraits.eyes || "Sharp Grey"}
                          onPrev={() => setTrait("eyes", cycleList(EYES_OPTIONS, protTraits.eyes, -1))}
                          onNext={() => setTrait("eyes", cycleList(EYES_OPTIONS, protTraits.eyes, 1))}
                        />
                        <HairlineStepper
                          label="Facial Feature"
                          value={protTraits.facialFeature || "Light Stubble"}
                          onPrev={() => setTrait("facialFeature", cycleList(FEATURE_OPTIONS, protTraits.facialFeature, -1))}
                          onNext={() => setTrait("facialFeature", cycleList(FEATURE_OPTIONS, protTraits.facialFeature, 1))}
                        />
                        <HairlineStepper
                          label="Distinctive Mark"
                          value={protTraits.distinctiveMark || "None"}
                          onPrev={() => setTrait("distinctiveMark", cycleList(MARK_OPTIONS, protTraits.distinctiveMark, -1))}
                          onNext={() => setTrait("distinctiveMark", cycleList(MARK_OPTIONS, protTraits.distinctiveMark, 1))}
                        />
                        <HairlineStepper
                          label="Posture"
                          value={protTraits.posture || "Watchful"}
                          onPrev={() => setTrait("posture", cycleList(POSTURE_OPTIONS, protTraits.posture, -1))}
                          onNext={() => setTrait("posture", cycleList(POSTURE_OPTIONS, protTraits.posture, 1))}
                        />
                      </div>

                      <div className="pt-2">
                        <label htmlFor="at-extra" className="font-mono text-[0.6rem] uppercase tracking-[0.16em] text-[#968c7d]">
                          Extra Visual Details
                        </label>
                        <input
                          id="at-extra"
                          type="text"
                          value={protTraits.extraDetails ?? ""}
                          onChange={(e) => setTrait("extraDetails", e.target.value)}
                          placeholder="Gold tooth, ink under fingernails, crooked collar, grease smudge..."
                          className="loom-ink-input w-full py-1.5 font-serif text-sm italic"
                        />
                      </div>

                      <p className="border-l border-[#3a3229] pl-4 font-serif text-xs italic leading-relaxed text-[#a99e90]">
                        <span className="mr-2 font-mono text-[0.56rem] uppercase not-italic tracking-[0.14em] text-[#d9a952]">
                          Portrait Brief:
                        </span>
                        {composedLook.appearance}
                      </p>
                    </div>
                  ) : null}

                  {charSubTab === "wardrobe" ? (
                    <div className="divide-y divide-[#28221c]">
                      {EQUIPMENT_SLOTS.map((slotMeta) => {
                        const val = equipped[slotMeta.slot] ?? "";
                        return (
                          <div
                            key={slotMeta.slot}
                            className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:gap-5"
                          >
                            <div className="flex w-32 shrink-0 items-center gap-2 font-mono text-[0.62rem] uppercase tracking-[0.14em] text-[#9c9486]">
                              <SlotIcon slot={slotMeta.slot} />
                              <span>{slotMeta.label}</span>
                            </div>
                            <input
                              type="text"
                              value={val}
                              placeholder={slotMeta.emptyText}
                              onChange={(e) => {
                                setGearTouched(true);
                                setEquipped((prev) => ({
                                  ...prev,
                                  [slotMeta.slot]: e.target.value,
                                }));
                              }}
                              aria-label={slotMeta.label}
                              className="loom-ink-input min-w-0 flex-1 py-1 font-serif text-[0.94rem] text-[#f2ebdc]"
                            />
                            <div className="flex shrink-0 items-center gap-3 font-mono text-[0.58rem] uppercase tracking-[0.12em]">
                              <button
                                type="button"
                                onClick={() => {
                                  setGearTouched(true);
                                  setEquipped((prev) => ({
                                    ...prev,
                                    [slotMeta.slot]: cycleList(
                                      SLOT_SUGGESTIONS[slotMeta.slot],
                                      prev[slotMeta.slot],
                                      1
                                    ),
                                  }));
                                }}
                                className="text-[#d9a952] hover:text-[#faf4e8]"
                              >
                                Cycle &#8635;
                              </button>
                              {val ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setGearTouched(true);
                                    setEquipped((prev) => ({
                                      ...prev,
                                      [slotMeta.slot]: "",
                                    }));
                                  }}
                                  className="text-[#7f7668] hover:text-[#e06a61]"
                                >
                                  Clear
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}

                  {charSubTab === "voices" ? (
                    <div className="space-y-5">
                      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2c251f] pb-3.5">
                        <div className="flex items-baseline gap-3">
                          <span className="font-mono text-[0.62rem] uppercase tracking-[0.16em] text-[#968c7d]">
                            Stat Pool
                          </span>
                          <span
                            className={`font-display text-2xl font-semibold uppercase tracking-[0.06em] ${
                              pointsRemaining > 0
                                ? "text-[#d9a952]"
                                : pointsRemaining === 0
                                  ? "text-[#9ec084]"
                                  : "text-[#e06a61]"
                            }`}
                          >
                            {pointsRemaining} {ptsWord} left
                          </span>
                          <span className="font-mono text-[0.62rem] text-[#7a7165]">
                            ({totalVoicePoints}/{VOICE_POINT_BUDGET})
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-4 font-mono text-[0.6rem] uppercase tracking-[0.13em]">
                          <button
                            type="button"
                            onClick={() => void paintAllVoices()}
                            disabled={Object.values(paintingVoiceIds).some(Boolean)}
                            className="text-[#e2b65f] hover:text-[#faf4e8] disabled:opacity-45"
                          >
                            {Object.values(paintingVoiceIds).some(Boolean)
                              ? "Painting Voices..."
                              : "Paint Voice Art"}
                          </button>
                          <button
                            type="button"
                            onClick={balanceVoices}
                            className="text-[#bfb5a2] hover:text-[#faf4e8]"
                          >
                            Balance
                          </button>
                          <button
                            type="button"
                            disabled={folioChatBusy}
                            onClick={() =>
                              void sendFolioMessage(
                                "Invent 4 bespoke Disco-Elysium-style inner voices tailored to this story"
                              )
                            }
                            className="text-[#d9a952] hover:text-[#faf4e8] disabled:opacity-45"
                          >
                            Ask GM to Invent
                          </button>
                        </div>
                      </div>

                      {Object.values(paintingVoiceIds).some(Boolean) ? (
                        <LoomProgressBar
                          compact
                          label={`Painting voice portraits (${Object.values(paintingVoiceIds).filter(Boolean).length} active)…`}
                          detail={formatModelRunDetail("image")}
                          startedAt={voicesStartedAt}
                          onCancel={() => {
                            voicesAbortRef.current?.abort();
                            voicesAbortRef.current = null;
                            setPaintingVoiceIds({});
                            setVoicesStartedAt(undefined);
                          }}
                        />
                      ) : null}

                      <div className="divide-y divide-[#251f19]">
                        {voices.map((voice, idx) => {
                          const voiceThumb =
                            voice.portraitUrl ||
                            (isMockImages ? pickDemoVoicePortrait(voice) : null);
                          const isPaintingThis = Boolean(paintingVoiceIds[voice.id]);
                          return (
                            <div key={voice.id} className="flex items-start gap-4 py-4">
                              <button
                                type="button"
                                disabled={isPaintingThis}
                                onClick={() => void paintSingleVoice(voice)}
                                title={`Paint portrait for ${voice.name}`}
                                aria-label={`Paint portrait for ${voice.name}`}
                                className="loom-frame-canvas group relative mt-0.5 aspect-[3/4] w-14 shrink-0 overflow-hidden bg-[#12100d]"
                                style={{ borderColor: `${voice.color}aa` }}
                              >
                                {voiceThumb ? (
                                  <img
                                    src={voiceThumb}
                                    alt={voice.name}
                                    className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.05]"
                                  />
                                ) : (
                                  <div className="flex h-full w-full items-center justify-center font-mono text-[0.55rem] uppercase text-[#8d8476]">
                                    Paint
                                  </div>
                                )}
                                {isPaintingThis ? (
                                  <div className="absolute inset-0 flex items-center justify-center bg-[#0d0c0b]/70">
                                    <span className="animate-pulse font-mono text-[0.5rem] uppercase text-[#d9a952]">
                                      ...
                                    </span>
                                  </div>
                                ) : null}
                              </button>

                              <div className="min-w-0 flex-1 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div className="flex min-w-0 flex-1 items-center gap-3">
                                    <button
                                      type="button"
                                      aria-label={`Cycle color for ${voice.name}`}
                                      onClick={() => {
                                        const cur = (VOICE_PALETTE as readonly string[]).indexOf(
                                          voice.color.toLowerCase()
                                        );
                                        const next = VOICE_PALETTE[(cur + 1) % VOICE_PALETTE.length];
                                        setVoices((prev) =>
                                          prev.map((v, i) =>
                                            i === idx ? { ...v, color: next } : v
                                          )
                                        );
                                      }}
                                      className="h-3.5 w-3.5 shrink-0 rotate-45 border border-[#faf4e8]/30"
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
                                  </div>

                                  <div className="flex items-center gap-3">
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
                                              if (target - voice.startingLevel <= pointsRemaining) {
                                                setVoices((prev) =>
                                                  prev.map((v, i) =>
                                                    i === idx ? { ...v, startingLevel: target } : v
                                                  )
                                                );
                                              }
                                            }}
                                            className="h-2.5 w-2.5 border transition-colors"
                                            style={{
                                              backgroundColor: filled ? voice.color : "transparent",
                                              borderColor: filled ? voice.color : "#3b332b",
                                            }}
                                          />
                                        );
                                      })}
                                    </div>
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={voice.startingLevel <= 1}
                                        onClick={() => adjustVoiceLevel(idx, -1)}
                                        aria-label={`Decrease ${voice.name}`}
                                        className="px-1.5 font-mono text-base text-[#cfc6b5] hover:text-[#d9a952] disabled:opacity-30"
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
                                        className="px-1.5 font-mono text-base text-[#cfc6b5] hover:text-[#d9a952] disabled:opacity-30"
                                      >
                                        +
                                      </button>
                                    </div>
                                    {voices.length > 1 ? (
                                      <button
                                        type="button"
                                        aria-label={`Remove ${voice.name}`}
                                        onClick={() =>
                                          setVoices((prev) => prev.filter((_, i) => i !== idx))
                                        }
                                        className="font-mono text-xs text-[#7a7165] hover:text-[#e06a61]"
                                      >
                                        &times;
                                      </button>
                                    ) : null}
                                  </div>
                                </div>

                                <input
                                  type="text"
                                  value={voice.persona}
                                  onChange={(e) =>
                                    setVoices((prev) =>
                                      prev.map((v, i) =>
                                        i === idx ? { ...v, persona: e.target.value } : v
                                      )
                                    )
                                  }
                                  aria-label={`${voice.name} persona`}
                                  className="loom-ink-input w-full py-0.5 font-serif text-xs italic text-[#bdb2a0]"
                                />

                                <div className="flex items-center gap-3">
                                  <span className="shrink-0 font-mono text-[0.55rem] uppercase tracking-[0.12em] text-[#867d70]">
                                    Motif
                                  </span>
                                  <input
                                    type="text"
                                    value={voice.visualPrompt ?? ""}
                                    placeholder="Surrealist portrait motif (auto-derived from premise if blank)..."
                                    onChange={(e) =>
                                      setVoices((prev) =>
                                        prev.map((v, i) =>
                                          i === idx ? { ...v, visualPrompt: e.target.value } : v
                                        )
                                      )
                                    }
                                    aria-label={`${voice.name} visual motif`}
                                    className="loom-ink-input min-w-0 flex-1 py-0.5 font-serif text-[0.74rem] italic text-[#aba08e]"
                                  />
                                  <button
                                    type="button"
                                    disabled={isPaintingThis}
                                    onClick={() => void paintSingleVoice(voice)}
                                    className="shrink-0 font-mono text-[0.56rem] uppercase tracking-[0.12em] text-[#d9a952] hover:text-[#faf4e8] disabled:opacity-45"
                                  >
                                    {voice.portraitUrl ? "Repaint" : "Paint"}
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {voices.length < 8 ? (
                        <button
                          type="button"
                          onClick={addVoice}
                          className="font-mono text-[0.64rem] uppercase tracking-[0.14em] text-[#d9a952] hover:text-[#faf4e8]"
                        >
                          + Add Inner Voice
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* WORLD & TONE TAB (UNBOXED EDITORIAL) */}
            {atelierTab === "world" ? (
              <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_320px]">
                <div className="space-y-5">
                  <div className="grid gap-6 sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
                    <div>
                      <label htmlFor="wt-title" className="font-mono text-[0.6rem] uppercase tracking-[0.16em] text-[#968c7d]">
                        Title
                      </label>
                      <input
                        id="wt-title"
                        type="text"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        className="loom-ink-input w-full py-1.5 font-display text-3xl font-semibold uppercase tracking-[0.05em]"
                      />
                    </div>
                    <div>
                      <label htmlFor="wt-genre" className="font-mono text-[0.6rem] uppercase tracking-[0.16em] text-[#968c7d]">
                        Genre &amp; Tone
                      </label>
                      <input
                        id="wt-genre"
                        type="text"
                        value={genre}
                        onChange={(e) => setGenre(e.target.value)}
                        className="loom-ink-input w-full py-2 font-serif text-base italic"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="wt-premise" className="font-mono text-[0.6rem] uppercase tracking-[0.16em] text-[#968c7d]">
                      Premise
                    </label>
                    <textarea
                      id="wt-premise"
                      rows={3}
                      value={premise}
                      onChange={(e) => setPremise(e.target.value)}
                      className="loom-ink-input w-full resize-none py-1.5 font-serif text-[0.95rem] leading-relaxed"
                    />
                  </div>

                  <div>
                    <HairlineStepper
                      label="Pacing"
                      value={PACING_OPTIONS.find((o) => o.value === toneDials.pacing)?.label ?? "Balanced"}
                      onPrev={() => {
                        const i = PACING_OPTIONS.findIndex((o) => o.value === toneDials.pacing);
                        setToneDials((p) => ({ ...p, pacing: PACING_OPTIONS[(i - 1 + PACING_OPTIONS.length) % PACING_OPTIONS.length].value }));
                      }}
                      onNext={() => {
                        const i = PACING_OPTIONS.findIndex((o) => o.value === toneDials.pacing);
                        setToneDials((p) => ({ ...p, pacing: PACING_OPTIONS[(i + 1) % PACING_OPTIONS.length].value }));
                      }}
                    />
                    <HairlineStepper
                      label="Darkness"
                      value={DARKNESS_OPTIONS.find((o) => o.value === toneDials.darkness)?.label ?? "Gritty Noir"}
                      onPrev={() => {
                        const i = DARKNESS_OPTIONS.findIndex((o) => o.value === toneDials.darkness);
                        setToneDials((p) => ({ ...p, darkness: DARKNESS_OPTIONS[(i - 1 + DARKNESS_OPTIONS.length) % DARKNESS_OPTIONS.length].value }));
                      }}
                      onNext={() => {
                        const i = DARKNESS_OPTIONS.findIndex((o) => o.value === toneDials.darkness);
                        setToneDials((p) => ({ ...p, darkness: DARKNESS_OPTIONS[(i + 1) % DARKNESS_OPTIONS.length].value }));
                      }}
                    />
                    <HairlineStepper
                      label="Prose Cadence"
                      value={PROSE_OPTIONS.find((o) => o.value === toneDials.proseStyle)?.label ?? "Literary Disco"}
                      onPrev={() => {
                        const i = PROSE_OPTIONS.findIndex((o) => o.value === toneDials.proseStyle);
                        setToneDials((p) => ({ ...p, proseStyle: PROSE_OPTIONS[(i - 1 + PROSE_OPTIONS.length) % PROSE_OPTIONS.length].value }));
                      }}
                      onNext={() => {
                        const i = PROSE_OPTIONS.findIndex((o) => o.value === toneDials.proseStyle);
                        setToneDials((p) => ({ ...p, proseStyle: PROSE_OPTIONS[(i + 1) % PROSE_OPTIONS.length].value }));
                      }}
                    />
                    <HairlineStepper
                      label="Opening Style"
                      value={OPENING_OPTIONS.find((o) => o.value === toneDials.openingStyle)?.label ?? "In Media Res"}
                      onPrev={() => {
                        const i = OPENING_OPTIONS.findIndex((o) => o.value === toneDials.openingStyle);
                        setToneDials((p) => ({ ...p, openingStyle: OPENING_OPTIONS[(i - 1 + OPENING_OPTIONS.length) % OPENING_OPTIONS.length].value }));
                      }}
                      onNext={() => {
                        const i = OPENING_OPTIONS.findIndex((o) => o.value === toneDials.openingStyle);
                        setToneDials((p) => ({ ...p, openingStyle: OPENING_OPTIONS[(i + 1) % OPENING_OPTIONS.length].value }));
                      }}
                    />
                  </div>

                  <div className="grid gap-6 pt-2 sm:grid-cols-2">
                    <div>
                      <label htmlFor="wt-hook" className="font-mono text-[0.6rem] uppercase tracking-[0.16em] text-[#968c7d]">
                        Opening Hook
                      </label>
                      <textarea
                        id="wt-hook"
                        rows={2}
                        value={openingHook}
                        onChange={(e) => setOpeningHook(e.target.value)}
                        className="loom-ink-input w-full resize-none py-1 font-serif text-sm italic"
                      />
                    </div>
                    <div>
                      <label htmlFor="wt-dir" className="font-mono text-[0.6rem] uppercase tracking-[0.16em] text-[#968c7d]">
                        Director Notes &amp; Boundaries
                      </label>
                      <textarea
                        id="wt-dir"
                        rows={2}
                        value={directorNotes}
                        onChange={(e) => setDirectorNotes(e.target.value)}
                        className="loom-ink-input w-full resize-none py-1 font-serif text-sm italic"
                      />
                    </div>
                  </div>
                </div>

                <aside className="space-y-4">
                  <div className="loom-frame-canvas relative aspect-[16/9] w-full overflow-hidden">
                    {previewLocationUrl ? (
                      <>
                        <img
                          src={previewLocationUrl}
                          alt="Opening scene preview"
                          className="h-full w-full object-cover"
                        />
                        <span className="loom-stamp absolute bottom-2 left-2 border border-[#d9a952]/80 bg-[#0d0c0b]/86 px-1.5 py-0.5 text-[0.55rem] font-semibold text-[#d9a952]">
                          Reused Turn 1
                        </span>
                      </>
                    ) : (
                      <div className="flex h-full items-center justify-center bg-[#12100d] px-4 text-center font-serif text-xs italic text-[#8a8174]">
                        Paint an opening scene backdrop
                      </div>
                    )}
                  </div>
                  <input
                    type="text"
                    value={locationDraft.name}
                    onChange={(e) =>
                      setLocationDraft((prev) => ({
                        ...prev,
                        name: e.target.value,
                        id: slugifyVoiceId(e.target.value || "opening-scene"),
                      }))
                    }
                    aria-label="Opening location name"
                    className="loom-ink-input w-full py-1 font-display text-sm uppercase tracking-[0.08em]"
                  />
                  <textarea
                    rows={2}
                    value={artStyle}
                    onChange={(e) => setArtStyle(e.target.value)}
                    aria-label="Art direction prompt"
                    className="loom-ink-input w-full resize-none py-1 font-serif text-xs italic text-[#c4baaa]"
                  />
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      disabled={paintingKind !== null}
                      onClick={() => void paintPreview("location")}
                      className="loom-cut-corner border border-[#d9a952]/75 bg-[#8e3226] px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.14em] text-[#faf4e8] hover:bg-[#a63d2f] disabled:opacity-50"
                    >
                      {paintingKind === "location" ? "Painting..." : "Paint Scene"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAtelierTab("vibes")}
                      className="font-mono text-[0.6rem] uppercase tracking-[0.12em] text-[#d9a952] hover:text-[#faf4e8]"
                    >
                      Compare Vibes &rarr;
                    </button>
                  </div>
                </aside>
              </div>
            ) : null}

            {/* EMBEDDED ART VIBES TAB */}
            {atelierTab === "vibes" ? renderArtVibesGallery(true) : null}

            {/* CAST TAB (UNBOXED, DEFAULT GM AUTO) */}
            {atelierTab === "cast" ? (
              <div className="space-y-6">
                <div className="flex flex-wrap gap-8 border-b border-[#251f19] pb-4">
                  <button
                    type="button"
                    onClick={() => setCastMode("gm-auto")}
                    className={`loom-brush-hover py-1 pl-3 text-left ${
                      castMode === "gm-auto" ? "border-l-[#d9a952]" : ""
                    }`}
                  >
                    <div className="font-display text-sm font-semibold uppercase tracking-[0.12em] text-[#faf4e8]">
                      {castMode === "gm-auto" ? "◆ " : ""}GM Casts As Story Unfolds
                    </div>
                    <p className="font-serif text-xs italic text-[#9c9486]">
                      Default — meet allies, suspects, and rivals organically.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCastMode("custom");
                      if (castList.length === 0) addCastMember();
                    }}
                    className={`loom-brush-hover py-1 pl-3 text-left ${
                      castMode === "custom" ? "border-l-[#d9a952]" : ""
                    }`}
                  >
                    <div className="font-display text-sm font-semibold uppercase tracking-[0.12em] text-[#faf4e8]">
                      {castMode === "custom" ? "◆ " : ""}Custom Cast Dossier
                    </div>
                    <p className="font-serif text-xs italic text-[#9c9486]">
                      Optional — pin specific NPCs &amp; stances before Turn 1.
                    </p>
                  </button>
                </div>

                {castMode === "gm-auto" ? (
                  <div className="py-6">
                    <p className="font-serif text-sm italic text-[#b5aa98]">
                      No characters spoiled ahead of time. The GM will weave your cast directly into play.
                    </p>
                    <button
                      type="button"
                      onClick={addCastMember}
                      className="mt-4 font-mono text-[0.64rem] uppercase tracking-[0.14em] text-[#d9a952] hover:text-[#faf4e8]"
                    >
                      + Pin a Specific Character
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-[#251f19]">
                    {castList.map((npc, idx) => {
                      const stanceObj =
                        RELATIONSHIP_OPTIONS.find((o) => o.value === npc.relationship) ??
                        RELATIONSHIP_OPTIONS[2];
                      return (
                        <div key={npc.id} className="space-y-3 py-5">
                          <div className="flex flex-wrap items-center gap-4">
                            <input
                              type="text"
                              placeholder="Character Name..."
                              value={npc.name}
                              onChange={(e) =>
                                setCastList((prev) =>
                                  prev.map((c, i) =>
                                    i === idx
                                      ? { ...c, name: e.target.value, id: slugifyVoiceId(e.target.value || c.id) }
                                      : c
                                  )
                                )
                              }
                              className="loom-ink-input min-w-0 flex-1 py-0.5 font-display text-lg uppercase tracking-[0.06em]"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  const cur = RELATIONSHIP_OPTIONS.findIndex((o) => o.value === npc.relationship);
                                  const next = RELATIONSHIP_OPTIONS[(cur - 1 + RELATIONSHIP_OPTIONS.length) % RELATIONSHIP_OPTIONS.length];
                                  setCastList((prev) => prev.map((c, i) => (i === idx ? { ...c, relationship: next.value } : c)));
                                }}
                                aria-label="Previous stance"
                                className="text-xs text-[#8d8476] hover:text-[#d9a952]"
                              >
                                &#9664;
                              </button>
                              <span
                                className="min-w-[84px] text-center font-mono text-[0.62rem] uppercase tracking-[0.12em]"
                                style={{ color: stanceObj.color }}
                              >
                                {stanceObj.label}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const cur = RELATIONSHIP_OPTIONS.findIndex((o) => o.value === npc.relationship);
                                  const next = RELATIONSHIP_OPTIONS[(cur + 1) % RELATIONSHIP_OPTIONS.length];
                                  setCastList((prev) => prev.map((c, i) => (i === idx ? { ...c, relationship: next.value } : c)));
                                }}
                                aria-label="Next stance"
                                className="text-xs text-[#8d8476] hover:text-[#d9a952]"
                              >
                                &#9654;
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => setCastList((prev) => prev.filter((_, i) => i !== idx))}
                              className="font-mono text-[0.6rem] uppercase text-[#7a7165] hover:text-[#e06a61]"
                            >
                              Remove
                            </button>
                          </div>
                          <div className="grid gap-4 sm:grid-cols-2">
                            <input
                              type="text"
                              placeholder="Role..."
                              value={npc.role}
                              onChange={(e) => setCastList((prev) => prev.map((c, i) => (i === idx ? { ...c, role: e.target.value } : c)))}
                              className="loom-ink-input w-full py-1 font-serif text-sm italic"
                            />
                            <input
                              type="text"
                              placeholder="Motive, secret, or shared history..."
                              value={npc.bio}
                              onChange={(e) => setCastList((prev) => prev.map((c, i) => (i === idx ? { ...c, bio: e.target.value } : c)))}
                              className="loom-ink-input w-full py-1 font-serif text-sm"
                            />
                          </div>
                        </div>
                      );
                    })}
                    {castList.length < 6 ? (
                      <div className="pt-4">
                        <button
                          type="button"
                          onClick={addCastMember}
                          className="font-mono text-[0.64rem] uppercase tracking-[0.14em] text-[#d9a952] hover:text-[#faf4e8]"
                        >
                          + Add Character Dossier
                        </button>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}

            {/* Persistent Atelier Footer */}
            <footer className="space-y-3 border-t border-[#2c251f] pt-4">
              {creating ? (
                <LoomProgressBar
                  label={createProgress?.label ?? "Writing Turn 1 opening scene…"}
                  detail={createProgress?.detail ?? formatModelRunDetail("text")}
                  percent={createProgress?.percent ?? 8}
                  countLabel={
                    typeof createProgress?.completed === "number" &&
                    typeof createProgress?.total === "number"
                      ? `${createProgress.completed} of ${createProgress.total}`
                      : undefined
                  }
                  startedAt={createStartedAt}
                  onCancel={createProgress?.step === "saving" ? undefined : () => {
                    createAbortRef.current?.abort();
                    resetCreation();
                  }}
                />
              ) : null}
              {error ? (
                <p className="font-serif text-sm italic text-[#f09e90]">{error}</p>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[0.62rem] uppercase tracking-[0.12em] text-[#968c7d]">
                  <span>{voices.length} Voices ({totalVoicePoints}/{VOICE_POINT_BUDGET} pts)</span>
                  <span className="text-[#453d34]">&middot;</span>
                  <span>{castMode === "gm-auto" ? "GM Auto-Cast" : `${activeCastCount} NPCs`}</span>
                  <span className="text-[#453d34]">&middot;</span>
                  <span>{equippedCount}/6 Gear</span>
                  {selectedVibe ? (
                    <span className="text-[#d9a952]">&middot; {selectedVibe.name}</span>
                  ) : null}
                </div>
                <div className="flex items-center gap-5">
                  <button
                    type="button"
                    onClick={() => setStep("character")}
                    className="font-mono text-[0.64rem] uppercase tracking-[0.14em] text-[#a99e90] hover:text-[#faf4e8]"
                  >
                    &larr; Back
                  </button>
                  <button
                    type="button"
                    disabled={creating}
                    onClick={() => void handleBeginStory()}
                    className="loom-cut-corner inline-flex min-h-[46px] items-center gap-2 border border-[#d9a952]/75 bg-[#8e3226] px-7 font-display text-sm font-semibold uppercase tracking-[0.16em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f] disabled:opacity-55"
                  >
                    <span>{creating ? "Opening Turn 1..." : "Begin Story"}</span>
                    <span aria-hidden="true">&rarr;</span>
                  </button>
                </div>
              </div>
            </footer>
          </div>
        ) : null}
      </div>
    </ModalDialog>
  );
}
