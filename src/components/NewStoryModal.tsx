"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { buildProviderKeyHeaders, loadStoredApiKeys } from "@/lib/client-keys";
import {
  IMAGE_PROVIDERS,
  TEXT_PROVIDERS,
  getImageProviderMeta,
  getTextProviderMeta,
  getVoiceProviderMeta,
} from "@/lib/game/model-catalog";
import { EQUIPMENT_SLOTS } from "@/lib/game/protagonist";
import { DEFAULT_WORLD_TONE_DIALS } from "@/lib/game/state-engine";
import { VOICE_PALETTE, slugifyVoiceId } from "@/lib/game/voices";
import type {
  CastMode,
  CharacterConceptOption,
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
  WorldSeedOption,
  WorldToneDials,
} from "@/lib/game/types";
import { ModalDialog } from "./ModalDialog";

const TITLE_CANVAS_URL = "/demo-art/title-canvas.jpg";
const DEFAULT_ART_STYLE =
  "Expressive impasto oil-on-canvas painting, heavy palette-knife brushwork, rich atmospheric lighting, painterly character portraits";
const VOICE_POINT_BUDGET = 24;

type StudioStep = "world" | "character" | "folio";
type FolioTab = "world" | "character" | "voices" | "cast";

const WORLD_QUIPS = [
  "What story wants to be told tonight?",
  "Drop a spark in the dark — what catches fire?",
  "Give me a city, a lie, a mood, or nothing at all.",
  "Where does the smoke rise from, and who refuses to look away?",
  "Name an obsession, a genre, a bad omen — or let me roll five worlds.",
  "If tonight opens on a single striking image, what's in the frame?",
  "Pitch a whisper, a thesis, or leave the page blank and be surprised.",
  "What kind of trouble feels worth stepping into right now?",
  "Tell me the weather and the crime — I'll dream up the rest.",
  "A clean canvas, low lamp, sharp pen. What world are we pulling from the fog?",
];

const CHARACTER_QUIPS = [
  "Who walks into this mess with their collar turned up?",
  "Every world has someone who knows too much or owns too little. Who are you?",
  "Name an occupation, a bad habit, a scar — or let me cast five strangers.",
  "What keeps your protagonist awake at three in the morning?",
  "Give me a silhouette, a flaw, or a vibe — I'll give you five lives to try on.",
  "Who had no business getting dragged into tonight — and walked in anyway?",
  "Tell me how they survive a bad room, or leave it blank and be surprised.",
  "A quiet liar, a tired fixer, a ruined idealist? Sketch a line or roll five.",
  "Whose shoes are we ruining tonight?",
  "What's the one thing they swore they'd never do again?",
];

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

function buildStarterVoices(): StoryVoice[] {
  return [
    {
      id: "sharp-eye",
      name: "Sharp Eye",
      persona:
        "Reads contradictions, worn hinges, and what people hide behind their cuffs.",
      color: "#5cb6d4",
      startingLevel: 5,
    },
    {
      id: "inland-echo",
      name: "Inland Echo",
      persona:
        "Listens for ghosts, memory flashes, and the wrong silence inside a room.",
      color: "#a578d6",
      startingLevel: 5,
    },
    {
      id: "iron-nerve",
      name: "Iron Nerve",
      persona:
        "Keeps your pulse level and your voice flat when the room turns hostile.",
      color: "#d05147",
      startingLevel: 4,
    },
    {
      id: "gilded-tongue",
      name: "Gilded Tongue",
      persona:
        "Turns flattery, rank, and quiet bluffs into leverage before blades appear.",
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

function CompactStepper({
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
    <div className="inline-flex items-center gap-1 border border-[#2b251f] bg-[#100e0c]/75 px-2 py-1">
      <span className="font-mono text-[0.58rem] uppercase tracking-[0.12em] text-[#8a8174]">
        {label}
      </span>
      <button
        type="button"
        onClick={onPrev}
        aria-label={`Previous ${label}`}
        className="px-0.5 text-[0.65rem] text-[#8a8174] transition-colors hover:text-[#d9a952]"
      >
        &#9664;
      </button>
      <span className="min-w-[54px] text-center font-display text-[0.65rem] font-medium uppercase tracking-[0.08em] text-[#f2ebdc]">
        {value}
      </span>
      <button
        type="button"
        onClick={onNext}
        aria-label={`Next ${label}`}
        className="px-0.5 text-[0.65rem] text-[#8a8174] transition-colors hover:text-[#d9a952]"
      >
        &#9654;
      </button>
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
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
      <span className="w-20 shrink-0 font-mono text-[0.62rem] uppercase tracking-[0.15em] text-[#9c9486]">
        {label}
      </span>
      <div className="flex flex-wrap gap-1.5 sm:flex-nowrap">
        {options.map((opt) => {
          const active = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              aria-pressed={active}
              className={`inline-flex min-h-[32px] shrink-0 items-center whitespace-nowrap border px-2.5 py-1 font-mono text-[0.63rem] uppercase tracking-[0.09em] transition-colors focus-visible:outline-none ${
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

  // Flow & rotating quips
  const [step, setStep] = useState<StudioStep>("world");
  const [worldQuip, setWorldQuip] = useState<string>(WORLD_QUIPS[0]);
  const [characterQuip, setCharacterQuip] = useState<string>(CHARACTER_QUIPS[0]);

  // Act 1 & 2 — World pitching
  const [worldInput, setWorldInput] = useState("");
  const [worldMessages, setWorldMessages] = useState<SessionZeroMessage[]>([]);
  const [worldQuickReplies, setWorldQuickReplies] = useState<string[]>([]);
  const [worldSeeds, setWorldSeeds] = useState<WorldSeedOption[]>([]);
  const [selectedSeedId, setSelectedSeedId] = useState<string | null>(null);
  const [worldHistoryOpen, setWorldHistoryOpen] = useState(false);
  const [worldBusy, setWorldBusy] = useState(false);

  // Act 3 — Character pitching
  const [characterWorldId, setCharacterWorldId] = useState<string | null>(null);
  const [characterInput, setCharacterInput] = useState("");
  const [characterMessages, setCharacterMessages] = useState<SessionZeroMessage[]>([]);
  const [characterQuickReplies, setCharacterQuickReplies] = useState<string[]>([]);
  const [characterConcepts, setCharacterConcepts] = useState<CharacterConceptOption[]>([]);
  const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(null);
  const [characterHistoryOpen, setCharacterHistoryOpen] = useState(false);
  const [characterBusy, setCharacterBusy] = useState(false);

  // Act 4 — Pre-filled CRPG Folio
  const [folioTab, setFolioTab] = useState<FolioTab>("world");
  const [updatedTabs, setUpdatedTabs] = useState<Partial<Record<FolioTab, boolean>>>({});
  const [appliedWorldId, setAppliedWorldId] = useState<string | null>(null);
  const [appliedCharacterId, setAppliedCharacterId] = useState<string | null>(null);
  const [folioMessages, setFolioMessages] = useState<SessionZeroMessage[]>([]);
  const [folioQuickReplies, setFolioQuickReplies] = useState<string[]>(FOLIO_DEFAULT_SPARKS);
  const [folioInput, setFolioInput] = useState("");
  const [folioHistoryOpen, setFolioHistoryOpen] = useState(false);
  const [folioChatBusy, setFolioChatBusy] = useState(false);

  // Folio fields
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

  const [protName, setProtName] = useState("");
  const [protArchetype, setProtArchetype] = useState("");
  const [protFlaw, setProtFlaw] = useState("");
  const [protAppearance, setProtAppearance] = useState("");
  const [protVisualPrompt, setProtVisualPrompt] = useState("");
  const [protSecret, setProtSecret] = useState("");
  const [protCondition, setProtCondition] = useState("");
  const [equipped, setEquipped] = useState<Record<EquipmentSlot, string>>(emptyEquipped);

  const [voices, setVoices] = useState<StoryVoice[]>(() => buildStarterVoices());
  const [castMode, setCastMode] = useState<CastMode>("gm-auto");
  const [castList, setCastList] = useState<CastDraftItem[]>([]);

  const [previewLocationUrl, setPreviewLocationUrl] = useState<string | null>(null);
  const [previewProtagonistUrl, setPreviewProtagonistUrl] = useState<string | null>(null);
  const [paintingKind, setPaintingKind] = useState<"location" | "protagonist" | null>(null);

  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Pick a fresh quip every time the modal opens
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setError(null);
      setWorldQuip((prev) => pickDifferentQuip(WORLD_QUIPS, prev));
      setCharacterQuip((prev) => pickDifferentQuip(CHARACTER_QUIPS, prev));
    }
    wasOpenRef.current = open;
  }, [open]);

  const selectedWorld =
    worldSeeds.find((s) => s.id === selectedSeedId) ?? null;
  const selectedCharacter =
    characterConcepts.find((c) => c.id === selectedCharacterId) ?? null;

  const totalVoicePoints = voices.reduce((acc, v) => acc + v.startingLevel, 0);
  const pointsRemaining = VOICE_POINT_BUDGET - totalVoicePoints;
  const ptsWord = Math.abs(pointsRemaining) === 1 ? "pt" : "pts";

  const equippedCount = EQUIPMENT_SLOTS.filter((s) => equipped[s.slot]?.trim()).length;
  const activeCastCount =
    castMode === "custom" ? castList.filter((c) => c.name.trim()).length : 0;

  const markTab = (tab: FolioTab) => {
    setFolioTab(tab);
    setUpdatedTabs((prev) => (prev[tab] ? { ...prev, [tab]: false } : prev));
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
    setWorldHistoryOpen(false);

    setCharacterWorldId(null);
    setCharacterInput("");
    setCharacterMessages([]);
    setCharacterQuickReplies([]);
    setCharacterConcepts([]);
    setSelectedCharacterId(null);
    setCharacterHistoryOpen(false);

    setAppliedWorldId(null);
    setAppliedCharacterId(null);
    setFolioMessages([]);
    setFolioQuickReplies(FOLIO_DEFAULT_SPARKS);
    setFolioInput("");
    setFolioHistoryOpen(false);
    setUpdatedTabs({});
    setFolioTab("world");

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
    setPreviewLocationUrl(null);
    setPreviewProtagonistUrl(null);
    setError(null);
  };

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

    try {
      const res = await fetch("/api/stories/session-zero/pitch", {
        method: "POST",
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
      const data = (await res.json().catch(() => ({}))) as {
        gmReply?: string;
        quickReplies?: string[];
        selectedSeedId?: string | null;
        seeds?: WorldSeedOption[];
        error?: string;
      };
      if (!res.ok || !data.gmReply || !data.seeds) {
        throw new Error(data.error || "Could not pitch worlds right now.");
      }
      setWorldSeeds(data.seeds);
      if (data.selectedSeedId) {
        setSelectedSeedId(data.selectedSeedId);
      } else if (
        opts.surpriseMe ||
        !selectedSeedId ||
        !data.seeds.some((s) => s.id === selectedSeedId)
      ) {
        setSelectedSeedId(null);
      }
      setWorldMessages((prev) => [...prev, { role: "gm", text: data.gmReply! }]);
      setWorldQuickReplies(data.quickReplies ?? []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not pitch worlds right now."
      );
    } finally {
      setWorldBusy(false);
    }
  };

  const enterCharacterStep = () => {
    if (!selectedWorld) return;
    if (characterWorldId !== selectedWorld.id) {
      setCharacterWorldId(selectedWorld.id);
      setCharacterConcepts([]);
      setSelectedCharacterId(null);
      setCharacterMessages([]);
      setCharacterQuickReplies([]);
      setCharacterInput("");
      setCharacterHistoryOpen(false);
      setCharacterQuip((prev) => pickDifferentQuip(CHARACTER_QUIPS, prev));
    }
    setError(null);
    setStep("character");
  };

  const pitchCharacters = async (opts: {
    prompt: string;
    surpriseMe: boolean;
  }) => {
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

    try {
      const res = await fetch("/api/stories/session-zero/pitch", {
        method: "POST",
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
      const data = (await res.json().catch(() => ({}))) as {
        gmReply?: string;
        quickReplies?: string[];
        selectedCharacterId?: string | null;
        characters?: CharacterConceptOption[];
        error?: string;
      };
      if (!res.ok || !data.gmReply || !data.characters) {
        throw new Error(data.error || "Could not pitch characters right now.");
      }
      setCharacterConcepts(data.characters);
      if (data.selectedCharacterId) {
        setSelectedCharacterId(data.selectedCharacterId);
      } else if (
        opts.surpriseMe ||
        !selectedCharacterId ||
        !data.characters.some((c) => c.id === selectedCharacterId)
      ) {
        setSelectedCharacterId(null);
      }
      setCharacterMessages((prev) => [
        ...prev,
        { role: "gm", text: data.gmReply! },
      ]);
      setCharacterQuickReplies(data.quickReplies ?? []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not pitch characters right now."
      );
    } finally {
      setCharacterBusy(false);
    }
  };

  const applySelectionsToFolio = () => {
    if (selectedWorld && appliedWorldId !== selectedWorld.id) {
      setTitle(selectedWorld.title);
      setGenre(selectedWorld.genre);
      setPremise(selectedWorld.pitch);
      setOpeningHook(selectedWorld.openingHook);
      setDirectorNotes(selectedWorld.directorNotes ?? "");
      setArtStyle(selectedWorld.artStyle || DEFAULT_ART_STYLE);
      setToneDials(selectedWorld.toneDials);
      setLocationDraft({
        id: slugifyVoiceId(selectedWorld.locationName || selectedWorld.id),
        name: selectedWorld.locationName,
        description: selectedWorld.locationDescription,
        visualPrompt: selectedWorld.locationVisualPrompt,
        moodColor: selectedWorld.moodColor,
      });
      setPreviewLocationUrl(null);
      setAppliedWorldId(selectedWorld.id);
    }

    if (selectedCharacter && appliedCharacterId !== selectedCharacter.id) {
      setProtName(selectedCharacter.name);
      setProtArchetype(selectedCharacter.archetype);
      setProtFlaw(selectedCharacter.flaw);
      setProtAppearance(selectedCharacter.appearance);
      setProtVisualPrompt(selectedCharacter.visualPrompt);
      setProtCondition(selectedCharacter.conditionNote);
      setProtSecret(selectedCharacter.goalOrSecret);
      setEquipped(equippedToRecord(selectedCharacter.startingEquipped));
      if (selectedCharacter.voices.length > 0) {
        setVoices(selectedCharacter.voices.map((v) => ({ ...v })));
      }
      setPreviewProtagonistUrl(null);
      setAppliedCharacterId(selectedCharacter.id);
    }

    if (folioMessages.length === 0 && (selectedWorld || selectedCharacter)) {
      const worldPart = selectedWorld ? `"${selectedWorld.title}"` : "your world";
      const charPart = selectedCharacter
        ? ` as ${selectedCharacter.name} (${selectedCharacter.archetype})`
        : "";
      setFolioMessages([
        {
          role: "gm",
          text: `Your CRPG Folio is pre-filled for ${worldPart}${charPart}. Inspect any tab, tweak gear or stat pips, paint previews — or just hit Begin Story whenever you're ready.`,
        },
      ]);
    }
    setUpdatedTabs({});
    setError(null);
    setStep("folio");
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
        id: slugifyVoiceId(
          locationDraft.id || locationDraft.name || "opening-scene"
        ),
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
      const prevSig = voices
        .map((v) => `${v.id}:${v.startingLevel}:${v.name}`)
        .join("|");
      const nextSig = bp.voices
        .map((v) => `${v.id}:${v.startingLevel}:${v.name}`)
        .join("|");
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
      setFolioMessages((prev) => [
        ...prev,
        {
          role: "gm",
          text: data.gmReply!,
          patchSummary: data.patchSummary,
        },
      ]);
      if (data.quickReplies && data.quickReplies.length > 0) {
        setFolioQuickReplies(data.quickReplies);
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
      setFolioChatBusy(false);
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
                  name:
                    locationDraft.name.trim() ||
                    title.trim() ||
                    "Opening Scene",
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
      const base = Math.max(
        1,
        Math.min(8, Math.floor(VOICE_POINT_BUDGET / prev.length))
      );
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

  const latestMessage = (list: SessionZeroMessage[]) =>
    [...list].reverse().find((m) => m.role === "gm") ?? null;

  const renderTopGmBar = (opts: {
    label: string;
    messages: SessionZeroMessage[];
    historyOpen: boolean;
    onToggleHistory: () => void;
    quickReplies: string[];
    input: string;
    onInputChange: (v: string) => void;
    placeholder: string;
    busy: boolean;
    busyLabel: string;
    onSend: (text: string) => void;
    onSurprise?: () => void;
    surpriseLabel?: string;
    fallbackText?: string;
  }) => {
    const latestGm = latestMessage(opts.messages);
    return (
      <section className="border border-[#2b251f] bg-[#100e0c]/92">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#241f1a] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rotate-45 bg-[#d9a952]" aria-hidden="true" />
            <span className="font-display text-[0.72rem] font-semibold uppercase tracking-[0.16em] text-[#faf4e8]">
              {opts.label}
            </span>
          </div>
          {opts.messages.length > 1 ? (
            <button
              type="button"
              onClick={opts.onToggleHistory}
              className="font-mono text-[0.6rem] uppercase tracking-[0.14em] text-[#9c9486] transition-colors hover:text-[#d9a952]"
            >
              {opts.historyOpen
                ? "Hide History"
                : `History (${opts.messages.length} turns)`}
            </button>
          ) : null}
        </div>

        <div className="space-y-3 p-4">
          {opts.historyOpen && opts.messages.length > 0 ? (
            <div className="loom-scroll max-h-48 space-y-2 overflow-y-auto border-b border-[#241f1a] pb-3">
              {opts.messages.map((msg, idx) => (
                <div
                  key={idx}
                  className={msg.role === "user" ? "pl-6" : "pr-6"}
                >
                  <span
                    className={`block font-mono text-[0.55rem] uppercase tracking-[0.14em] ${
                      msg.role === "user" ? "text-[#9c9486]" : "text-[#d9a952]"
                    }`}
                  >
                    {msg.role === "user" ? "You" : "Game Master"}
                  </span>
                  <p className="font-serif text-[0.84rem] leading-snug text-[#dcd3c2]">
                    {msg.text}
                  </p>
                  {msg.patchSummary ? (
                    <p className="mt-0.5 font-mono text-[0.56rem] uppercase tracking-[0.1em] text-[#d9a952]">
                      &#10003; Folio updated: {msg.patchSummary}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : latestGm ? (
            <div className="space-y-1">
              <p className="font-serif text-[0.95rem] leading-[1.6] text-[#ebe3d4]">
                {latestGm.text}
              </p>
              {latestGm.patchSummary ? (
                <p className="font-mono text-[0.6rem] uppercase tracking-[0.12em] text-[#d9a952]">
                  &#10003; Folio updated: {latestGm.patchSummary}
                </p>
              ) : null}
            </div>
          ) : opts.fallbackText ? (
            <p className="font-serif text-[0.95rem] leading-[1.6] text-[#dcd3c2]">
              {opts.fallbackText}
            </p>
          ) : null}

          {opts.busy ? (
            <p className="animate-pulse font-mono text-[0.62rem] uppercase tracking-[0.15em] text-[#d9a952]">
              {opts.busyLabel}
            </p>
          ) : null}

          {opts.quickReplies.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {opts.quickReplies.slice(0, 3).map((spark) => (
                <button
                  key={spark}
                  type="button"
                  disabled={opts.busy}
                  onClick={() => opts.onSend(spark)}
                  className="border border-[#342c24] bg-[#15120f] px-2.5 py-1 font-serif text-[0.74rem] italic text-[#cbbda4] transition-colors hover:border-[#d9a952] hover:text-[#faf4e8] disabled:opacity-45"
                >
                  &ldquo;{spark}&rdquo;
                </button>
              ))}
            </div>
          ) : null}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              opts.onSend(opts.input);
            }}
            className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-end"
          >
            <input
              type="text"
              value={opts.input}
              onChange={(e) => opts.onInputChange(e.target.value)}
              placeholder={opts.placeholder}
              className="loom-ink-input min-w-0 flex-1 py-1.5 font-serif text-[0.9rem]"
            />
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {opts.onSurprise ? (
                <button
                  type="button"
                  disabled={opts.busy}
                  onClick={opts.onSurprise}
                  className="inline-flex min-h-[38px] items-center border border-[#3a3229] bg-[#171310] px-3 font-mono text-[0.62rem] uppercase tracking-[0.12em] text-[#d9a952] transition-colors hover:border-[#d9a952] hover:bg-[#d9a952]/12 disabled:opacity-45"
                >
                  {opts.surpriseLabel ?? "Surprise Me (5 New)"}
                </button>
              ) : null}
              <button
                type="submit"
                disabled={opts.busy || !opts.input.trim()}
                className="inline-flex min-h-[38px] items-center border border-[#d9a952]/75 bg-[#d9a952]/16 px-4 font-mono text-[0.64rem] font-semibold uppercase tracking-[0.13em] text-[#faf4e8] transition-colors hover:bg-[#d9a952]/28 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Send
              </button>
            </div>
          </form>
        </div>
      </section>
    );
  };

  const previewBadges = [
    previewLocationUrl ? "Scene Ready" : null,
    previewProtagonistUrl ? "Portrait Ready" : null,
  ].filter(Boolean);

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

  const folioTabs: Array<{ id: FolioTab; label: string; meta?: string }> = [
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
  ];

  const stepsNav: Array<{ id: StudioStep; num: string; label: string }> = [
    { id: "world", num: "01", label: "World" },
    { id: "character", num: "02", label: "Character" },
    { id: "folio", num: "03", label: "CRPG Folio" },
  ];

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="New Story Studio"
      subtitle="Session Zero · World, Character & CRPG Folio"
      maxWidthClass="max-w-6xl"
      backdropImageUrl={TITLE_CANVAS_URL}
    >
      <div className="space-y-6">
        {/* Top Progress Breadcrumb & Compact Engine Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2b251f] pb-3.5">
          <nav aria-label="Story creation progress" className="flex flex-wrap items-center gap-2 sm:gap-3">
            {stepsNav.map((s, idx) => {
              const active = step === s.id;
              return (
                <div key={s.id} className="flex items-center gap-2 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (s.id === "character" && selectedWorld) {
                        enterCharacterStep();
                      } else if (s.id === "folio") {
                        applySelectionsToFolio();
                      } else {
                        setStep(s.id);
                      }
                    }}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 font-display text-[0.72rem] uppercase tracking-[0.14em] transition-colors sm:text-xs ${
                      active
                        ? "font-semibold text-[#faf4e8]"
                        : "font-medium text-[#8a8174] hover:text-[#dfd6c5]"
                    }`}
                  >
                    <span
                      className={`font-mono text-[0.6rem] ${
                        active ? "text-[#d9a952]" : "text-[#6d6458]"
                      }`}
                    >
                      {s.num}
                    </span>
                    <span>{s.label}</span>
                  </button>
                  {idx < stepsNav.length - 1 ? (
                    <span className="text-[#453d34]" aria-hidden="true">
                      &rarr;
                    </span>
                  ) : null}
                </div>
              );
            })}
          </nav>

          <div className="flex flex-wrap items-center gap-1.5">
            <CompactStepper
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
            <CompactStepper
              label="Text"
              value={textProviderLabel}
              onPrev={() => cycleTextProvider(-1)}
              onNext={() => cycleTextProvider(1)}
            />
            <CompactStepper
              label="Art"
              value={imageProviderLabel}
              onPrev={() => cycleImageProvider(-1)}
              onNext={() => cycleImageProvider(1)}
            />
            <CompactStepper
              label="Voice"
              value={
                modelConfig.enableVoiceNarration &&
                modelConfig.voiceProvider !== "off"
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
              className="px-2 py-1 font-mono text-[0.6rem] uppercase tracking-[0.12em] text-[#9c9486] transition-colors hover:text-[#d9a952]"
            >
              Settings &rarr;
            </button>
          </div>
        </div>

        {/* ACT 1 & ACT 2 — WORLD BLANK SLATE -> 5 WORLD SEEDS */}
        {step === "world" ? (
          <div className="space-y-6">
            {worldSeeds.length === 0 ? (
              <div className="mx-auto max-w-3xl space-y-6 border border-[#2b251f] bg-[#100e0c]/90 p-6 sm:p-10">
                <div className="space-y-2 text-center">
                  <div className="inline-flex items-center gap-2 font-mono text-[0.62rem] uppercase tracking-[0.2em] text-[#d9a952]">
                    <span className="h-1.5 w-1.5 rotate-45 bg-[#d9a952]" />
                    <span>Session Zero · Act I</span>
                  </div>
                  <h2 className="font-display text-2xl font-semibold uppercase tracking-[0.06em] text-[#faf4e8] sm:text-4xl">
                    {worldQuip}
                  </h2>
                  <p className="font-serif text-sm italic text-[#a99e90] sm:text-base">
                    Write a single word, a messy premise, or leave it completely blank — I&rsquo;ll spin five distinct worlds for you to choose from and shape.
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
                  className="space-y-4"
                >
                  <textarea
                    rows={3}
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
                    placeholder="Tell me whatever you want — two words, a trope, a whole paragraph, or leave it blank..."
                    className="loom-ink-input w-full resize-none py-2 font-serif text-base leading-relaxed text-[#faf4e8]"
                  />

                  <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                    <button
                      type="submit"
                      disabled={worldBusy}
                      className="inline-flex min-h-[44px] items-center gap-2 border border-[#d9a952] bg-[#8e3226] px-6 font-display text-sm font-semibold uppercase tracking-[0.16em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f] disabled:opacity-55"
                    >
                      <span>
                        {worldBusy ? "Dreaming Worlds..." : "Pitch 5 Worlds"}
                      </span>
                      <span aria-hidden="true">&rarr;</span>
                    </button>
                    <button
                      type="button"
                      disabled={worldBusy}
                      onClick={() =>
                        void pitchWorlds({ prompt: "", surpriseMe: true })
                      }
                      className="inline-flex min-h-[44px] items-center border border-[#d9a952]/70 bg-[#d9a952]/12 px-5 font-mono text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-[#f5e7c9] transition-colors hover:bg-[#d9a952]/25 disabled:opacity-55"
                    >
                      Surprise Me
                    </button>
                  </div>
                </form>

                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => applySelectionsToFolio()}
                    className="font-mono text-[0.62rem] uppercase tracking-[0.14em] text-[#8a8174] transition-colors hover:text-[#d9a952]"
                  >
                    Skip straight to blank CRPG Folio &rarr;
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                {renderTopGmBar({
                  label: "Session Zero GM · Worlds",
                  messages: worldMessages,
                  historyOpen: worldHistoryOpen,
                  onToggleHistory: () => setWorldHistoryOpen((p) => !p),
                  quickReplies: worldQuickReplies,
                  input: worldInput,
                  onInputChange: setWorldInput,
                  placeholder: selectedWorld
                    ? `Elaborate on "${selectedWorld.title}", twist its tone, or ask for 5 new worlds...`
                    : "Click a seed below to elaborate on it, or ask for 5 fresh worlds...",
                  busy: worldBusy,
                  busyLabel: "GM is crafting worlds...",
                  onSend: (text) => void pitchWorlds({ prompt: text, surpriseMe: false }),
                  onSurprise: () => void pitchWorlds({ prompt: "", surpriseMe: true }),
                })}

                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {worldSeeds.map((seed, idx) => {
                    const active = selectedSeedId === seed.id;
                    return (
                      <button
                        key={seed.id}
                        type="button"
                        onClick={() => setSelectedSeedId(seed.id)}
                        aria-pressed={active}
                        className={`group flex flex-col justify-between border p-4 text-left transition-colors focus-visible:outline-none ${
                          active
                            ? "border-[#d9a952] bg-[#d9a952]/12"
                            : "border-[#2b251f] bg-[#100e0c]/85 hover:border-[#5a4c3b] hover:bg-[#161310]"
                        }`}
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span
                                className="h-2 w-2 rotate-45"
                                style={{
                                  backgroundColor: active
                                    ? "#d9a952"
                                    : seed.moodColor,
                                }}
                              />
                              <span className="font-mono text-[0.6rem] uppercase tracking-[0.14em] text-[#9c9486]">
                                {String(idx + 1).padStart(2, "0")} · {seed.genre}
                              </span>
                            </div>
                            {active ? (
                              <span className="font-mono text-[0.58rem] uppercase tracking-[0.12em] text-[#d9a952]">
                                Selected
                              </span>
                            ) : null}
                          </div>

                          <h3 className="font-display text-lg font-semibold uppercase tracking-[0.06em] text-[#faf4e8]">
                            {seed.title}
                          </h3>
                          <p className="font-serif text-[0.86rem] leading-[1.55] text-[#cfc6b5]">
                            {seed.pitch}
                          </p>
                        </div>

                        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#241f1a] pt-2.5 font-mono text-[0.58rem] uppercase tracking-[0.12em] text-[#8a8174]">
                          <span className="truncate">{seed.locationName}</span>
                          <span className="shrink-0 text-[#a99e90]">
                            {seed.toneDials.darkness.replace("-", " ")}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {error ? (
                  <p className="border border-[#8e3226]/70 bg-[#8e3226]/16 px-3.5 py-2 font-serif text-sm text-[#f4c6be]">
                    {error}
                  </p>
                ) : null}

                <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#2b251f] pt-4">
                  <button
                    type="button"
                    onClick={resetAll}
                    className="min-h-[40px] px-2 font-mono text-[0.66rem] uppercase tracking-[0.14em] text-[#9c9486] hover:text-[#faf4e8]"
                  >
                    Start Over
                  </button>
                  <button
                    type="button"
                    disabled={!selectedWorld}
                    onClick={enterCharacterStep}
                    className="inline-flex min-h-[44px] items-center gap-2 border border-[#d9a952] bg-[#8e3226] px-6 font-display text-sm font-semibold uppercase tracking-[0.16em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <span>Next: Who Are You?</span>
                    <span aria-hidden="true">&rarr;</span>
                  </button>
                </footer>
              </div>
            )}
            {worldSeeds.length === 0 && error ? (
              <p className="mx-auto max-w-3xl border border-[#8e3226]/70 bg-[#8e3226]/16 px-3.5 py-2 font-serif text-sm text-[#f4c6be]">
                {error}
              </p>
            ) : null}
          </div>
        ) : null}

        {/* ACT 3 — WHO DO YOU WANT TO BE? -> 5 CHARACTER CONCEPTS */}
        {step === "character" ? (
          <div className="space-y-5">
            {selectedWorld ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border border-[#2b251f] bg-[#14110e]/85 px-4 py-2.5">
                <div className="flex items-center gap-2.5">
                  <span
                    className="h-2 w-2 rotate-45"
                    style={{ backgroundColor: selectedWorld.moodColor }}
                  />
                  <span className="font-mono text-[0.64rem] uppercase tracking-[0.14em] text-[#9c9486]">
                    World:
                  </span>
                  <span className="font-display text-sm font-semibold uppercase tracking-[0.08em] text-[#faf4e8]">
                    {selectedWorld.title}
                  </span>
                  <span className="hidden font-serif text-xs italic text-[#a99e90] sm:inline">
                    {selectedWorld.genre}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setStep("world")}
                  className="font-mono text-[0.6rem] uppercase tracking-[0.12em] text-[#d9a952] hover:text-[#faf4e8]"
                >
                  Change World
                </button>
              </div>
            ) : null}

            {characterConcepts.length === 0 ? (
              <div className="mx-auto max-w-3xl space-y-6 border border-[#2b251f] bg-[#100e0c]/90 p-6 sm:p-10">
                <div className="space-y-2 text-center">
                  <div className="inline-flex items-center gap-2 font-mono text-[0.62rem] uppercase tracking-[0.2em] text-[#d9a952]">
                    <span className="h-1.5 w-1.5 rotate-45 bg-[#d9a952]" />
                    <span>Session Zero · Act II</span>
                  </div>
                  <h2 className="font-display text-2xl font-semibold uppercase tracking-[0.06em] text-[#faf4e8] sm:text-4xl">
                    {characterQuip}
                  </h2>
                  <p className="font-serif text-sm italic text-[#a99e90] sm:text-base">
                    Describe who you want to play — a role, a flaw, an outfit — or leave it blank and let me pitch five lives suited to this world.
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
                  className="space-y-4"
                >
                  <textarea
                    rows={3}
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
                    placeholder="Describe your character — a disgraced clerk, a dangerous liar, or leave it blank..."
                    className="loom-ink-input w-full resize-none py-2 font-serif text-base leading-relaxed text-[#faf4e8]"
                  />

                  <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                    <button
                      type="submit"
                      disabled={characterBusy || !selectedWorld}
                      className="inline-flex min-h-[44px] items-center gap-2 border border-[#d9a952] bg-[#8e3226] px-6 font-display text-sm font-semibold uppercase tracking-[0.16em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f] disabled:opacity-55"
                    >
                      <span>
                        {characterBusy
                          ? "Casting Protagonists..."
                          : "Pitch 5 Characters"}
                      </span>
                      <span aria-hidden="true">&rarr;</span>
                    </button>
                    <button
                      type="button"
                      disabled={characterBusy || !selectedWorld}
                      onClick={() =>
                        void pitchCharacters({ prompt: "", surpriseMe: true })
                      }
                      className="inline-flex min-h-[44px] items-center border border-[#d9a952]/70 bg-[#d9a952]/12 px-5 font-mono text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-[#f5e7c9] transition-colors hover:bg-[#d9a952]/25 disabled:opacity-55"
                    >
                      Surprise Me
                    </button>
                  </div>
                </form>

                <div className="flex items-center justify-center gap-5 pt-2">
                  <button
                    type="button"
                    onClick={() => setStep("world")}
                    className="font-mono text-[0.62rem] uppercase tracking-[0.14em] text-[#8a8174] hover:text-[#faf4e8]"
                  >
                    &larr; Back to World
                  </button>
                  <button
                    type="button"
                    onClick={() => applySelectionsToFolio()}
                    className="font-mono text-[0.62rem] uppercase tracking-[0.14em] text-[#8a8174] hover:text-[#d9a952]"
                  >
                    Build manually in CRPG Folio &rarr;
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                {renderTopGmBar({
                  label: "Session Zero GM · Characters",
                  messages: characterMessages,
                  historyOpen: characterHistoryOpen,
                  onToggleHistory: () => setCharacterHistoryOpen((p) => !p),
                  quickReplies: characterQuickReplies,
                  input: characterInput,
                  onInputChange: setCharacterInput,
                  placeholder: selectedCharacter
                    ? `Tweak "${selectedCharacter.name}", shift their flaw or coat, or roll 5 fresh...`
                    : "Select a character below to tweak them, or ask for 5 new concepts...",
                  busy: characterBusy,
                  busyLabel: "GM is casting protagonists...",
                  onSend: (text) =>
                    void pitchCharacters({ prompt: text, surpriseMe: false }),
                  onSurprise: () =>
                    void pitchCharacters({ prompt: "", surpriseMe: true }),
                })}

                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {characterConcepts.map((char, idx) => {
                    const active = selectedCharacterId === char.id;
                    const gearPreview = Object.values(char.startingEquipped)
                      .map((g) => g?.trim() || "")
                      .filter(Boolean)
                      .slice(0, 3);
                    return (
                      <button
                        key={char.id}
                        type="button"
                        onClick={() => setSelectedCharacterId(char.id)}
                        aria-pressed={active}
                        className={`flex flex-col justify-between border p-4 text-left transition-colors focus-visible:outline-none ${
                          active
                            ? "border-[#d9a952] bg-[#d9a952]/12"
                            : "border-[#2b251f] bg-[#100e0c]/85 hover:border-[#5a4c3b] hover:bg-[#161310]"
                        }`}
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[0.6rem] uppercase tracking-[0.14em] text-[#9c9486]">
                              {String(idx + 1).padStart(2, "0")} · {char.archetype}
                            </span>
                            {active ? (
                              <span className="font-mono text-[0.58rem] uppercase tracking-[0.12em] text-[#d9a952]">
                                Selected
                              </span>
                            ) : null}
                          </div>

                          <div>
                            <h3 className="font-display text-lg font-semibold uppercase tracking-[0.06em] text-[#faf4e8]">
                              {char.name}
                            </h3>
                            <span className="mt-1 inline-block border border-[#8e3226]/70 bg-[#8e3226]/20 px-2 py-0.5 font-mono text-[0.58rem] uppercase tracking-[0.1em] text-[#f2cbc4]">
                              Flaw: {char.flaw}
                            </span>
                          </div>

                          <p className="font-serif text-[0.84rem] leading-[1.5] text-[#cfc6b5]">
                            {char.appearance}
                          </p>
                          <p className="font-serif text-[0.78rem] italic text-[#a99e90]">
                            {char.goalOrSecret}
                          </p>
                        </div>

                        <div className="mt-4 space-y-2 border-t border-[#241f1a] pt-2.5">
                          {gearPreview.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {gearPreview.map((item) => (
                                <span
                                  key={item}
                                  className="border border-[#2f2922] bg-[#14110e] px-1.5 py-0.5 font-mono text-[0.56rem] text-[#b9af9d]"
                                >
                                  {item}
                                </span>
                              ))}
                            </div>
                          ) : null}
                          <div className="flex flex-wrap gap-1.5">
                            {char.voices.slice(0, 4).map((v) => (
                              <span
                                key={v.id}
                                className="inline-flex items-center gap-1 font-mono text-[0.56rem] uppercase tracking-[0.08em]"
                                style={{ color: v.color }}
                              >
                                <span
                                  className="h-1.5 w-1.5 rotate-45"
                                  style={{ backgroundColor: v.color }}
                                />
                                {v.name} {v.startingLevel}
                              </span>
                            ))}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {error ? (
                  <p className="border border-[#8e3226]/70 bg-[#8e3226]/16 px-3.5 py-2 font-serif text-sm text-[#f4c6be]">
                    {error}
                  </p>
                ) : null}

                <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#2b251f] pt-4">
                  <button
                    type="button"
                    onClick={() => setStep("world")}
                    className="min-h-[40px] px-2 font-mono text-[0.66rem] uppercase tracking-[0.14em] text-[#9c9486] hover:text-[#faf4e8]"
                  >
                    &larr; Back to World
                  </button>
                  <button
                    type="button"
                    disabled={!selectedCharacter}
                    onClick={applySelectionsToFolio}
                    className="inline-flex min-h-[44px] items-center gap-2 border border-[#d9a952] bg-[#8e3226] px-6 font-display text-sm font-semibold uppercase tracking-[0.16em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <span>Open Pre-Filled CRPG Folio</span>
                    <span aria-hidden="true">&rarr;</span>
                  </button>
                </footer>
              </div>
            )}
            {characterConcepts.length === 0 && error ? (
              <p className="mx-auto max-w-3xl border border-[#8e3226]/70 bg-[#8e3226]/16 px-3.5 py-2 font-serif text-sm text-[#f4c6be]">
                {error}
              </p>
            ) : null}
          </div>
        ) : null}

        {/* ACT 4 — PRE-FILLED INTERACTIVE CRPG FOLIO WITH GM CHAT AT TOP */}
        {step === "folio" ? (
          <div className="space-y-6">
            {renderTopGmBar({
              label: "Session Zero GM · Fine-Tune Folio",
              messages: folioMessages,
              historyOpen: folioHistoryOpen,
              onToggleHistory: () => setFolioHistoryOpen((p) => !p),
              quickReplies: folioQuickReplies,
              input: folioInput,
              onInputChange: setFolioInput,
              placeholder:
                "Ask the GM to tweak any detail in your folio — hook, flaw, gear, voices, or cast...",
              busy: folioChatBusy,
              busyLabel: "GM is updating your folio...",
              onSend: (text) => void sendFolioMessage(text),
              fallbackText:
                "Everything below is editable—or ask me here to sharpen any detail before Turn 1.",
            })}

            <section className="space-y-5">
              <div
                role="tablist"
                aria-label="CRPG Folio Sections"
                className="flex flex-wrap gap-x-5 gap-y-2 border-b border-[#2b251f] pb-2.5"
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
                      className={`inline-flex min-h-[36px] items-center gap-1.5 font-display text-[0.76rem] uppercase tracking-[0.13em] transition-colors focus-visible:outline-none sm:text-xs ${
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
                  <div className="grid gap-4 sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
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

                  {/* Clickable Tone Dials — single-line at desktop width */}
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

                  <div className="grid gap-4 border border-[#2b251f] bg-[#100e0c]/75 p-4 md:grid-cols-[minmax(0,1fr)_280px]">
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
                              id: slugifyVoiceId(
                                e.target.value || "opening-scene"
                              ),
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

              {/* TAB 2 — CHARACTER & GEAR */}
              {folioTab === "character" ? (
                <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_230px]">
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
                          placeholder="Rowan Mercer..."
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

                    <div className="flex flex-wrap gap-1.5">
                      {ARCHETYPE_CHIPS.map((chip) => {
                        const active =
                          protArchetype.toLowerCase() === chip.toLowerCase();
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
                          const active =
                            protFlaw.toLowerCase() === chip.toLowerCase();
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
                          {pointsRemaining} {ptsWord} left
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
                        disabled={folioChatBusy}
                        onClick={() =>
                          void sendFolioMessage(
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
                              const curIdx = (
                                VOICE_PALETTE as readonly string[]
                              ).indexOf(voice.color.toLowerCase());
                              const nextColor =
                                VOICE_PALETTE[
                                  (curIdx + 1) % VOICE_PALETTE.length
                                ];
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
                                        id: slugifyVoiceId(
                                          e.target.value || v.id
                                        ),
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
                                setVoices((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                )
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
                                i === idx
                                  ? { ...v, persona: e.target.value }
                                  : v
                              )
                            )
                          }
                          aria-label={`${voice.name} persona`}
                          className="loom-ink-input w-full resize-none py-1 font-serif text-xs italic leading-snug text-[#cbc2b2]"
                        />

                        <div className="flex items-center justify-between gap-2 pt-1">
                          <div
                            className="flex items-center gap-1"
                            aria-label={`Level ${voice.startingLevel} of 8`}
                          >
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
                                          i === idx
                                            ? { ...v, startingLevel: target }
                                            : v
                                        )
                                      );
                                    }
                                  }}
                                  className="h-3 w-3 border transition-colors"
                                  style={{
                                    backgroundColor: filled
                                      ? voice.color
                                      : "transparent",
                                    borderColor: filled
                                      ? voice.color
                                      : "#3b332b",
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
                              disabled={
                                voice.startingLevel >= 8 || pointsRemaining <= 0
                              }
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

              {/* TAB 4 — CAST & RELATIONSHIPS */}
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
                            castMode === "gm-auto"
                              ? "bg-[#d9a952]"
                              : "bg-[#4a4138]"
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
                            castMode === "custom"
                              ? "bg-[#d9a952]"
                              : "bg-[#4a4138]"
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
                                const curIdx = (
                                  VOICE_PALETTE as readonly string[]
                                ).indexOf(npc.accentColor.toLowerCase());
                                const nextColor =
                                  VOICE_PALETTE[
                                    (curIdx + 1) % VOICE_PALETTE.length
                                  ];
                                setCastList((prev) =>
                                  prev.map((c, i) =>
                                    i === idx
                                      ? { ...c, accentColor: nextColor }
                                      : c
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
                                          id: slugifyVoiceId(
                                            e.target.value || c.id
                                          ),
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
                                setCastList((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                )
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
                                    i === idx
                                      ? { ...c, role: e.target.value }
                                      : c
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
            </section>

            {/* Folio Error Strip & Persistent Action Footer */}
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
                    onClick={() => setStep("character")}
                    className="min-h-[40px] px-2 font-mono text-[0.66rem] uppercase tracking-[0.14em] text-[#a99e90] transition-colors hover:text-[#faf4e8]"
                  >
                    &larr; Back to Character
                  </button>
                  <button
                    type="button"
                    disabled={creating}
                    onClick={() => void handleBeginStory()}
                    className="inline-flex min-h-[44px] items-center gap-2 border border-[#d9a952] bg-[#8e3226] px-6 font-display text-sm font-semibold uppercase tracking-[0.16em] text-[#faf4e8] transition-colors hover:bg-[#a63d2f] disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    <span>
                      {creating ? "Opening Turn 1..." : "Begin Story"}
                    </span>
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
